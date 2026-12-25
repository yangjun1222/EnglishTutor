/**
 * Cloudflare Pages Functions catch-all API handler for `/api/*`.
 * Mirrors `server.ts` using 100% Web Standard APIs (zero Node.js dependencies)
 * so pushing to GitHub auto-deploys both the Vite frontend (`dist/`) and all
 * backend API endpoints on Cloudflare Pages.
 */

interface PagesEnv {
  ALLOW_PRIVATE_UPSTREAM?: string;
}

interface PagesFunctionContext {
  request: Request;
  env: PagesEnv;
  params: Record<string, string | string[]>;
}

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

class ConfigHttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}


function splitTextForLocalTts(rawText: string, maxChars = 280): string[] {
  const normalized = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 4000);
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const rawSentences = normalized
    .split(/(?<=[.!?。！？;；])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const pieces: string[] = [];
  for (const sentence of rawSentences) {
    if (sentence.length <= maxChars) {
      pieces.push(sentence);
      continue;
    }
    const subClauses = sentence
      .split(/(?<=[,，:：—–])\s+/)
      .map((c) => c.trim())
      .filter(Boolean);
    for (const clause of subClauses) {
      if (clause.length <= maxChars) {
        pieces.push(clause);
      } else {
        const words = clause.split(/\s+/);
        let cur = '';
        for (const w of words) {
          if (!cur) {
            cur = w;
          } else if (cur.length + 1 + w.length <= maxChars) {
            cur = `${cur} ${w}`;
          } else {
            pieces.push(cur);
            cur = w;
          }
        }
        if (cur) pieces.push(cur);
      }
    }
  }

  const chunks: string[] = [];
  let current = '';
  for (const p of pieces) {
    if (!current) {
      current = p;
    } else if (current.length + 1 + p.length <= maxChars) {
      current = `${current} ${p}`;
    } else {
      chunks.push(current);
      current = p;
    }
  }
  if (current) chunks.push(current);
  return chunks.length > 0 ? chunks : [normalized.slice(0, maxChars)];
}

function parseWavPcmChunk(bytes: Uint8Array): {
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
} | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) {
    return null;
  }
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 24000;
  let bitsPerSample = 16;
  let foundFmt = false;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyOffset = offset + 8;
    if (chunkId === 0x666d7420 && bodyOffset + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(bodyOffset, true);
      numChannels = view.getUint16(bodyOffset + 2, true);
      sampleRate = view.getUint32(bodyOffset + 4, true);
      bitsPerSample = view.getUint16(bodyOffset + 14, true);
      foundFmt = true;
    } else if (chunkId === 0x64617461) {
      dataOffset = bodyOffset;
      const available = bytes.byteLength - bodyOffset;
      dataSize = chunkSize > 0 && chunkSize <= available ? chunkSize : available;
      break;
    }
    const step = chunkSize + (chunkSize % 2);
    if (step <= 0) break;
    offset = bodyOffset + step;
  }

  if (!foundFmt || dataOffset < 0 || dataSize <= 0) return null;
  return {
    audioFormat,
    numChannels,
    sampleRate,
    bitsPerSample,
    pcmData: bytes.subarray(dataOffset, dataOffset + dataSize),
  };
}

