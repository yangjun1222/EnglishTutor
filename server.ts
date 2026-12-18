import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import {promises as fsPromises} from 'fs';
import os from 'os';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI, Type} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALL_VIDEO_SLOTS = [
  'BASE',
  'V00',
  'V01',
  'V02',
  'V03',
  'V04',
  'V05',
  'V06',
  'V07',
  'V08',
  'V09',
  'V10',
  'BLINK',
  'V02_natural',
  'V03_natural',
  'V04_natural',
  'V05_natural',
  'V06_natural',
  'V10_natural',
] as const;

type VideoSlotKey = (typeof ALL_VIDEO_SLOTS)[number];

interface RawSlotSelection {
  slotId?: string;
  timestampMs?: number;
  matchedWord?: string;
  matchedPhoneme?: string;
  confidence?: string;
  reason?: string;
}

interface RequestLlmConfig {
  providerType?: 'openai-compatible' | 'gemini';
  baseUrl?: string;
  chatPath?: string;
  modelName?: string;
  apiKey?: string;
  temperature?: number;
}

interface ChatTurn {
  role: 'user' | 'tutor';
  text: string;
}

const MAX_INLINE_VIDEO_BYTES = 18 * 1024 * 1024;
const MAX_UPLOAD_VIDEO_BYTES = 40 * 1024 * 1024;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

class ConfigHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function normalizeVideoMimeType(rawContentType: string | undefined): string {
  const base = (rawContentType || 'video/mp4').split(';')[0].trim().toLowerCase();
  if (
    base === 'video/mp4' ||
    base === 'video/webm' ||
    base === 'video/quicktime' ||
    base === 'video/x-m4v'
  ) {
    return base === 'video/x-m4v' ? 'video/mp4' : base;
  }
  return 'video/mp4';
}

function extensionForVideoMime(mimeType: string): string {
  if (mimeType === 'video/webm') return '.webm';
  if (mimeType === 'video/quicktime') return '.mov';
  return '.mp4';
}