function concatLocalTtsAudioChunks(chunks: Uint8Array[], mimeType: string): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];

  const isWav = mimeType.includes('wav') || parseWavPcmChunk(chunks[0]) !== null;
  if (isWav) {
    const parsed = chunks.map(parseWavPcmChunk);
    const first = parsed[0];
    if (
      first &&
      parsed.every(
        (p) =>
          p !== null &&
          p.audioFormat === first.audioFormat &&
          p.numChannels === first.numChannels &&
          p.sampleRate === first.sampleRate &&
          p.bitsPerSample === first.bitsPerSample
      )
    ) {
      const bytesPerSample = Math.max(1, Math.floor(first.bitsPerSample / 8));
      const blockAlign = first.numChannels * bytesPerSample;
      const pauseFrames = Math.round(first.sampleRate * 0.12);
      const pauseBytesLen = pauseFrames * blockAlign;

      let totalDataBytes = 0;
      for (let i = 0; i < parsed.length; i++) {
        totalDataBytes += parsed[i]!.pcmData.byteLength;
        if (i < parsed.length - 1) totalDataBytes += pauseBytesLen;
      }

      const out = new Uint8Array(44 + totalDataBytes);
      const view = new DataView(out.buffer);
      const byteRate = first.sampleRate * blockAlign;

      view.setUint32(0, 0x52494646, false); // "RIFF"
      view.setUint32(4, 36 + totalDataBytes, true);
      view.setUint32(8, 0x57415645, false); // "WAVE"
      view.setUint32(12, 0x666d7420, false); // "fmt "
      view.setUint32(16, 16, true);
      view.setUint16(20, first.audioFormat, true);
      view.setUint16(22, first.numChannels, true);
      view.setUint32(24, first.sampleRate, true);
      view.setUint32(28, byteRate, true);
      view.setUint16(32, blockAlign, true);
      view.setUint16(34, first.bitsPerSample, true);
      view.setUint32(36, 0x64617461, false); // "data"
      view.setUint32(40, totalDataBytes, true);

      let cursor = 44;
      for (let i = 0; i < parsed.length; i++) {
        const pcm = parsed[i]!.pcmData;
        out.set(pcm, cursor);
        cursor += pcm.byteLength;
        if (i < parsed.length - 1) {
          cursor += pauseBytesLen; // Already zero-initialized silence
        }
      }
      return out;
    }
  }

  // MP3 / fallback binary concatenation (strip ID3v2 header on chunks after the first)
  const stripped = chunks.map((chunk, idx) => {
    if (
      idx > 0 &&
      chunk.byteLength >= 10 &&
      chunk[0] === 0x49 &&
      chunk[1] === 0x44 &&
      chunk[2] === 0x33
    ) {
      const id3Size =
        ((chunk[6] & 0x7f) << 21) |
        ((chunk[7] & 0x7f) << 14) |
        ((chunk[8] & 0x7f) << 7) |
        (chunk[9] & 0x7f);
      const skip = 10 + id3Size;
      if (skip < chunk.byteLength) return chunk.subarray(skip);
    }
    return chunk;
  });

  const totalLen = stripped.reduce((sum, b) => sum + b.byteLength, 0);
  const combined = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of stripped) {
    combined.set(part, pos);
    pos += part.byteLength;
  }
  return combined;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function base64ToUtf8(base64: string): string {
  return new TextDecoder().decode(base64ToBytes(base64));
}

function joinApiEndpointUrl(baseUrl: string, apiPath: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanPath = apiPath.trim().startsWith('/') ? apiPath.trim() : `/${apiPath.trim()}`;
  if (!cleanBase) return cleanPath;
  if (cleanBase.endsWith(cleanPath)) return cleanBase;
  if (cleanBase.endsWith('/v1') && cleanPath.startsWith('/v1/')) {
    return `${cleanBase}${cleanPath.slice(3)}`;
  }
  return `${cleanBase}${cleanPath}`;
}

function resolveSafeEndpointUrl(
  baseUrl: string,
  apiPath: string,
  purposeLabel: string,
  env: PagesEnv
): string {
  const rawBase = String(baseUrl || '').trim();
  if (!rawBase) {
    throw new ConfigHttpError(
      400,
      'MODEL_URL_MISSING',
      `${purposeLabel} URL is not configured. Please open "Models & Voice" and enter the model URL.`
    );
  }

  let parsed: URL;
  try {
    const joined = apiPath ? joinApiEndpointUrl(rawBase, apiPath) : rawBase;
    parsed = new URL(joined);
  } catch {
    throw new ConfigHttpError(
      400,
      'INVALID_URL',
      `${purposeLabel} URL is invalid. Include http:// or https://.`
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigHttpError(
      400,
      'INVALID_PROTOCOL',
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

  // On Cloudflare edge, block private/loopback upstreams by default unless explicitly opted in
  const allowPrivate = env.ALLOW_PRIVATE_UPSTREAM === 'true';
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

  if (isDisallowedMetadataOrSpecial || (!allowPrivate && isPrivateNet)) {
    throw new ConfigHttpError(
      400,
      'DISALLOWED_HOST',
      `${purposeLabel} URL points to a blocked or private address that cannot be reached from Cloudflare Pages.`
    );
  }

  return parsed.toString();
}

function resolveGeminiGenerateContentUrl(baseUrl: string, modelName: string, env: PagesEnv): string {
  const safeBase = resolveSafeEndpointUrl(baseUrl, '', 'Gemini API', env).replace(/\/+$/, '');
  const cleanModel = modelName.trim().replace(/^models\//, '');
  if (safeBase.includes(':generateContent')) {
    return safeBase;
  }
  if (/\/v1(beta)?$/i.test(safeBase)) {
    return `${safeBase}/models/${cleanModel}:generateContent`;
  }
  return `${safeBase}/v1beta/models/${cleanModel}:generateContent`;
}

function extractJsonText(rawText: string): string {
  const trimmed = String(rawText || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function parseLlmJsonOrThrow<T>(rawText: string, contextLabel: string): T {
  const extracted = extractJsonText(rawText);
  try {
    return JSON.parse(extracted) as T;
  } catch {
    const cleaned = extracted.replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      throw new ConfigHttpError(
        502,
        'INVALID_LLM_JSON',
        `${contextLabel} returned invalid JSON. Please try again or switch to a JSON-capable model.`
      );
    }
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
  const chatPath = String(raw?.chatPath || '/chat/completions').trim() || '/chat/completions';
  const modelName = String(raw?.modelName || '').trim();
  const apiKey = String(raw?.apiKey || '').trim();
  const temperature =
    typeof raw?.temperature === 'number' && Number.isFinite(raw.temperature)
      ? Math.max(0, Math.min(2, raw.temperature))
      : 0.6;

  if (!baseUrl || !modelName) {
    throw new ConfigHttpError(
      400,
      'LLM_NOT_CONFIGURED',
      'Backend LLM is not configured yet. Open "Models & Voice" and enter your Model URL and Model Name.'
    );
  }

  return {providerType, baseUrl, chatPath, modelName, apiKey, temperature};
}

function extractOpenAiContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part) {
          return String((part as {text?: unknown}).text || '');
        }
        return '';
      })
      .join('');
  }
  return '';
}

async function callConfiguredLlm(
  rawConfig: RequestLlmConfig | undefined,
  env: PagesEnv,
  params: {
    systemInstruction?: string;
    messages: Array<{role: 'user' | 'assistant'; text: string}>;
    expectJson?: boolean;
    geminiResponseSchema?: unknown;
    temperatureOverride?: number;
    maxTokens?: number;
    timeoutMs?: number;
    allowReasoningFallback?: boolean;
  }
): Promise<{text: string; targetUrl: string; modelName: string}> {
  const cfg = validateAndNormalizeLlmConfig(rawConfig);
  const temperature = params.temperatureOverride ?? cfg.temperature;
  const timeoutMs = params.timeoutMs ?? 45000;

  if (cfg.providerType === 'gemini') {
    const targetUrl = resolveGeminiGenerateContentUrl(cfg.baseUrl, cfg.modelName, env);
    if (!cfg.apiKey) {
      throw new ConfigHttpError(
        400,
        'API_KEY_REQUIRED',
        'Gemini API key is required in "Models & Voice" configuration.'
      );
    }

    const generationConfig: Record<string, unknown> = {temperature};
    if (params.maxTokens) {
      generationConfig.maxOutputTokens = params.maxTokens;
    }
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
          'x-goog-api-key': cfg.apiKey,
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      if (!upstream.ok) {
        const errText = await upstream.text().catch(() => '');
        throw new ConfigHttpError(
          upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
          'LLM_UPSTREAM_ERROR',
          `Gemini LLM (${cfg.modelName}) returned HTTP ${upstream.status}: ${errText.slice(0, 220)}`
        );
      }

      const json = (await upstream.json()) as {
        candidates?: Array<{content?: {parts?: Array<{text?: string; thought?: boolean}>}}>;
      };
      const parts = json.candidates?.[0]?.content?.parts || [];
      const answerParts = parts.filter((p) => !p.thought);
      const selectedParts =
        answerParts.length > 0 ? answerParts : params.allowReasoningFallback ? parts : [];
      const text = selectedParts
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (!text) {
        throw new ConfigHttpError(502, 'LLM_EMPTY_RESPONSE', 'Gemini LLM returned an empty response.');
      }

      return {
        text: params.expectJson ? extractJsonText(text) : text,
        targetUrl,
        modelName: cfg.modelName,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  // OpenAI-compatible Chat Completions
  const targetUrl = resolveSafeEndpointUrl(cfg.baseUrl, cfg.chatPath, 'Backend LLM', env);
  const openAiMessages: Array<{role: 'system' | 'user' | 'assistant'; content: string}> = [];
  if (params.systemInstruction) {
    openAiMessages.push({
      role: 'system',
      content: params.expectJson
        ? `${params.systemInstruction}\n\nIMPORTANT: Output ONLY a single strictly valid JSON object with no markdown fences and no extra commentary.`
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

  const buildPayload = (includeJsonFormat: boolean, reinforceJson = false): Record<string, unknown> => {
    const reqMessages =
      reinforceJson && params.expectJson
        ? [
            ...openAiMessages,
            {
              role: 'system' as const,
              content:
                'REMINDER: Output ONLY a single strictly valid raw JSON object with the exact required keys. No markdown fences, no extra prose.',
            },
          ]
        : openAiMessages;
    const p: Record<string, unknown> = {
      model: cfg.modelName,
      messages: reqMessages,
      temperature,
      stream: false,
    };
    if (params.maxTokens) p.max_tokens = params.maxTokens;
    if (includeJsonFormat) {
      p.response_format = {type: 'json_object'};
    }
    return p;
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let upstream = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildPayload(Boolean(params.expectJson))),
      signal: controller.signal,
    });

    if (!upstream.ok && params.expectJson && (upstream.status === 400 || upstream.status === 422)) {
      upstream = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildPayload(false, Boolean(params.expectJson))),
        signal: controller.signal,
      });
    }

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      throw new ConfigHttpError(
        upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        'LLM_UPSTREAM_ERROR',
        `LLM (${cfg.modelName}) returned HTTP ${upstream.status}: ${errText.slice(0, 220)}`
      );
    }

    const extractReply = (payload: {
      choices?: Array<{
        message?: {content?: unknown; reasoning_content?: unknown; reasoning?: unknown};
        text?: string;
      }>;
      output_text?: string;
    }): string => {
      const primary = (
        extractOpenAiContent(payload.choices?.[0]?.message?.content) ||
        payload.choices?.[0]?.text ||
        payload.output_text ||
        ''
      ).trim();
      if (primary) return primary;
      const rc = (
        extractOpenAiContent(payload.choices?.[0]?.message?.reasoning_content) ||
        extractOpenAiContent(payload.choices?.[0]?.message?.reasoning)
      ).trim();
      if (rc) {
        if (params.allowReasoningFallback) return rc;
        if (params.expectJson) {
          const maybeJson = extractJsonText(rc);
          try {
            JSON.parse(maybeJson);
            return maybeJson;
          } catch {
            // Ignore non-JSON reasoning text
          }
        }
      }
      return '';
    };

    const json = (await upstream.json()) as {
      choices?: Array<{
        message?: {content?: unknown; reasoning_content?: unknown; reasoning?: unknown};
        text?: string;
      }>;
      output_text?: string;
    };
    let text = extractReply(json);
    if (!text) {
      // DeepSeek / OpenAI-compatible json_object mode can return HTTP 200 with empty content; retry once without response_format
      const retryUpstream = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildPayload(false, Boolean(params.expectJson))),
        signal: controller.signal,
      });
      if (retryUpstream.ok) {
        const retryJson = (await retryUpstream.json().catch(() => ({}))) as {
          choices?: Array<{
            message?: {content?: unknown; reasoning_content?: unknown; reasoning?: unknown};
            text?: string;
          }>;
          output_text?: string;
        };
        text = extractReply(retryJson);
      }
    }
    if (!text) {
      throw new ConfigHttpError(502, 'LLM_EMPTY_RESPONSE', 'Configured LLM returned an empty response.');
    }

    return {
      text: params.expectJson ? extractJsonText(text) : text,
      targetUrl,
      modelName: cfg.modelName,
    };
  } finally {
    clearTimeout(timer);
  }
}