// Validates user-supplied HTTP/HTTPS endpoint URLs and blocks cloud metadata / internal link-local targets
function resolveSafeEndpointUrl(
  baseUrlRaw: string,
  pathRaw: string,
  purposeLabel: string
): string {
  const trimmedBase = String(baseUrlRaw || '').trim().replace(/\/+$/, '');
  if (!trimmedBase) {
    throw new ConfigHttpError(
      400,
      'ENDPOINT_URL_REQUIRED',
      `${purposeLabel} URL is required.`
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmedBase);
  } catch {
    throw new ConfigHttpError(
      400,
      'INVALID_URL',
      `Invalid ${purposeLabel} URL format.`
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigHttpError(
      400,
      'INVALID_URL_PROTOCOL',
      `${purposeLabel} URL must use http:// or https://.`
    );
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isDisallowedMetadataOrSpecial =
    host === '0.0.0.0' ||
    host === '::' ||
    host === '0:0:0:0:0:0:0:0' ||
    host === '169.254.169.254' ||
    host.startsWith('169.254.') ||
    host.startsWith('::ffff:169.254.') ||
    host === '::ffff:0.0.0.0' ||
    host.startsWith('fe80:') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.internal');
  const disallowPrivateNet = process.env.ALLOW_PRIVATE_UPSTREAM === 'false';
  const isPrivateNet =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('127.') ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.startsWith('fc') ||
    host.startsWith('fd');
  if (isDisallowedMetadataOrSpecial || (disallowPrivateNet && isPrivateNet)) {
    throw new ConfigHttpError(
      400,
      'DISALLOWED_HOST',
      'Metadata/internal cloud hostnames are not permitted.'
    );
  }

  const baseClean = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  const trimmedPath = String(pathRaw || '').trim();
  if (!trimmedPath) {
    return baseClean;
  }
  const cleanPath = trimmedPath.startsWith('/') ? trimmedPath : `/${trimmedPath}`;
  if (baseClean.endsWith(cleanPath)) {
    return baseClean;
  }
  if (baseClean.endsWith('/v1') && cleanPath.startsWith('/v1/')) {
    return `${baseClean}${cleanPath.slice(3)}`;
  }
  return `${baseClean}${cleanPath}`;
}

function resolveGeminiGenerateContentUrl(baseUrlRaw: string, modelName: string): string {
  const safeRoot = resolveSafeEndpointUrl(baseUrlRaw, '', 'Gemini Model');
  if (safeRoot.includes(':generateContent')) {
    return safeRoot;
  }
  const cleanModel = encodeURIComponent(modelName.replace(/^models\//, '').trim());
  if (/\/v1(beta|alpha)?$/.test(safeRoot)) {
    return `${safeRoot}/models/${cleanModel}:generateContent`;
  }
  return `${safeRoot}/v1beta/models/${cleanModel}:generateContent`;
}

function parseLlmJsonOrThrow<T>(rawText: string, contextLabel: string): T {
  try {
    return JSON.parse(extractJsonText(rawText)) as T;
  } catch {
    throw new ConfigHttpError(
      502,
      'INVALID_LLM_JSON',
      `${contextLabel} returned invalid JSON. Please try again or switch to a JSON-capable model.`
    );
  }
}

function sanitizeConversationMessages(
  history: ChatTurn[] | undefined,
  latestUserText: string,
  maxHistoryTurns = 8
): Array<{role: 'user' | 'assistant'; text: string}> {
  const normalized: Array<{role: 'user' | 'assistant'; text: string}> = [];
  const recent = Array.isArray(history) ? history.slice(-maxHistoryTurns) : [];
  for (const turn of recent) {
    const text = String(turn?.text || '').trim().slice(0, 800);
    if (!text) continue;
    const role: 'user' | 'assistant' = turn.role === 'tutor' ? 'assistant' : 'user';
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      if (prev.text !== text) {
        prev.text = `${prev.text}\n${text}`.slice(0, 1200);
      }
    } else {
      normalized.push({role, text});
    }
  }

  const cleanLatest = latestUserText.trim().slice(0, 1200);
  if (cleanLatest) {
    const last = normalized[normalized.length - 1];
    if (last && last.role === 'user') {
      if (last.text !== cleanLatest) {
        last.text = `${last.text}\n${cleanLatest}`.slice(0, 1200);
      }
    } else {
      normalized.push({role: 'user', text: cleanLatest});
    }
  }

  return normalized;
}

function extractJsonText(rawText: string): string {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    JSON.parse(candidate);
    return candidate;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return candidate.slice(firstBrace, lastBrace + 1);
    }
    return candidate;
  }
}

function extractOpenAiMessageText(payload: unknown): string {
  const root = payload as {
    choices?: Array<{
      message?: {
        content?: string | Array<{type?: string; text?: string}>;
      };
      text?: string;
    }>;
  };
  const msgContent = root?.choices?.[0]?.message?.content;
  if (typeof msgContent === 'string') {
    return msgContent;
  }
  if (Array.isArray(msgContent)) {
    return msgContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }
  if (typeof root?.choices?.[0]?.text === 'string') {
    return root.choices[0].text;
  }
  return '';
}

function resolveGeminiApiKey(userKey: string | undefined): string {
  return String(userKey || '').trim();
}

function validateAndNormalizeLlmConfig(raw: RequestLlmConfig | undefined): {
  providerType: 'openai-compatible' | 'gemini';
  baseUrl: string;
  chatPath: string;
  modelName: string;
  apiKey: string;
  temperature: number;
} {
  const providerType = raw?.providerType === 'gemini' ? 'gemini' : 'openai-compatible';
  const baseUrl = String(raw?.baseUrl || '').trim();
  const modelName = String(raw?.modelName || '').trim();
  const chatPath = String(raw?.chatPath || '/chat/completions').trim() || '/chat/completions';
  const apiKey = String(raw?.apiKey || '').trim();
  const rawTemp = Number(raw?.temperature);
  const temperature = Number.isFinite(rawTemp) ? Math.max(0, Math.min(2, rawTemp)) : 0.6;

  if (!baseUrl || !modelName) {
    throw new ConfigHttpError(
      400,
      'LLM_NOT_CONFIGURED',
      '请先在「模型与语音配置」抽屉中配置后台 LLM 大模型的模型 URL 和模型名称（未默认使用 Gemini）。'
    );
  }

  return {
    providerType,
    baseUrl,
    chatPath,
    modelName,
    apiKey,
    temperature,
  };
}

async function callConfiguredLlm(
  rawConfig: RequestLlmConfig | undefined,
  params: {
    systemInstruction?: string;
    messages: Array<{role: 'user' | 'assistant'; text: string}>;
    expectJson?: boolean;
    geminiResponseSchema?: unknown;
    timeoutMs?: number;
    allowReasoningFallback?: boolean;
  }
): Promise<{text: string; targetUrl: string; modelName: string}> {
  const cfg = validateAndNormalizeLlmConfig(rawConfig);
  const timeoutMs = params.timeoutMs ?? 45000;

  if (cfg.providerType === 'gemini') {
    const targetUrl = resolveGeminiGenerateContentUrl(cfg.baseUrl, cfg.modelName);
    const effectiveKey = resolveGeminiApiKey(cfg.apiKey);
    if (!effectiveKey) {
      throw new ConfigHttpError(
        400,
        'API_KEY_REQUIRED',
        'Gemini endpoint requires an API key in the Model & Voice Config drawer.'
      );
    }

    const generationConfig: Record<string, unknown> = {
      temperature: cfg.temperature,
    };
    if (params.expectJson) {
      generationConfig.responseMimeType = 'application/json';
      if (params.geminiResponseSchema) {
        generationConfig.responseSchema = params.geminiResponseSchema;
      }
    }

    const geminiContents: Array<{role: 'user' | 'model'; parts: Array<{text: string}>}> = [];
    for (const m of params.messages) {
      const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
      const prev = geminiContents[geminiContents.length - 1];
      if (prev && prev.role === role) {
        prev.parts[0].text = `${prev.parts[0].text}\n${m.text}`;
      } else {
        geminiContents.push({role, parts: [{text: m.text}]});
      }
    }
    if (geminiContents.length > 0 && geminiContents[0].role === 'model') {
      geminiContents.unshift({
        role: 'user',
        parts: [{text: '(Begin English speaking session)'}],
      });
    }

    const bodyPayload: Record<string, unknown> = {
      contents: geminiContents,
      generationConfig,
    };
    if (params.systemInstruction) {
      bodyPayload.systemInstruction = {
        parts: [{text: params.systemInstruction}],
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': effectiveKey,
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      const rawRespText = await upstream.text();
      if (!upstream.ok) {
        throw new ConfigHttpError(
          upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
          upstream.status === 429 ? 'RATE_LIMITED' : 'LLM_UPSTREAM_ERROR',
          `LLM (${cfg.modelName}) returned HTTP ${upstream.status}: ${rawRespText.slice(0, 260)}`
        );
      }

      const data = JSON.parse(rawRespText) as {
        candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
      };
      const outText = (data.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();

      if (!outText) {
        throw new ConfigHttpError(502, 'EMPTY_LLM_RESPONSE', 'Configured LLM returned an empty response.');
      }

      return {
        text: params.expectJson ? extractJsonText(outText) : outText,
        targetUrl,
        modelName: cfg.modelName,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ConfigHttpError(504, 'LLM_TIMEOUT', `LLM request timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // OpenAI-compatible Chat Completions
  const targetUrl = resolveSafeEndpointUrl(cfg.baseUrl, cfg.chatPath, 'LLM');
  const openAiMessages: Array<{role: 'system' | 'user' | 'assistant'; content: string}> = [];
  if (params.systemInstruction) {
    openAiMessages.push({
      role: 'system',
      content: params.expectJson
        ? `${params.systemInstruction}\n\nIMPORTANT: Output ONLY valid raw JSON with no markdown code fences or extra commentary.`
        : params.systemInstruction,
    });
  }
  for (const m of params.messages) {
    openAiMessages.push({role: m.role, content: m.text});
  }

  const headers: Record<string, string> = {'Content-Type': 'application/json'};
  if (cfg.apiKey) {
    headers.Authorization = `Bearer ${cfg.apiKey}`;
  }

  const sendOpenAiRequest = async (useResponseFormat: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const payload: Record<string, unknown> = {
        model: cfg.modelName,
        messages: openAiMessages,
        temperature: cfg.temperature,
      };
      if (useResponseFormat) {
        payload.response_format = {type: 'json_object'};
      }
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const respText = await upstream.text();
      return {ok: upstream.ok, status: upstream.status, respText};
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ConfigHttpError(504, 'LLM_TIMEOUT', `LLM request timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };

  let attempt = await sendOpenAiRequest(Boolean(params.expectJson));
  if (
    !attempt.ok &&
    params.expectJson &&
    attempt.status === 400 &&
    /response_format|json_object/i.test(attempt.respText)
  ) {
    // Retry once without response_format for older Ollama / OpenAI-compatible relays
    attempt = await sendOpenAiRequest(false);
  }

  if (!attempt.ok) {
    throw new ConfigHttpError(
      attempt.status >= 400 && attempt.status < 600 ? attempt.status : 502,
      attempt.status === 429 ? 'RATE_LIMITED' : 'LLM_UPSTREAM_ERROR',
      `LLM (${cfg.modelName}) returned HTTP ${attempt.status}: ${attempt.respText.slice(0, 260)}`
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(attempt.respText);
  } catch {
    throw new ConfigHttpError(502, 'INVALID_LLM_PAYLOAD', 'LLM endpoint returned non-JSON response.');
  }

  let outText = extractOpenAiMessageText(parsedBody).trim();
  if (!outText && params.allowReasoningFallback && parsedBody && typeof parsedBody === 'object') {
    const firstChoice = (parsedBody as {choices?: Array<{message?: {reasoning_content?: unknown; reasoning?: unknown}}>}).choices?.[0];
    const rc = firstChoice?.message?.reasoning_content ?? firstChoice?.message?.reasoning;
    if (typeof rc === 'string' && rc.trim()) {
      outText = rc.trim();
    }
  }
  if (!outText) {
    throw new ConfigHttpError(502, 'EMPTY_LLM_RESPONSE', 'Configured LLM returned an empty response.');
  }

  return {
    text: params.expectJson ? extractJsonText(outText) : outText,
    targetUrl,
    modelName: cfg.modelName,
  };
}

function trimMarkdownSmartly(raw: string, maxChars = 32000): string {
  if (raw.length <= maxChars) return raw;
  const headSize = Math.floor(maxChars * 0.62);
  const tailSize = maxChars - headSize - 80;
  return `${raw.slice(0, headSize)}\n\n[... middle section trimmed for faster lesson prep ...]\n\n${raw.slice(-tailSize)}`;
}

function getApiErrorPayload(err: unknown): {status: number; error: string; code?: string} {
  if (err instanceof ConfigHttpError) {
    return {
      status: err.status,
      code: err.code,
      error: err.message,
    };
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return {
      status: 504,
      code: 'UPSTREAM_TIMEOUT',
      error: 'Upstream model or TTS request timed out. Please try again.',
    };
  }
  const rawMessage = err instanceof Error ? err.message : 'Unexpected server error';
  const statusMatch = rawMessage.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  const status = statusMatch ? Number(statusMatch[1]) : 500;

  if (rawMessage.includes('API_KEY_INVALID') || status === 403) {
    return {
      status: 403,
      code: 'API_KEY_ERROR',
      error: 'API key is missing or invalid. Please check your key in Model & Voice Config.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return {
      status: 429,
      code: 'RATE_LIMITED',
      error: 'Upstream model rate limit reached (429). Please pause a moment and try again.',
    };
  }
  if (
    status === 503 ||
    rawMessage.includes('UNAVAILABLE') ||
    rawMessage.toLowerCase().includes('high demand')
  ) {
    return {
      status: 503,
      code: 'MODEL_OVERLOADED',
      error: 'Upstream AI model is temporarily experiencing high demand (503). Please try again shortly.',
    };
  }

  let cleanMessage = rawMessage;
  if (rawMessage.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMessage) as {error?: {message?: string}};
      if (parsed?.error?.message) {
        cleanMessage = parsed.error.message;
      }
    } catch {
      // Keep original message
    }
  }
  return {status, error: cleanMessage};
}

async function startServer() {
  const app = express();

  const SITE_TUTORS_ROOT = path.resolve(__dirname, 'public', 'tutors');

  app.use(express.json({limit: '15mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  // Connectivity test for user-configured LLM URL & model name
  app.post('/api/tutor/llm-test', async (req, res) => {
    const startedAt = Date.now();
    try {
      const {llmConfig} = req.body as {llmConfig?: RequestLlmConfig};
      const result = await callConfiguredLlm(llmConfig, {
        systemInstruction: 'Reply briefly to verify connectivity.',
        messages: [{role: 'user', text: 'Say "Connected and ready" in 3 words.'}],
        timeoutMs: 25000,
        allowReasoningFallback: true,
      });
      res.json({
        ok: true,
        latencyMs: Date.now() - startedAt,
        reply: result.text.slice(0, 120),
        modelName: result.modelName,
        targetUrl: result.targetUrl,
      });
    } catch (err) {
      const payload = getApiErrorPayload(err);
      res.status(payload.status).json(payload);
    }
  });

  // Friendly, concise 1-3 sentence English tutor conversation endpoint
  app.post('/api/tutor/chat', async (req, res) => {
    try {
      const {
        tutorName = 'Claire',
        tutorPersona = 'warm, encouraging 32-year-old English pronunciation coach',
        message = '',
        history = [],
        focusNote = '',
        llmConfig,
      } = req.body as {
        tutorName?: string;
        tutorPersona?: string;
        message?: string;
        history?: ChatTurn[];
        focusNote?: string;
        llmConfig?: RequestLlmConfig;
      };

      const trimmedMessage = String(message).trim();
      if (!trimmedMessage) {
        res.status(400).json({error: 'Message text is required.'});
        return;
      }

      const systemInstruction = [
        `You are ${tutorName}, a ${tutorPersona}.`,
        'Respond to the English learner in 1 to 3 short, natural, spoken sentences (maximum 45 words total).',
        'Be encouraging, clear, and conversational. Gently model natural phrasing or offer a brief pronunciation tip when helpful, and ask one easy follow-up question to keep them speaking.',
        'Output plain spoken English only: no markdown formatting, no bullet lists, no asterisks, no emojis, and no phonetic bracket notation unless spelling out a word naturally.',
        focusNote ? `Current practice focus: ${focusNote}` : '',
      ]
        .filter(Boolean)
        .join(' ');

      const messages = sanitizeConversationMessages(history, trimmedMessage, 8);

      const response = await callConfiguredLlm(llmConfig, {
        systemInstruction,
        messages,
      });

      const reply = response.text.replace(/[*_`#]/g, '').trim();
      if (!reply) {
        res.status(502).json({error: 'Empty response returned from LLM.'});
        return;
      }

      res.json({reply});
    } catch (err) {
      const payload = getApiErrorPayload(err);
      res.status(payload.status).json(payload);
    }
  });

  // Proxy route to OpenAI-compatible local TTS engines (e.g. Kokoro-82M / Kokoro-FastAPI)
  app.post('/api/tutor/local-tts', async (req, res) => {
    const startedAt = Date.now();
    try {
      const {
        baseUrl = 'http://127.0.0.1:8880',
        speechPath = '/v1/audio/speech',
        model = 'kokoro',
        voice = 'af_heart',
        text = '',
        responseFormat = 'wav',
        speed = 1.0,
      } = req.body as {
        baseUrl?: string;
        speechPath?: string;
        model?: string;
        voice?: string;
        text?: string;
        responseFormat?: 'wav' | 'mp3';
        speed?: number;
      };

      const cleanText = String(text || '').trim();
      if (!cleanText) {
        res.status(400).json({error: 'Text is required for Local TTS.'});
        return;
      }

      const targetUrl = resolveSafeEndpointUrl(
        baseUrl,
        speechPath || '/v1/audio/speech',
        'Local TTS'
      );
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);

      try {
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            model: String(model || 'kokoro').trim(),
            input: cleanText.slice(0, 2200),
            voice: String(voice || 'af_heart').trim(),
            response_format: responseFormat === 'mp3' ? 'mp3' : 'wav',
            speed: typeof speed === 'number' && Number.isFinite(speed) ? speed : 1.0,
          }),
          signal: controller.signal,
        });

        if (!upstream.ok) {
          const errBody = await upstream.text().catch(() => '');
          res.status(502).json({
            error: `Local TTS returned HTTP ${upstream.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`,
            targetUrl,
          });
          return;
        }

        const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json')) {
          const jsonPayload = (await upstream.json()) as {
            audioBase64?: string;
            mimeType?: string;
            error?: string;
          };
          if (!jsonPayload.audioBase64) {
            res.status(502).json({
              error: jsonPayload.error || 'Local TTS JSON response did not include audioBase64.',
              targetUrl,
            });
            return;
          }
          res.json({
            audioBase64: jsonPayload.audioBase64,
            mimeType: jsonPayload.mimeType || 'audio/wav',
            latencyMs: Date.now() - startedAt,
            targetUrl,
          });
          return;
        }

        const arrayBuf = await upstream.arrayBuffer();
        if (!arrayBuf || arrayBuf.byteLength < 64) {
          res.status(502).json({
            error: 'Local TTS returned empty audio bytes.',
            targetUrl,
          });
          return;
        }

        const base64Audio = Buffer.from(arrayBuf).toString('base64');
        const mimeType =
          responseFormat === 'mp3' || contentType.includes('mpeg')
            ? 'audio/mpeg'
            : 'audio/wav';

        res.json({
          audioBase64: base64Audio,
          mimeType,
          latencyMs: Date.now() - startedAt,
          targetUrl,
        });
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === 'AbortError'
            ? 'Local TTS request timed out after 15s.'
            : err.message
          : 'Failed to reach Local TTS service.';
      res.status(502).json({error: msg});
    }
  });

  // Helper proxy to inspect available voices from a local Kokoro-FastAPI instance
  app.post('/api/tutor/local-tts/voices', async (req, res) => {
    try {
      const {baseUrl = 'http://127.0.0.1:8880', voicesPath = '/v1/audio/voices'} = req.body as {
        baseUrl?: string;
        voicesPath?: string;
      };
      const targetUrl = resolveSafeEndpointUrl(
        baseUrl,
        voicesPath || '/v1/audio/voices',
        'Local TTS'
      );
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(targetUrl, {method: 'GET', signal: controller.signal});
        if (!upstream.ok) {
          res.status(502).json({error: `Voices endpoint returned HTTP ${upstream.status}`, targetUrl});
          return;
        }
        const data = (await upstream.json()) as {voices?: string[]} | string[];
        const voices = Array.isArray(data)
          ? data
          : Array.isArray(data?.voices)
            ? data.voices
            : [];
        res.json({voices: voices.map(String), targetUrl});
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to list voices from Local TTS.',
      });
    }
  });

  // Audio transcription endpoint using user-configured LLM endpoint (Gemini multimodal or OpenAI Whisper-compatible)
  app.post('/api/tutor/transcribe', async (req, res) => {
    try {
      const {
        audioBase64 = '',
        mimeType = 'audio/webm',
        llmConfig,
      } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        llmConfig?: RequestLlmConfig;
      };

      if (!audioBase64) {
        res.status(400).json({error: 'Audio data is required.'});
        return;
      }

      const cfg = validateAndNormalizeLlmConfig(llmConfig);
      const rawBaseMime = String(mimeType || 'audio/webm')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const normalizedMime =
        rawBaseMime === 'audio/webm' ||
        rawBaseMime === 'audio/mp4' ||
        rawBaseMime === 'audio/mpeg' ||
        rawBaseMime === 'audio/ogg' ||
        rawBaseMime === 'audio/wav' ||
        rawBaseMime === 'audio/x-wav' ||
        rawBaseMime === 'audio/aac'
          ? rawBaseMime === 'audio/x-wav'
            ? 'audio/wav'
            : rawBaseMime
          : 'audio/webm';

      if (cfg.providerType === 'gemini') {
        const targetUrl = resolveGeminiGenerateContentUrl(cfg.baseUrl, cfg.modelName);
        const effectiveKey = resolveGeminiApiKey(cfg.apiKey);
        if (!effectiveKey) {
          throw new ConfigHttpError(
            400,
            'API_KEY_REQUIRED',
            'Gemini API key is required for microphone transcription.'
          );
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 25000);
        try {
          const upstream = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': effectiveKey,
            },
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    {inlineData: {mimeType: normalizedMime, data: audioBase64}},
                    {
                      text: 'Transcribe the spoken English in this audio clip accurately, including very short answers such as "Yes", "No", "Yeah", or "Sure". Output ONLY the exact spoken words with standard punctuation. If the audio contains only silence or background noise with no speech, output an empty string.',
                    },
                  ],
                },
              ],
            }),
            signal: controller.signal,
          });
          if (!upstream.ok) {
            const errTxt = await upstream.text().catch(() => '');
            throw new ConfigHttpError(
              upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
              'TRANSCRIBE_FAILED',
              `Audio transcription returned HTTP ${upstream.status}: ${errTxt.slice(0, 180)}`
            );
          }
          const json = (await upstream.json()) as {
            candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
          };
          let transcript = (json.candidates?.[0]?.content?.parts || [])
            .map((p) => p.text || '')
            .join('')
            .trim();
          if (/^\[?(silence|no speech|inaudible|background noise|music|blank_audio)\]?\.?$/i.test(transcript)) {
            transcript = '';
          }
          transcript = transcript.replace(/^["'“”]+|["'“”]+$/g, '').trim();
          res.json({transcript});
          return;
        } finally {
          clearTimeout(timer);
        }
      }

      // Attempt OpenAI-compatible /audio/transcriptions endpoint on the configured baseUrl
      const targetUrl = resolveSafeEndpointUrl(
        cfg.baseUrl,
        '/audio/transcriptions',
        'Audio Transcription'
      );
      const audioBytes = Buffer.from(audioBase64, 'base64');
      const ext = normalizedMime.includes('mp4')
        ? 'm4a'
        : normalizedMime.includes('wav')
          ? 'wav'
          : normalizedMime.includes('mpeg')
            ? 'mp3'
            : normalizedMime.includes('ogg')
              ? 'ogg'
              : 'webm';
      const form = new FormData();
      form.append('file', new Blob([audioBytes], {type: normalizedMime}), `speech.${ext}`);
      form.append(
        'model',
        /whisper|transcribe/i.test(cfg.modelName) ? cfg.modelName : 'whisper-1'
      );
      form.append('language', 'en');

      const headers: Record<string, string> = {};
      if (cfg.apiKey) {
        headers.Authorization = `Bearer ${cfg.apiKey}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: form,
          signal: controller.signal,
        });
        if (!upstream.ok) {
          throw new ConfigHttpError(
            422,
            'STT_UNSUPPORTED',
            '当前配置的 OpenAI 兼容模型接口不支持 Whisper 语音转写（/audio/transcriptions），请改用键盘输入或更换支持语音转写的模型接口。'
          );
        }
        const data = (await upstream.json()) as {text?: string};
        const transcript = String(data.text || '').trim();
        res.json({transcript});
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      const payload = getApiErrorPayload(err);
      res.status(payload.status).json(payload);
    }
  });

  // Sound + visual multimodal video analyzer using user-configured LLM (requires Gemini multimodal endpoint)
  app.post(
    '/api/factory/analyze-video',
    express.raw({
      type: ['video/*', 'application/octet-stream'],
      limit: '40mb',
    }),
    async (req, res) => {
      let tempFilePath: string | null = null;
      let uploadedFileName: string | null = null;
      let geminiClient: GoogleGenAI | null = null;

      try {
        let headerLlmConfig: RequestLlmConfig | undefined;
        const rawLlmHeader = req.headers['x-llm-config'];
        if (typeof rawLlmHeader === 'string' && rawLlmHeader.trim()) {
          try {
            const decodedJson = Buffer.from(rawLlmHeader.trim(), 'base64').toString('utf8');
            headerLlmConfig = JSON.parse(decodedJson) as RequestLlmConfig;
          } catch {
            // Leave undefined to trigger validation error
          }
        }

        const cfg = validateAndNormalizeLlmConfig(headerLlmConfig);
        if (cfg.providerType !== 'gemini') {
          throw new ConfigHttpError(
            400,
            'VIDEO_REQUIRES_GEMINI',
            '8 秒视频音画同步抽帧需要支持视频多模态的模型（请在「模型与语音配置」抽屉中选择 Gemini API 并填写支持视频的模型名称）；也可使用「图片模式」本地免大模型导入。'
          );
        }

        const effectiveKey = resolveGeminiApiKey(cfg.apiKey);
        if (!effectiveKey) {
          throw new ConfigHttpError(
            400,
            'API_KEY_REQUIRED',
            '请在「模型与语音配置」抽屉中填写用于视频分析的模型 API Key。'
          );
        }

        const videoBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (videoBuffer.length === 0) {
          res.status(400).json({error: 'No video file received. Please upload an MP4, WebM, or MOV clip.'});
          return;
        }
        if (videoBuffer.length > MAX_UPLOAD_VIDEO_BYTES) {
          res.status(413).json({error: 'Video clip exceeds 40 MB limit. Please upload a shorter ~8-second clip.'});
          return;
        }

        const mimeType = normalizeVideoMimeType(req.headers['content-type']);
        const rawDuration = Number(req.headers['x-video-duration-ms']);
        const durationMs =
          Number.isFinite(rawDuration) && rawDuration >= 500 && rawDuration <= 60000
            ? Math.round(rawDuration)
            : 8000;

        let expectedScript = '';
        const rawScriptHeader = req.headers['x-expected-script'];
        if (typeof rawScriptHeader === 'string' && rawScriptHeader.trim()) {
          try {
            expectedScript = decodeURIComponent(rawScriptHeader).slice(0, 400).trim();
          } catch {
            expectedScript = rawScriptHeader.slice(0, 400).trim();
          }
        }

        const analysisPrompt = [
          `You are a phonetic lip-sync audio-visual analyst extracting 19 exact frame timestamps from a short studio portrait video (total duration: ${durationMs} ms).`,
          expectedScript
            ? `Expected spoken calibration script: "${expectedScript}"`
            : 'Listen to the spoken audio track and inspect the mouth and eye frames closely.',
          '',
          'TASK:',
          '1. Listen to the audio soundtrack and transcribe what the speaker actually says.',
          '2. Using BOTH the spoken sound timing (audible phonemes) AND visual mouth/eye inspection, choose the single best millisecond timestamp (integer between 0 and ' +
            Math.max(0, durationMs - 30) +
            ') for EACH of the following 19 required slotId values:',
          '- BASE: Cleanest silent resting frame (prefer opening silent pause, relaxed closed lips, eyes open looking straight at camera).',
          '- V00: Calm silent resting neutral frame with lips gently closed.',
          '- BLINK: Exact frame where both eyelids are fully closed during a natural blink (prefer a blink when mouth is calm/closed).',
          '- V01: Bilabial (/p, b, m/) — lips cleanly pressed together right on the audible bilabial closure.',
          '- V02: Open Jaw (/ɑ, æ, aɪ/) — clear stressed open vowel mouth peak.',
          '- V03: Spread Smile (/i, ɪ, eɪ/) — clear horizontally spread vowel peak.',
          '- V04: Rounded (/oʊ, u, w/) — clear rounded lips vowel peak.',
          '- V05: Labiodental (/f, v/) — upper front teeth cleanly touching lower lip during audible /f/ or /v/.',
          '- V06: Dental (/θ, ð/) — tongue tip lightly visible between front teeth during audible /θ/ or /ð/.',
          '- V07: Half-Open Schwa (/ə, ʌ, ɛ/) — relaxed mid-open neutral vowel.',
          '- V08: Velar / Back (/k, g, ŋ, ɔ/) — moderate open back-tongue articulation.',
          '- V09: Alveolar (/t, d, n, l, s, z/) — small crisp opening with teeth near together.',
          '- V10: Post-Alveolar (/ʃ, ʒ, tʃ, dʒ, r/) — clear stressed flared lip rounding (/ʃ, tʃ/).',
          '- V02_natural: Calmer, more relaxed open-jaw vowel (different timestamp from V02).',
          '- V03_natural: Calmer, more relaxed lip spread (different timestamp from V03).',
          '- V04_natural: Calmer, more relaxed lip rounding (different timestamp from V04).',
          '- V05_natural: Calmer, lighter labiodental contact (different timestamp from V05).',
          '- V06_natural: Calmer, subtler dental contact (different timestamp from V06).',
          '- V10_natural: Calmer, softer post-alveolar rounding (different timestamp from V10).',
          '',
          'RULES:',
          '- Return ALL 19 slotId entries exactly once.',
          '- Every timestampMs must be an integer within [0, ' + Math.max(0, durationMs - 30) + '].',
          '- Match each viseme to the exact audible phoneme moment in the soundtrack, verified visually so the frame is sharp.',
        ].join('\n');

        const responseSchema = {
          type: Type.OBJECT,
          properties: {
            transcript: {type: Type.STRING},
            selections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  slotId: {type: Type.STRING, enum: [...ALL_VIDEO_SLOTS]},
                  timestampMs: {type: Type.INTEGER},
                  matchedWord: {type: Type.STRING},
                  matchedPhoneme: {type: Type.STRING},
                  confidence: {type: Type.STRING, enum: ['high', 'medium', 'low']},
                  reason: {type: Type.STRING},
                },
                required: ['slotId', 'timestampMs', 'matchedWord', 'matchedPhoneme', 'confidence', 'reason'],
              },
            },
          },
          required: ['transcript', 'selections'],
        };

        let rawText = '';
        if (videoBuffer.length <= MAX_INLINE_VIDEO_BYTES) {
          const targetUrl = resolveGeminiGenerateContentUrl(cfg.baseUrl, cfg.modelName);
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 90000);
          try {
            const upstream = await fetch(targetUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': effectiveKey,
              },
              body: JSON.stringify({
                contents: [
                  {
                    role: 'user',
                    parts: [
                      {inlineData: {mimeType, data: videoBuffer.toString('base64')}},
                      {text: analysisPrompt},
                    ],
                  },
                ],
                generationConfig: {
                  temperature: 0.2,
                  responseMimeType: 'application/json',
                  responseSchema,
                },
              }),
              signal: controller.signal,
            });
            if (!upstream.ok) {
              const errTxt = await upstream.text().catch(() => '');
              throw new ConfigHttpError(
                upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
                'VIDEO_ANALYZE_ERROR',
                `Video analyzer (${cfg.modelName}) returned HTTP ${upstream.status}: ${errTxt.slice(0, 220)}`
              );
            }
            const json = (await upstream.json()) as {
              candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
            };
            rawText = (json.candidates?.[0]?.content?.parts || [])
              .map((p) => p.text || '')
              .join('')
              .trim();
          } finally {
            clearTimeout(timer);
          }
        } else {
          // Large videos (18–40 MB) require Google Files API on official endpoint
          const safeBase = resolveSafeEndpointUrl(cfg.baseUrl, '', 'Gemini Video Analyzer');
          const parsedUrl = new URL(safeBase);
          if (parsedUrl.hostname.toLowerCase() !== 'generativelanguage.googleapis.com') {
            throw new ConfigHttpError(
              413,
              'VIDEO_TOO_LARGE_FOR_PROXY',
              'Custom Gemini relay URLs only support inline videos up to 18 MB. Please trim/compress your clip under 18 MB.'
            );
          }
          geminiClient = new GoogleGenAI({apiKey: effectiveKey});
          const ext = extensionForVideoMime(mimeType);
          tempFilePath = path.join(os.tmpdir(), `tutor-video-${crypto.randomUUID()}${ext}`);
          await fsPromises.writeFile(tempFilePath, videoBuffer);

          let fileRecord = await geminiClient.files.upload({
            file: tempFilePath,
            config: {mimeType},
          });
          uploadedFileName = fileRecord.name ?? null;

          const deadline = Date.now() + 45000;
          while (fileRecord.state === 'PROCESSING' && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 1500));
            if (!fileRecord.name) break;
            fileRecord = await geminiClient.files.get({name: fileRecord.name});
          }

          if (fileRecord.state === 'PROCESSING') {
            throw new ConfigHttpError(
              504,
              'VIDEO_PROCESSING_TIMEOUT',
              'Video processing on Gemini Files API timed out after 45s. Please try a shorter or smaller MP4 clip.'
            );
          }
          if (fileRecord.state === 'FAILED' || !fileRecord.uri) {
            throw new ConfigHttpError(
              502,
              'VIDEO_PROCESSING_FAILED',
              'Could not process the uploaded video file. Please try an MP4 clip.'
            );
          }

          const resp = await geminiClient.models.generateContent({
            model: cfg.modelName,
            contents: {
              parts: [
                {fileData: {fileUri: fileRecord.uri, mimeType: fileRecord.mimeType || mimeType}},
                {text: analysisPrompt},
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema,
            },
          });
          rawText = (resp.text ?? '').trim();
        }

        if (!rawText) {
          res.status(502).json({error: 'Video analysis model returned an empty response.'});
          return;
        }

        const parsed = parseLlmJsonOrThrow<{
          transcript?: string;
          selections?: RawSlotSelection[];
        }>(rawText, 'Video analyzer');

        const maxMs = Math.max(0, durationMs - 30);
        const bySlot = new Map<VideoSlotKey, RawSlotSelection>();
        if (Array.isArray(parsed.selections)) {
          for (const item of parsed.selections) {
            if (item?.slotId && ALL_VIDEO_SLOTS.includes(item.slotId as VideoSlotKey)) {
              bySlot.set(item.slotId as VideoSlotKey, item);
            }
          }
        }

        const normalizedSelections = ALL_VIDEO_SLOTS.map((slotId, index) => {
          const hit = bySlot.get(slotId);
          if (hit && Number.isFinite(Number(hit.timestampMs))) {
            const clampedMs = Math.max(0, Math.min(maxMs, Math.round(Number(hit.timestampMs))));
            const conf =
              hit.confidence === 'high' || hit.confidence === 'medium' || hit.confidence === 'low'
                ? hit.confidence
                : 'medium';
            return {
              slotId,
              timestampMs: clampedMs,
              matchedWord: String(hit.matchedWord || 'speech').slice(0, 60),
              matchedPhoneme: String(hit.matchedPhoneme || slotId).slice(0, 32),
              confidence: conf,
              reason: String(hit.reason || 'Matched from video audio and visual articulation.').slice(0, 160),
            };
          }

          const fallbackMs = Math.min(
            maxMs,
            Math.round((index / Math.max(1, ALL_VIDEO_SLOTS.length - 1)) * maxMs)
          );
          return {
            slotId,
            timestampMs: fallbackMs,
            matchedWord: 'manual check',
            matchedPhoneme: slotId,
            confidence: 'low' as const,
            reason: 'Slot not cleanly isolated in audio — use the +/- frame nudge controls to refine.',
          };
        });

        res.json({
          transcript: String(parsed.transcript || '').trim(),
          durationMs,
          selections: normalizedSelections,
        });
      } catch (err) {
        const payload = getApiErrorPayload(err);
        res.status(payload.status).json(payload);
      } finally {
        if (geminiClient && uploadedFileName) {
          void geminiClient.files.delete({name: uploadedFileName}).catch(() => {});
        }
        if (tempFilePath) {
          void fsPromises.unlink(tempFilePath).catch(() => {});
        }
      }
    }
  );

  // Lesson Prep: Parse uploaded Markdown into a 3-stage speaking lesson plan using user-configured LLM
  app.post('/api/practice/prepare', async (req, res) => {
    try {
      const {markdown = '', fileName = 'study-notes.md', llmConfig} = req.body as {
        markdown?: string;
        fileName?: string;
        llmConfig?: RequestLlmConfig;
      };

      const trimmedMd = String(markdown).trim();
      if (trimmedMd.length < 30) {
        res.status(400).json({
          error:
            'Markdown file is too short. Please upload a .md file containing video subtitles or vocabulary notes.',
        });
        return;
      }

      const safeFileName = String(fileName || 'study-notes.md')
        .replace(/[^\w.\-\u4e00-\u9fff ]+/g, '')
        .slice(0, 100);

      const prepPrompt = [
        'You are an expert English speaking curriculum designer creating a structured voice-practice lesson plan from a learner’s Markdown study notes (typically containing YouTube video subtitles/transcript and saved vocabulary notes).',
        '',
        'Generate a clean JSON object with these exact 4 keys: "topic", "target_words", "micro_script", "questions":',
        '1. "topic": One crisp, natural English sentence summarizing the video’s core topic (max 22 words).',
        '2. "target_words": An array of 6 to 10 high-value target words or phrasal verbs. Prioritize words explicitly highlighted or listed in the learner’s notes; if fewer than 6 are explicitly listed, supplement with useful B1–C1 vocabulary from the transcript.',
        '   - Each item MUST have: "word" (the target word/expression), "chunk" (a natural 4–10 word spoken English collocation or phrase taken from or faithfully adapted from the video context), and "definition" (a short, clear, simple English explanation under 14 words; no Chinese).',
        '3. "micro_script": A cohesive, natural spoken English blind-listening monologue of approximately 150 words (135–165 words) rewritten from the uploaded transcript. It MUST naturally weave in EVERY target word from target_words at least once. Plain spoken prose only: no markdown, no bullets, no headings, no emojis.',
        '4. "questions": An array of exactly 5 spoken practice questions for free conversation:',
        '   - Items 1–3 MUST have "type": "yes_no" — warm, accessible Yes/No questions grounded in the video topic.',
        '   - Items 4–5 MUST have "type": "open" — open-ended statement questions asking the learner to explain an opinion or personal example in 1–2 sentences using the target vocabulary.',
        '   - Each question MUST have "type", "prompt", and "targetWords" (array of 1 to 3 words from target_words).',
        '',
        'UPLOADED MARKDOWN CONTENT:',
        trimMarkdownSmartly(trimmedMd, 32000),
      ].join('\n');

      const response = await callConfiguredLlm(llmConfig, {
        systemInstruction: 'Output strictly valid JSON matching the requested schema.',
        messages: [{role: 'user', text: prepPrompt}],
        expectJson: true,
        geminiResponseSchema: {
          type: Type.OBJECT,
          properties: {
            topic: {type: Type.STRING},
            target_words: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  word: {type: Type.STRING},
                  chunk: {type: Type.STRING},
                  definition: {type: Type.STRING},
                },
                required: ['word', 'chunk', 'definition'],
              },
            },
            micro_script: {type: Type.STRING},
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: {type: Type.STRING, enum: ['yes_no', 'open']},
                  prompt: {type: Type.STRING},
                  targetWords: {type: Type.ARRAY, items: {type: Type.STRING}},
                },
                required: ['type', 'prompt', 'targetWords'],
              },
            },
          },
          required: ['topic', 'target_words', 'micro_script', 'questions'],
        },
        timeoutMs: 60000,
      });

      const parsed = parseLlmJsonOrThrow<{
        topic?: string;
        target_words?: Array<{word?: string; chunk?: string; definition?: string}>;
        micro_script?: string;
        questions?: Array<{type?: string; prompt?: string; targetWords?: string[]}>;
      }>(response.text, 'Lesson preparation LLM');

      const cleanTargetWords = (Array.isArray(parsed.target_words) ? parsed.target_words : [])
        .map((item, idx) => ({
          id: `tw-${idx + 1}`,
          word: String(item.word || '')
            .replace(/[*_`#]/g, '')
            .trim()
            .slice(0, 60),
          chunk: String(item.chunk || item.word || '')
            .replace(/[*_`#]/g, '')
            .trim()
            .slice(0, 140),
          definition: String(item.definition || '')
            .replace(/[*_`#]/g, '')
            .trim()
            .slice(0, 160),
          used: false,
        }))
        .filter((item) => item.word.length > 0)
        .slice(0, 12);

      if (cleanTargetWords.length === 0) {
        res.status(502).json({
          error: 'Could not extract target vocabulary from the uploaded Markdown file.',
        });
        return;
      }

      const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
      const yesNoQuestions = rawQuestions
        .filter((q) => q.type === 'yes_no' && String(q.prompt || '').trim())
        .slice(0, 3);
      const openQuestions = rawQuestions
        .filter((q) => q.type === 'open' && String(q.prompt || '').trim())
        .slice(0, 2);
      const orderedRaw = [...yesNoQuestions, ...openQuestions];

      if (orderedRaw.length < 5) {
        for (const q of rawQuestions) {
          if (orderedRaw.length >= 5) break;
          if (!orderedRaw.includes(q) && String(q.prompt || '').trim()) {
            orderedRaw.push(q);
          }
        }
      }

      const cleanQuestions = orderedRaw.slice(0, 5).map((q, idx) => ({
        id: `q-${idx + 1}`,
        type: (idx < 3 ? 'yes_no' : 'open') as 'yes_no' | 'open',
        prompt: String(q.prompt || '')
          .replace(/[*_`#]/g, '')
          .trim()
          .slice(0, 240),
        targetWords: Array.isArray(q.targetWords)
          ? q.targetWords
              .map((w) => String(w || '').trim())
              .filter(Boolean)
              .slice(0, 4)
          : [],
      }));

      const microScript = String(parsed.micro_script || '')
        .replace(/[*_`#]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 2000);

      if (!microScript) {
        res.status(502).json({error: 'Could not generate a blind-listening micro-script.'});
        return;
      }

      const lessonPlan = {
        id: `lesson-${Date.now()}`,
        fileName: safeFileName || 'study-notes.md',
        createdAt: Date.now(),
        topic: String(parsed.topic || 'Video Speaking Review')
          .replace(/[*_`#]/g, '')
          .trim()
          .slice(0, 200),
        target_words: cleanTargetWords,
        micro_script: microScript,
        questions: cleanQuestions,
      };

      res.json({lessonPlan});
    } catch (err) {
      const payload = getApiErrorPayload(err);
      res.status(payload.status).json(payload);
    }
  });

  // Stage 3 Free Practice Reply: Dynamic follow-up, natural Recasting, and active target-word detection
  app.post('/api/practice/reply', async (req, res) => {
    try {
      const {
        tutorName = 'Claire',
        tutorPersona = 'warm, encouraging 32-year-old English pronunciation coach',
        lessonPlan,
        currentQuestionIndex = 0,
        userMessage = '',
        history = [],
        llmConfig,
      } = req.body as {
        tutorName?: string;
        tutorPersona?: string;
        lessonPlan?: {
          topic?: string;
          target_words?: Array<{
            id: string;
            word: string;
            chunk: string;
            definition: string;
            used: boolean;
          }>;
          questions?: Array<{
            id: string;
            type: 'yes_no' | 'open';
            prompt: string;
            targetWords?: string[];
          }>;
        };
        currentQuestionIndex?: number;
        userMessage?: string;
        history?: ChatTurn[];
        llmConfig?: RequestLlmConfig;
      };

      const trimmedUserMsg = String(userMessage).trim();
      if (!trimmedUserMsg) {
        res.status(400).json({error: 'Spoken or typed answer is required.'});
        return;
      }

      const targetWords = Array.isArray(lessonPlan?.target_words) ? lessonPlan!.target_words : [];
      const questions = Array.isArray(lessonPlan?.questions) ? lessonPlan!.questions : [];
      const safeIndex = Math.max(
        0,
        Math.min(Math.max(0, questions.length - 1), Number(currentQuestionIndex) || 0)
      );
      const activeQuestion = questions[safeIndex];
      const nextQuestion = questions[safeIndex + 1];

      const vocabCatalog = targetWords
        .map((tw) => `- ${tw.id}: "${tw.word}" (chunk: "${tw.chunk}") [${tw.used ? 'already used' : 'not yet used'}]`)
        .join('\n');

      const systemInstruction = [
        `You are ${tutorName}, a ${tutorPersona}, leading Stage 3 Free Speaking Practice based on a video lesson.`,
        `Lesson Topic: ${lessonPlan?.topic || 'English Speaking Review'}`,
        activeQuestion
          ? `Current Practice Question (#${safeIndex + 1} of ${questions.length}, ${activeQuestion.type === 'yes_no' ? 'Yes/No warm-up' : 'Open statement'}): "${activeQuestion.prompt}"`
          : '',
        nextQuestion
          ? `Next Practice Question (#${safeIndex + 2} of ${questions.length}, ${nextQuestion.type === 'yes_no' ? 'Yes/No warm-up' : 'Open statement'}): "${nextQuestion.prompt}"`
          : 'This is the final question of the 5-question practice set.',
        '',
        'Target Vocabulary Checklist:',
        vocabCatalog || '(none)',
        '',
        'TEACHING RULES:',
        '1. Reply in 2 to 3 warm, natural spoken English sentences (max 65 words total). Plain spoken English only: no markdown, no asterisks, no bullet lists, no emojis.',
        '2. QUESTION PROGRESSION:',
        '   - For Yes/No warm-up questions (#1-#3): A brief answer like "Yes", "No", "Yeah", or "Not really" is valid and great. Warmly acknowledge in 1 brief sentence, set "advanceQuestion" to true, and ask the Next Practice Question at the end of "reply".',
        '   - For Open Statement questions (#4-#5): React genuinely. If they gave a meaningful statement, set "advanceQuestion" to true and ask the Next Practice Question (or congratulate them on finishing #5).',
        '3. RECASTING: If the learner spoke a full sentence with grammar slips or unnatural phrasing, put a clean, idiomatic spoken English version in "recast"; otherwise set "recast" to "".',
        '4. USED WORD DETECTION: Check ONLY the learner’s latest message and list exact "id" values (e.g. "tw-1") of any target_words used.',
        '5. Return valid JSON with exact keys: "reply" (string), "recast" (string), "usedWordIds" (string[]), "advanceQuestion" (boolean).',
      ]
        .filter(Boolean)
        .join('\n');

      const messages = sanitizeConversationMessages(history, trimmedUserMsg, 8);

      const response = await callConfiguredLlm(llmConfig, {
        systemInstruction,
        messages,
        expectJson: true,
        geminiResponseSchema: {
          type: Type.OBJECT,
          properties: {
            reply: {type: Type.STRING},
            recast: {type: Type.STRING},
            usedWordIds: {type: Type.ARRAY, items: {type: Type.STRING}},
            advanceQuestion: {type: Type.BOOLEAN},
          },
          required: ['reply', 'recast', 'usedWordIds', 'advanceQuestion'],
        },
      });

      const parsed = parseLlmJsonOrThrow<{
        reply?: string;
        recast?: string;
        usedWordIds?: string[];
        advanceQuestion?: boolean;
      }>(response.text, 'Practice reply LLM');

      const validIds = new Set(targetWords.map((w) => w.id));
      const detectedIds = new Set<string>(
        (Array.isArray(parsed.usedWordIds) ? parsed.usedWordIds : []).filter((id) =>
          validIds.has(id)
        )
      );

      const lowerUser = trimmedUserMsg.toLowerCase();
      for (const tw of targetWords) {
        const needle = tw.word.toLowerCase().trim();
        if (needle.length >= 2) {
          const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const boundaryRegex = new RegExp(`(?:^|[^a-z0-9'])${escaped}(?:$|[^a-z0-9'])`, 'i');
          if (boundaryRegex.test(lowerUser)) {
            detectedIds.add(tw.id);
          }
        }
      }

      const cleanReply = String(parsed.reply || '')
        .replace(/[*_`#]/g, '')
        .trim();
      if (!cleanReply) {
        res.status(502).json({error: 'Empty practice reply returned from LLM.'});
        return;
      }

      res.json({
        reply: cleanReply,
        recast: String(parsed.recast || '')
          .replace(/[*_`#]/g, '')
          .trim()
          .slice(0, 260),
        usedWordIds: Array.from(detectedIds),
        advanceQuestion: Boolean(parsed.advanceQuestion),
      });
    } catch (err) {
      const payload = getApiErrorPayload(err);
      res.status(payload.status).json(payload);
    }
  });

  app.use('/tutors', express.static(SITE_TUTORS_ROOT));

  if (!IS_PROD) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