function getApiErrorPayload(err: unknown): {status: number; code?: string; error: string} {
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
  return {
    status: status >= 400 && status < 600 ? status : 500,
    error: rawMessage.slice(0, 320),
  };
}

function normalizeVideoMimeType(rawHeader: string | null): string {
  const base = (rawHeader || '').split(';')[0].trim().toLowerCase();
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

function trimMarkdownSmartly(raw: string, maxChars = 32000): string {
  const clean = raw.trim();
  if (clean.length <= maxChars) return clean;
  const headLen = Math.floor(maxChars * 0.65);
  const tailLen = maxChars - headLen - 40;
  return `${clean.slice(0, headLen)}\n\n[...middle section trimmed...]\n\n${clean.slice(-tailLen)}`;
}

async function readJsonBody<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new ConfigHttpError(400, 'INVALID_JSON_BODY', 'Request body must be valid JSON.');
  }
}

export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const {request, env} = context;
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '');

  if (request.method === 'OPTIONS') {
    return new Response(null, {status: 204});
  }

  try {
    // 1. Health check
    if (pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        runtime: 'cloudflare-pages-functions',
        timestamp: Date.now(),
      });
    }

    if (request.method !== 'POST') {
      return jsonResponse({error: `Unsupported method ${request.method} for ${pathname}`}, 405);
    }

    // 2. Test Backend LLM
    if (pathname === '/api/tutor/llm-test') {
      const startedAt = Date.now();
      const {llmConfig} = await readJsonBody<{llmConfig?: RequestLlmConfig}>(request);
      const result = await callConfiguredLlm(llmConfig, env, {
        systemInstruction: 'Reply briefly in English with at most 8 words confirming you are ready.',
        messages: [{role: 'user', text: 'Say hello and confirm our English session is ready.'}],
        temperatureOverride: 0.2,
        timeoutMs: 25000,
        allowReasoningFallback: true,
      });
      return jsonResponse({
        ok: true,
        reply: result.text.replace(/[*_`#]/g, '').trim(),
        modelName: result.modelName,
        targetUrl: result.targetUrl,
        latencyMs: Date.now() - startedAt,
      });
    }

    // 3. Live Tutor Chat
    if (pathname === '/api/tutor/chat') {
      const {
        tutorName = 'Claire',
        tutorPersona = 'warm, encouraging 32-year-old English pronunciation coach',
        message = '',
        history = [],
        focusNote = '',
        llmConfig,
      } = await readJsonBody<{
        tutorName?: string;
        tutorPersona?: string;
        message?: string;
        history?: ChatTurn[];
        focusNote?: string;
        llmConfig?: RequestLlmConfig;
      }>(request);

      const trimmedMessage = String(message).trim();
      if (!trimmedMessage) {
        return jsonResponse({error: 'Message is required.'}, 400);
      }

      const systemInstruction = [
        `You are ${tutorName}, a ${tutorPersona}.`,
        'Respond in natural, clear, conversational English suitable for live spoken pronunciation practice.',
        'Keep replies concise: 2 to 3 sentences (under 65 words total).',
        'Do NOT use markdown formatting, bullet points, asterisks, emojis, or stage directions — plain spoken English only.',
        'When the learner makes a small grammar or pronunciation mistake, gently model the correct phrase inside your reply and invite them to repeat or continue.',
        focusNote ? `Current practice focus: ${focusNote}` : '',
      ]
        .filter(Boolean)
        .join(' ');

      const messages = sanitizeConversationMessages(history, trimmedMessage, 8);
      const response = await callConfiguredLlm(llmConfig, env, {
        systemInstruction,
        messages,
      });

      const replyText = response.text.replace(/[*_`#]/g, '').trim();
      if (!replyText) {
        return jsonResponse({error: 'Configured LLM returned an empty reply.'}, 502);
      }
      return jsonResponse({reply: replyText});
    }

    // 4. Local TTS Proxy (works for public HTTPS tunnels; local 127.0.0.1 should use Direct mode in browser)
    if (pathname === '/api/tutor/local-tts') {
      const startedAt = Date.now();
      const {
        baseUrl = 'http://127.0.0.1:8880',
        speechPath = '/v1/audio/speech',
        model = 'kokoro',
        voice = 'af_heart',
        text = '',
        responseFormat = 'wav',
        speed = 1.0,
      } = await readJsonBody<{
        baseUrl?: string;
        speechPath?: string;
        model?: string;
        voice?: string;
        text?: string;
        responseFormat?: 'wav' | 'mp3';
        speed?: number;
      }>(request);

      const cleanText = String(text).trim().slice(0, 4000);
      if (!cleanText) {
        return jsonResponse({error: 'Text is required for local TTS.'}, 400);
      }

      const targetUrl = resolveSafeEndpointUrl(baseUrl, speechPath, 'Local TTS', env);
      const chunks = splitTextForLocalTts(cleanText, 280);
      const audioParts: Uint8Array[] = [];
      let resolvedMimeType = responseFormat === 'mp3' ? 'audio/mpeg' : 'audio/wav';

      for (const chunkText of chunks) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
          const upstream = await fetch(targetUrl, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              model: String(model || 'kokoro').trim() || 'kokoro',
              input: chunkText,
              voice: String(voice || 'af_heart').trim() || 'af_heart',
              response_format: responseFormat === 'mp3' ? 'mp3' : 'wav',
              speed: typeof speed === 'number' && Number.isFinite(speed) ? speed : 1.0,
            }),
            signal: controller.signal,
          });

          if (!upstream.ok) {
            const errText = await upstream.text().catch(() => '');
            return jsonResponse(
              {
                error: `Local TTS returned HTTP ${upstream.status}: ${errText.slice(0, 180) || upstream.statusText}`,
                targetUrl,
              },
              upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502
            );
          }

          const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
          if (contentType.includes('application/json')) {
            const jsonPayload = (await upstream.json()) as {
              audioBase64?: string;
              audio?: string;
              mimeType?: string;
              error?: string;
            };
            const audioData = jsonPayload.audioBase64 || jsonPayload.audio;
            if (!audioData) {
              return jsonResponse(
                {
                  error: jsonPayload.error || 'Local TTS JSON response did not include audio data.',
                  targetUrl,
                },
                502
              );
            }
            if (jsonPayload.mimeType) resolvedMimeType = jsonPayload.mimeType;
            audioParts.push(base64ToBytes(audioData));
          } else {
            const arrayBuf = await upstream.arrayBuffer();
            if (!arrayBuf || arrayBuf.byteLength < 64) {
              return jsonResponse({error: 'Local TTS returned empty audio bytes.', targetUrl}, 502);
            }
            if (responseFormat === 'mp3' || contentType.includes('mpeg')) {
              resolvedMimeType = 'audio/mpeg';
            } else {
              resolvedMimeType = 'audio/wav';
            }
            audioParts.push(new Uint8Array(arrayBuf));
          }
        } finally {
          clearTimeout(timer);
        }
      }

      const combinedBytes = concatLocalTtsAudioChunks(audioParts, resolvedMimeType);
      const base64Audio = bytesToBase64(combinedBytes);

      return jsonResponse({
        audioBase64: base64Audio,
        mimeType: resolvedMimeType,
        latencyMs: Date.now() - startedAt,
        targetUrl,
      });
    }

    // 5. Local TTS Voices List Proxy
    if (pathname === '/api/tutor/local-tts/voices') {
      const {baseUrl = 'http://127.0.0.1:8880', voicesPath = '/v1/audio/voices'} =
        await readJsonBody<{baseUrl?: string; voicesPath?: string}>(request);

      const targetUrl = resolveSafeEndpointUrl(baseUrl, voicesPath, 'Local TTS Voices', env);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const upstream = await fetch(targetUrl, {
          method: 'GET',
          signal: controller.signal,
        });
        if (!upstream.ok) {
          return jsonResponse({error: `HTTP ${upstream.status}`, targetUrl}, upstream.status);
        }
        const data = (await upstream.json()) as {voices?: string[]} | string[];
        const voices = Array.isArray(data)
          ? data
          : Array.isArray(data?.voices)
            ? data.voices
            : [];
        return jsonResponse({voices, targetUrl});
      } finally {
        clearTimeout(timer);
      }
    }

    // 6. Local STT Proxy (OpenAI-compatible /v1/audio/transcriptions; loopback 127.0.0.1 should use Direct mode in browser)
    if (pathname === '/api/local-stt/transcribe') {
      const startedAt = Date.now();
      const {
        baseUrl = 'http://127.0.0.1:8000',
        transcriptionPath = '/v1/audio/transcriptions',
        model = 'SenseVoiceSmall',
        language = 'auto',
        apiKey = '',
        audioBase64 = '',
        mimeType = 'audio/webm',
        fileName = 'speech.webm',
      } = await readJsonBody<{
        baseUrl?: string;
        transcriptionPath?: string;
        model?: string;
        language?: string;
        apiKey?: string;
        audioBase64?: string;
        mimeType?: string;
        fileName?: string;
      }>(request);

      const cleanBase64 = String(audioBase64 || '').trim();
      if (!cleanBase64) {
        return jsonResponse({error: 'Audio payload is required for Local STT.'}, 400);
      }

      const targetUrl = resolveSafeEndpointUrl(
        baseUrl,
        transcriptionPath || '/v1/audio/transcriptions',
        'Local STT',
        env
      );

      const audioBytes = base64ToBytes(cleanBase64);
      if (audioBytes.byteLength < 44) {
        return jsonResponse({error: 'Audio payload is too short.'}, 400);
      }

      const formData = new FormData();
      const blob = new Blob([audioBytes.buffer as ArrayBuffer], {type: mimeType || 'audio/webm'});
      formData.append('file', blob, fileName || 'speech.webm');
      formData.append('model', String(model || 'SenseVoiceSmall').trim() || 'SenseVoiceSmall');
      formData.append('response_format', 'json');
      const cleanLang = String(language || 'auto').trim().toLowerCase();
      if (cleanLang && cleanLang !== 'auto') {
        formData.append('language', cleanLang);
      }

      const headers: Record<string, string> = {};
      const cleanKey = String(apiKey || '').trim();
      if (cleanKey) {
        headers.Authorization = `Bearer ${cleanKey}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 45000);
      try {
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: formData,
          signal: controller.signal,
        });

        const rawRespText = await upstream.text();
        if (!upstream.ok) {
          return jsonResponse(
            {
              error: `Local STT returned HTTP ${upstream.status}: ${rawRespText.slice(0, 200) || upstream.statusText}`,
              targetUrl,
            },
            upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502
          );
        }

        let transcript = '';
        try {
          const parsed = JSON.parse(rawRespText) as {text?: string; transcript?: string};
          transcript = String(parsed.text ?? parsed.transcript ?? '');
        } catch {
          transcript = rawRespText;
        }

        const cleanedText = transcript
          .replace(/<\|[^|]+\|>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        return jsonResponse({
          text: cleanedText,
          rawText: transcript.trim(),
          latencyMs: Date.now() - startedAt,
          targetUrl,
        });
      } finally {
        clearTimeout(timer);
      }
    }

    // 7. Video Frame Extraction Analyzer (inline up to 18 MB on Cloudflare edge)
    if (pathname === '/api/factory/analyze-video') {
      let headerLlmConfig: RequestLlmConfig | undefined;
      const rawLlmHeader = request.headers.get('x-llm-config');
      if (rawLlmHeader && rawLlmHeader.trim()) {
        try {
          headerLlmConfig = JSON.parse(base64ToUtf8(rawLlmHeader.trim())) as RequestLlmConfig;
        } catch {
          // Handled by validateAndNormalizeLlmConfig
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
      if (!cfg.apiKey) {
        throw new ConfigHttpError(
          400,
          'API_KEY_REQUIRED',
          '请在「模型与语音配置」抽屉中填写用于视频分析的模型 API Key。'
        );
      }

      const videoBytes = new Uint8Array(await request.arrayBuffer());
      if (videoBytes.byteLength === 0) {
        return jsonResponse(
          {error: 'No video file received. Please upload an MP4, WebM, or MOV clip.'},
          400
        );
      }
      if (videoBytes.byteLength > MAX_INLINE_VIDEO_BYTES) {
        return jsonResponse(
          {
            error:
              'On Cloudflare Pages, video analysis supports clips up to 18 MB. Please compress or trim your clip under 18 MB.',
          },
          413
        );
      }

      const mimeType = normalizeVideoMimeType(request.headers.get('content-type'));
      const rawDuration = Number(request.headers.get('x-video-duration-ms'));
      const durationMs =
        Number.isFinite(rawDuration) && rawDuration >= 500 && rawDuration <= 60000
          ? Math.round(rawDuration)
          : 8000;

      let expectedScript = '';
      const rawScriptHeader = request.headers.get('x-expected-script');
      if (rawScriptHeader && rawScriptHeader.trim()) {
        try {
          expectedScript = decodeURIComponent(rawScriptHeader).slice(0, 400).trim();
        } catch {
          expectedScript = rawScriptHeader.slice(0, 400).trim();
        }
      }

      const maxMs = Math.max(0, durationMs - 30);
      const analysisPrompt = [
        `You are a phonetic lip-sync audio-visual analyst extracting 19 exact frame timestamps from a short studio portrait video (total duration: ${durationMs} ms).`,
        expectedScript
          ? `Expected spoken calibration script: "${expectedScript}"`
          : 'Listen to the spoken audio track and inspect the mouth and eye frames closely.',
        '',
        'TASK:',
        '1. Listen to the audio soundtrack and transcribe what the speaker actually says.',
        `2. Using BOTH the spoken sound timing (audible phonemes) AND visual mouth/eye inspection, choose the single best millisecond timestamp (integer between 0 and ${maxMs}) for EACH of the following 19 required slotId values:`,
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
        `- Every timestampMs must be an integer within [0, ${maxMs}].`,
        '- Match each viseme to the exact audible phoneme moment in the soundtrack, verified visually so the frame is sharp.',
      ].join('\n');

      const responseSchema = {
        type: 'OBJECT',
        properties: {
          transcript: {type: 'STRING'},
          selections: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                slotId: {type: 'STRING', enum: [...ALL_VIDEO_SLOTS]},
                timestampMs: {type: 'INTEGER'},
                matchedWord: {type: 'STRING'},
                matchedPhoneme: {type: 'STRING'},
                confidence: {type: 'STRING', enum: ['high', 'medium', 'low']},
                reason: {type: 'STRING'},
              },
              required: [
                'slotId',
                'timestampMs',
                'matchedWord',
                'matchedPhoneme',
                'confidence',
                'reason',
              ],
            },
          },
        },
        required: ['transcript', 'selections'],
      };

      const targetUrl = resolveGeminiGenerateContentUrl(cfg.baseUrl, cfg.modelName, env);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      let rawText = '';
      try {
        const upstream = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {inlineData: {mimeType, data: bytesToBase64(videoBytes)}},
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

      if (!rawText) {
        return jsonResponse({error: 'Video analysis model returned an empty response.'}, 502);
      }

      const parsed = parseLlmJsonOrThrow<{
        transcript?: string;
        selections?: RawSlotSelection[];
      }>(rawText, 'Video analyzer');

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
            reason: String(hit.reason || 'Matched from video audio and visual articulation.').slice(
              0,
              160
            ),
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
          reason:
            'Slot not cleanly isolated in audio — use the +/- frame nudge controls to refine.',
        };
      });

      return jsonResponse({
        transcript: String(parsed.transcript || '').trim(),
        durationMs,
        selections: normalizedSelections,
      });
    }

    // 8. Lesson Prep (Markdown -> 3-stage Lesson Plan)
    if (pathname === '/api/practice/prepare') {
      const {
        markdown = '',
        fileName = 'study-notes.md',
        llmConfig,
      } = await readJsonBody<{
        markdown?: string;
        fileName?: string;
        llmConfig?: RequestLlmConfig;
      }>(request);

      const trimmedMd = String(markdown).trim();
      if (trimmedMd.length < 30) {
        return jsonResponse(
          {
            error:
              'Markdown file is too short. Please upload a .md file containing video subtitles or vocabulary notes.',
          },
          400
        );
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

      const response = await callConfiguredLlm(llmConfig, env, {
        systemInstruction: 'Output strictly valid JSON matching the requested schema.',
        messages: [{role: 'user', text: prepPrompt}],
        expectJson: true,
        geminiResponseSchema: {
          type: 'OBJECT',
          properties: {
            topic: {type: 'STRING'},
            target_words: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  word: {type: 'STRING'},
                  chunk: {type: 'STRING'},
                  definition: {type: 'STRING'},
                },
                required: ['word', 'chunk', 'definition'],
              },
            },
            micro_script: {type: 'STRING'},
            questions: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  type: {type: 'STRING', enum: ['yes_no', 'open']},
                  prompt: {type: 'STRING'},
                  targetWords: {type: 'ARRAY', items: {type: 'STRING'}},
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
        return jsonResponse(
          {error: 'Could not extract target vocabulary from the uploaded Markdown file.'},
          502
        );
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
        return jsonResponse({error: 'Could not generate a blind-listening micro-script.'}, 502);
      }

      return jsonResponse({
        lessonPlan: {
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
        },
      });
    }

    // 9. Stage 3 Practice Reply
    if (pathname === '/api/practice/reply') {
      const {
        tutorName = 'Claire',
        tutorPersona = 'warm, encouraging 32-year-old English pronunciation coach',
        lessonPlan,
        currentQuestionIndex = 0,
        userMessage = '',
        history = [],
        llmConfig,
      } = await readJsonBody<{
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
      }>(request);

      const trimmedUserMsg = String(userMessage).trim();
      if (!trimmedUserMsg) {
        return jsonResponse({error: 'Spoken or typed answer is required.'}, 400);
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
        .map(
          (tw) =>
            `- ${tw.id}: "${tw.word}" (chunk: "${tw.chunk}") [${tw.used ? 'already used' : 'not yet used'}]`
        )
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
      const response = await callConfiguredLlm(llmConfig, env, {
        systemInstruction,
        messages,
        expectJson: true,
        geminiResponseSchema: {
          type: 'OBJECT',
          properties: {
            reply: {type: 'STRING'},
            recast: {type: 'STRING'},
            usedWordIds: {type: 'ARRAY', items: {type: 'STRING'}},
            advanceQuestion: {type: 'BOOLEAN'},
          },
          required: ['reply', 'recast', 'usedWordIds', 'advanceQuestion'],
        },
      });

      let parsed: {
        reply?: string;
        recast?: string;
        usedWordIds?: string[];
        advanceQuestion?: boolean;
      };
      try {
        parsed = parseLlmJsonOrThrow<{
          reply?: string;
          recast?: string;
          usedWordIds?: string[];
          advanceQuestion?: boolean;
        }>(response.text, 'Practice reply LLM');
      } catch {
        // Fallback when an OpenAI-compatible model (e.g. DeepSeek without json_object mode)
        // replies in plain spoken English or partially malformed JSON instead of strict JSON.
        const raw = String(response.text || '').trim();
        const replyFieldMatch = raw.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        const recastFieldMatch = raw.match(/"recast"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        const advanceFieldMatch = raw.match(/"advanceQuestion"\s*:\s*(true|false)/i);
        const unescapeStr = (v: string) =>
          v.replace(/\\"/g, '"').replace(/\\n/g, ' ').replace(/\\\\/g, '\\').trim();
        const fallbackReply = replyFieldMatch
          ? unescapeStr(replyFieldMatch[1])
          : raw.replace(/^```(?:json)?|```$/gi, '').trim();
        const fallbackRecast = recastFieldMatch ? unescapeStr(recastFieldMatch[1]) : '';
        const shouldAdvance = advanceFieldMatch
          ? advanceFieldMatch[1].toLowerCase() === 'true'
          : activeQuestion?.type === 'yes_no' || trimmedUserMsg.split(/\s+/).filter(Boolean).length >= 3;
        parsed = {
          reply: fallbackReply,
          recast: fallbackRecast,
          usedWordIds: [],
          advanceQuestion: shouldAdvance,
        };
      }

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
        return jsonResponse({error: 'Empty practice reply returned from LLM.'}, 502);
      }

      return jsonResponse({
        reply: cleanReply,
        recast: String(parsed.recast || '')
          .replace(/[*_`#]/g, '')
          .trim()
          .slice(0, 260),
        usedWordIds: Array.from(detectedIds),
        advanceQuestion: Boolean(parsed.advanceQuestion),
      });
    }

    return jsonResponse({error: `Unknown API endpoint: ${pathname}`}, 404);
  } catch (err) {
    const payload = getApiErrorPayload(err);
    return jsonResponse(payload, payload.status);
  }
}