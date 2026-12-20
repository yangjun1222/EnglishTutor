import JSZip from 'jszip';
import {
  BundleAssetSource,
  FRAME_SLOT_IDS,
  FrameSlotId,
  LivingVideoMeta,
  SiteTutorCatalog,
  SiteTutorCatalogItem,
  TUTOR_IDS,
  TutorBundle,
  TutorId,
  TutorProfileMeta,
} from '../types/tutor';
import {
  createEmptyTutorBundle,
  getTutorDisplayMeta,
  isValidTutorId,
} from '../data/tutorPresets';

export const DB_NAME = 'digital-human-english-tutor-db';
const DB_VERSION = 2;
export const STORE_NAME = 'tutor_bundles';
export const VIDEO_STORE_NAME = 'tutor_videos';
export const SITE_TUTOR_BASE_URL = '/tutors';
export const SITE_CATALOG_URL = '/tutors/catalog.json';

export interface StoredLivingVideoRecord {
  id: TutorId;
  blob: Blob;
  fileName: string;
  mimeType: string;
  updatedAt: number;
}

export interface StoredAssetRecord {
  slotId: 'BASE' | FrameSlotId;
  fileName: string;
  imageDataUrl: string;
  sizeBytes: number;
  uploadedAt: number | null;
}

export interface BrowserStorageHealth {
  supported: boolean;
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  origin: string;
}

interface SiteTutorManifest extends Partial<TutorBundle> {
  baseFile?: string;
  hasBasePlate?: boolean;
  uploadedSlots?: string[];
  frameFiles?: Record<string, string>;
  livingVideoFile?: string;
}

export function hasBundleAssets(bundle: Partial<TutorBundle> | null | undefined): boolean {
  if (!bundle) return false;
  return (
    Boolean(bundle.basePlateDataUrl) ||
    Boolean(bundle.livingVideo) ||
    FRAME_SLOT_IDS.some((id) => Boolean(bundle.frames?.[id]?.imageDataUrl))
  );
}

function sanitizeRelativeAssetPath(rawPath: string | undefined): string | null {
  if (!rawPath) return null;
  const cleaned = rawPath.trim().replace(/^\/+/, '').replace(/\\/g, '/');
  if (!cleaned || cleaned.includes('..') || /^[a-z]+:/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

async function probeStaticAssetExists(
  url: string,
  expectedPrefix: 'image/' | 'video/'
): Promise<boolean> {
  try {
    const resp = await fetch(url, {method: 'HEAD', cache: 'no-cache'});
    if (!resp.ok) return false;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    if (!ct) return true;
    if (expectedPrefix === 'video/') {
      return ct.startsWith('video/') || ct.includes('octet-stream');
    }
    return ct.startsWith(expectedPrefix) || ct.includes('octet-stream');
  } catch {
    return false;
  }
}

/**
 * Loads default website tutor resources from `/public/tutors/<tutorId>/` (served at `/tutors/<tutorId>/`).
 * Returns null if no manifest.json exists in the static resource folder yet.
 */
export async function loadSiteDefaultBundle(tutorId: TutorId): Promise<TutorBundle | null> {
  if (typeof window === 'undefined') return null;

  const baseDir = `${SITE_TUTOR_BASE_URL}/${tutorId}`;
  try {
    const resp = await fetch(`${baseDir}/manifest.json`, {cache: 'no-cache'});
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    // Guard against SPA HTML fallback returning index.html with 200 OK
    if (!ct.includes('json')) return null;

    const manifest = (await resp.json()) as SiteTutorManifest;
    if (!manifest || typeof manifest !== 'object') return null;

    const bundle = createEmptyTutorBundle(tutorId);
    if (manifest.mouthRoi) {
      bundle.mouthRoi = {...bundle.mouthRoi, ...manifest.mouthRoi};
    }
    if (manifest.lipLandmarks) {
      bundle.lipLandmarks = {...bundle.lipLandmarks, ...manifest.lipLandmarks};
    }
    if (typeof manifest.baseLocked === 'boolean') {
      bundle.baseLocked = manifest.baseLocked;
    }
    if (manifest.customBasePrompt) {
      bundle.customBasePrompt = manifest.customBasePrompt;
    }
    if (typeof manifest.updatedAt === 'number' && Number.isFinite(manifest.updatedAt)) {
      bundle.updatedAt = manifest.updatedAt;
    }
    if (manifest.profile && typeof manifest.profile === 'object') {
      bundle.profile = {...manifest.profile};
    }

    // Resolve Base Portrait image
    const explicitBase = sanitizeRelativeAssetPath(manifest.baseFile);
    if (explicitBase) {
      const candidateUrl = `${baseDir}/${explicitBase}`;
      if (await probeStaticAssetExists(candidateUrl, 'image/')) {
        bundle.basePlateDataUrl = candidateUrl;
        bundle.basePlateFileName = manifest.basePlateFileName || explicitBase;
        bundle.baseLocked = manifest.baseLocked ?? true;
      }
    } else if (manifest.hasBasePlate !== false) {
      for (const candidate of ['base.webp', 'base.png', 'base.jpg']) {
        const candidateUrl = `${baseDir}/${candidate}`;
        if (await probeStaticAssetExists(candidateUrl, 'image/')) {
          bundle.basePlateDataUrl = candidateUrl;
          bundle.basePlateFileName = manifest.basePlateFileName || candidate;
          bundle.baseLocked = manifest.baseLocked ?? true;
          break;
        }
      }
    }

    // Resolve Viseme Frames (prefer explicit manifest.frameFiles, fallback to uploadedSlots)
    if (manifest.frameFiles && typeof manifest.frameFiles === 'object') {
      for (const slotId of FRAME_SLOT_IDS) {
        const rel = sanitizeRelativeAssetPath(manifest.frameFiles[slotId]);
        if (!rel) continue;
        bundle.frames[slotId] = {
          id: slotId,
          imageDataUrl: `${baseDir}/${rel}`,
          uploadedAt: bundle.updatedAt,
          fileName: rel.split('/').pop() || `${slotId}.png`,
        };
      }
    } else if (Array.isArray(manifest.uploadedSlots)) {
      const extChecks: Record<string, boolean> = {};
      await Promise.all(
        manifest.uploadedSlots.map(async (rawSlot) => {
          const slotId = rawSlot as FrameSlotId;
          if (!FRAME_SLOT_IDS.includes(slotId)) return;
          for (const ext of ['webp', 'png', 'jpg']) {
            const rel = `visemes/${slotId}.${ext}`;
            const url = `${baseDir}/${rel}`;
            if (!extChecks[url] && (await probeStaticAssetExists(url, 'image/'))) {
              extChecks[url] = true;
              bundle.frames[slotId] = {
                id: slotId,
                imageDataUrl: url,
                uploadedAt: bundle.updatedAt,
                fileName: `${slotId}.${ext}`,
              };
              break;
            }
          }
        })
      );
    }

    // Resolve Living Video Base (MP4 / WebM) + tracked motion metadata
    if (manifest.livingVideo && Array.isArray(manifest.livingVideo.tracks)) {
      const relVideo = sanitizeRelativeAssetPath(manifest.livingVideoFile) || 'living.mp4';
      const candidateVideoUrl = `${baseDir}/${relVideo}`;
      const videoExists = await probeStaticAssetExists(candidateVideoUrl, 'video/');
      if (videoExists) {
        bundle.livingVideo = {
          ...manifest.livingVideo,
          sourceUrl: candidateVideoUrl,
        };
      }
    }

    if (!hasBundleAssets(bundle)) return null;

    bundle.assetSource = 'site-default';
    bundle.userModified = false;
    return bundle;
  } catch {
    return null;
  }
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (cachedDbPromise) {
    return cachedDbPromise;
  }
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {keyPath: 'id'});
      }
      if (!db.objectStoreNames.contains(VIDEO_STORE_NAME)) {
        db.createObjectStore(VIDEO_STORE_NAME, {keyPath: 'id'});
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (cachedDbPromise === promise) cachedDbPromise = null;
      };
      db.onclose = () => {
        if (cachedDbPromise === promise) cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      if (cachedDbPromise === promise) cachedDbPromise = null;
      reject(req.error ?? new Error('Failed to open IndexedDB'));
    };
  });
  cachedDbPromise = promise;
  return promise;
}

export async function saveLivingVideoBlob(
  tutorId: TutorId,
  blob: Blob,
  fileName: string
): Promise<void> {
  const db = await openDatabase();
  const record: StoredLivingVideoRecord = {
    id: tutorId,
    blob,
    fileName,
    mimeType: blob.type || 'video/mp4',
    updatedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(VIDEO_STORE_NAME, 'readwrite');
    tx.objectStore(VIDEO_STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save living video blob'));
  });
}

export async function loadLivingVideoBlob(
  tutorId: TutorId,
  livingMeta?: LivingVideoMeta | null
): Promise<StoredLivingVideoRecord | null> {
  try {
    const db = await openDatabase();
    if (db.objectStoreNames.contains(VIDEO_STORE_NAME)) {
      const stored = await new Promise<StoredLivingVideoRecord | null>((resolve, reject) => {
        const tx = db.transaction(VIDEO_STORE_NAME, 'readonly');
        const req = tx.objectStore(VIDEO_STORE_NAME).get(tutorId);
        req.onsuccess = () => {
          const result = req.result as StoredLivingVideoRecord | undefined;
          resolve(result && result.blob ? result : null);
        };
        req.onerror = () => reject(req.error ?? new Error('Failed to read living video blob'));
      });
      if (stored) return stored;
    }
  } catch {
    // Fall through to site-default static video URL if configured
  }

  const sourceUrl = livingMeta?.sourceUrl;
  if (sourceUrl && sourceUrl.startsWith(`${SITE_TUTOR_BASE_URL}/`)) {
    try {
      const resp = await fetch(sourceUrl);
      if (!resp.ok) return null;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) return null;
      const blob = await resp.blob();
      if (!blob || blob.size < 1024) return null;
      return {
        id: tutorId,
        blob,
        fileName: livingMeta?.fileName || sourceUrl.split('/').pop() || 'living.mp4',
        mimeType: blob.type || livingMeta?.mimeType || 'video/mp4',
        updatedAt: livingMeta?.updatedAt || Date.now(),
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function deleteLivingVideoBlob(tutorId: TutorId): Promise<void> {
  try {
    const db = await openDatabase();
    if (!db.objectStoreNames.contains(VIDEO_STORE_NAME)) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(VIDEO_STORE_NAME, 'readwrite');
      tx.objectStore(VIDEO_STORE_NAME).delete(tutorId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete living video blob'));
    });
  } catch {
    // Ignore storage delete errors
  }
}

/**
 * Loads tutor assets with priority:
 * 1. User-modified bundle saved in browser IndexedDB (`source: 'browser-db'`)
 * 2. Website default bundle in `/public/tutors/<tutorId>/` (`source: 'site-default'`)
 * 3. Empty bundle for built-in Demo Rig (`source: 'empty'`)
 */
export async function loadTutorBundleWithSource(
  tutorId: TutorId
): Promise<{bundle: TutorBundle; source: BundleAssetSource}> {
  try {
    const db = await openDatabase();
    const stored = await new Promise<TutorBundle | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(tutorId);
      req.onsuccess = () => resolve(req.result as TutorBundle | undefined);
      req.onerror = () => reject(req.error ?? new Error('Failed to read bundle'));
    });

    if (
      stored &&
      stored.id === tutorId &&
      (stored.userModified === true || hasBundleAssets(stored))
    ) {
      const merged = mergeWithDefaults(tutorId, stored);
      merged.assetSource = 'browser-db';
      merged.userModified = true;
      return {bundle: merged, source: 'browser-db'};
    }
  } catch {
    // Fall through to site defaults
  }

  const siteDefault = await loadSiteDefaultBundle(tutorId);
  if (siteDefault) {
    return {bundle: siteDefault, source: 'site-default'};
  }

  const empty = createEmptyTutorBundle(tutorId);
  empty.assetSource = 'empty';
  empty.userModified = false;
  return {bundle: empty, source: 'empty'};
}

export async function loadTutorBundle(tutorId: TutorId): Promise<TutorBundle> {
  const {bundle} = await loadTutorBundleWithSource(tutorId);
  return bundle;
}

export async function saveTutorBundle(bundle: TutorBundle): Promise<void> {
  const db = await openDatabase();
  const payload: TutorBundle = {
    ...bundle,
    assetSource: 'browser-db',
    userModified: true,
    updatedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(payload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save bundle'));
  });
}

export async function clearTutorBundle(
  tutorId: TutorId
): Promise<{bundle: TutorBundle; source: BundleAssetSource}> {
  const db = await openDatabase();
  const stores = db.objectStoreNames.contains(VIDEO_STORE_NAME)
    ? [STORE_NAME, VIDEO_STORE_NAME]
    : [STORE_NAME];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_NAME).delete(tutorId);
    if (stores.includes(VIDEO_STORE_NAME)) {
      tx.objectStore(VIDEO_STORE_NAME).delete(tutorId);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to clear bundle'));
  });

  const siteDefault = await loadSiteDefaultBundle(tutorId);
  if (siteDefault) {
    return {bundle: siteDefault, source: 'site-default'};
  }

  const empty = createEmptyTutorBundle(tutorId);
  empty.assetSource = 'empty';
  empty.userModified = false;
  return {bundle: empty, source: 'empty'};
}

function mergeWithDefaults(tutorId: TutorId, partial: Partial<TutorBundle>): TutorBundle {
  const base = createEmptyTutorBundle(tutorId);
  const frames = {...base.frames};
  if (partial.frames) {
    for (const slotId of FRAME_SLOT_IDS) {
      if (partial.frames[slotId]) {
        frames[slotId] = {
          ...frames[slotId],
          ...partial.frames[slotId],
          id: slotId,
        };
      }
    }
  }
  return {
    ...base,
    ...partial,
    id: tutorId,
    mouthRoi: {...base.mouthRoi, ...(partial.mouthRoi ?? {})},
    lipLandmarks: {
      ...base.lipLandmarks,
      ...(partial.lipLandmarks ?? {}),
    },
    frames,
  };
}

/**
 * Center-crops any uploaded image (PNG/JPEG/WebP) to a crisp square data URL,
 * preserving up to 1024x1024 resolution for sharp 0.5x Pronunciation Close-Ups
 * while remaining 100% compatible with canonical 512x512 ROI/landmark coordinates.
 */
export async function normalizeImageTo512(file: File | Blob): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode uploaded image file.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;
    const side = Math.min(srcW, srcH);
    const sx = (srcW - side) / 2;
    const sy = (srcH - side) / 2;

    // Preserve native sharpness up to 1024x1024 without needlessly upscaling smaller sources
    const targetSize = side >= 1024 ? 1024 : Math.max(512, side);

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

    // Use high-quality WebP (94%) for compact 1024x1024 IndexedDB storage; fallback to PNG
    const webp = canvas.toDataURL('image/webp', 0.94);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Matches uploaded filenames across all 18 Step-2 frames + optional base.png:
 * - 12 Core frames: V00.png–V10.png, BLINK.png
 * - 6 Natural Key frames (to tone down): V02_natural.png, V03_natural.png,
 *   V04_natural.png, V05_natural.png, V06_natural.png, V10_natural.png
 *   (also accepts _nat, _calm, _subtle, _soft, or hyphenated/prefix variants)
 * - Base portrait: base.png
 */
export function matchFilenameToSlot(filename: string): 'BASE' | FrameSlotId | null {
  const stem = filename.toLowerCase().replace(/\.[^.]+$/, '');
  const isNaturalVariant = /(?:^|[^a-z])(natural|nat|calm|subtle|soft)(?:$|[^a-z])/i.test(stem);

  const mapToNaturalIfApplicable = (code: FrameSlotId): FrameSlotId => {
    if (!isNaturalVariant) return code;
    if (
      code === 'V02' ||
      code === 'V03' ||
      code === 'V04' ||
      code === 'V05' ||
      code === 'V06' ||
      code === 'V10'
    ) {
      return `${code}_natural` as FrameSlotId;
    }
    return code;
  };

  // Explicit V00..V10 pattern (with or without leading zero or single-letter gender/pack suffix like V00M, V02M_natural)
  const visemeMatch = stem.match(/(?:^|[^a-z0-9])v(10|0?[0-9])(?:[a-z](?=$|[^a-z0-9])|$|[^a-z0-9])/i);
  if (visemeMatch) {
    const num = Number(visemeMatch[1]);
    if (num >= 0 && num <= 10) {
      const code = `V${num < 10 ? '0' : ''}${num}` as FrameSlotId;
      return mapToNaturalIfApplicable(code);
    }
  }

  if (/blink|closed[_-]?eyes|eyes[_-]?closed/.test(stem)) return 'BLINK';
  if (/base|portrait|canonical|neutral[_-]?plate/.test(stem)) return 'BASE';
  if (/rest|silence/.test(stem)) return 'V00';
  if (/bilabial/.test(stem)) return 'V01';
  if (/open[_-]?jaw/.test(stem)) return mapToNaturalIfApplicable('V02');
  if (/spread|smile/.test(stem)) return mapToNaturalIfApplicable('V03');
  if (/rounded/.test(stem)) return mapToNaturalIfApplicable('V04');
  if (/labiodental/.test(stem)) return mapToNaturalIfApplicable('V05');
  if (/post[_-]?alveolar/.test(stem)) return mapToNaturalIfApplicable('V10');
  if (/alveolar/.test(stem)) return 'V09';
  if (/dental/.test(stem)) return mapToNaturalIfApplicable('V06');
  if (/half[_-]?open|schwa/.test(stem)) return 'V07';
  if (/velar/.test(stem)) return 'V08';

  return null;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportBundleAsJson(bundle: TutorBundle): void {
  const json = JSON.stringify(bundle, null, 2);
  const blob = new Blob([json], {type: 'application/json'});
  triggerDownload(blob, `${bundle.id}-viseme-bundle.json`);
}

function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function detectImageExtension(src: string, mimeHint?: string): 'webp' | 'jpg' | 'png' {
  const lower = `${src.slice(0, 80)} ${mimeHint || ''}`.toLowerCase();
  if (lower.includes('image/webp') || /\.webp(\?|$)/i.test(src)) return 'webp';
  if (lower.includes('image/jpeg') || lower.includes('image/jpg') || /\.jpe?g(\?|$)/i.test(src)) {
    return 'jpg';
  }
  return 'png';
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function resolveAssetBase64AndExt(
  src: string
): Promise<{base64: string; ext: 'webp' | 'jpg' | 'png'} | null> {
  if (!src) return null;
  if (src.startsWith('data:')) {
    return {
      base64: dataUrlToBase64(src),
      ext: detectImageExtension(src),
    };
  }
  try {
    const resp = await fetch(src);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      base64: bytesToBase64(bytes),
      ext: detectImageExtension(src, blob.type),
    };
  } catch {
    return null;
  }
}

export async function exportBundleAsZip(bundle: TutorBundle): Promise<void> {
  const zip = new JSZip();

  let baseFile: string | undefined;
  if (bundle.basePlateDataUrl) {
    const resolvedBase = await resolveAssetBase64AndExt(bundle.basePlateDataUrl);
    if (resolvedBase) {
      baseFile = `base.${resolvedBase.ext}`;
      zip.file(baseFile, resolvedBase.base64, {base64: true});
    }
  }

  const frameFiles: Record<string, string> = {};
  const visemesFolder = zip.folder('visemes');
  if (visemesFolder) {
    for (const slotId of FRAME_SLOT_IDS) {
      const frame = bundle.frames[slotId];
      if (frame?.imageDataUrl) {
        const resolved = await resolveAssetBase64AndExt(frame.imageDataUrl);
        if (resolved) {
          const fileName = `${slotId}.${resolved.ext}`;
          visemesFolder.file(fileName, resolved.base64, {base64: true});
          frameFiles[slotId] = `visemes/${fileName}`;
        }
      }
    }
  }

  let livingVideoFile: string | undefined;
  let exportedLivingMeta: LivingVideoMeta | undefined;
  if (bundle.livingVideo) {
    const {sourceUrl: _omitSourceUrl, ...cleanMeta} = bundle.livingVideo;
    const videoRecord = await loadLivingVideoBlob(bundle.id, bundle.livingVideo);
    if (videoRecord?.blob) {
      const extMatch = videoRecord.fileName.match(/\.(mp4|webm|mov|m4v)$/i);
      const ext = extMatch
        ? extMatch[1].toLowerCase()
        : videoRecord.mimeType.includes('webm')
          ? 'webm'
          : 'mp4';
      livingVideoFile = `living.${ext}`;
      zip.file(livingVideoFile, videoRecord.blob);
      exportedLivingMeta = cleanMeta;
    }
  }

  const manifest: SiteTutorManifest = {
    id: bundle.id,
    version: bundle.version,
    updatedAt: bundle.updatedAt,
    baseLocked: bundle.baseLocked,
    basePlateFileName: bundle.basePlateFileName,
    baseFile,
    customBasePrompt: bundle.customBasePrompt,
    mouthRoi: bundle.mouthRoi,
    lipLandmarks: bundle.lipLandmarks,
    hasBasePlate: Boolean(baseFile),
    uploadedSlots: FRAME_SLOT_IDS.filter((id) => Boolean(frameFiles[id])),
    frameFiles,
    livingVideo: exportedLivingMeta,
    livingVideoFile,
    profile: bundle.profile,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const zipBlob = await zip.generateAsync({type: 'blob'});
  triggerDownload(zipBlob, `${bundle.id}-viseme-bundle.zip`);
}

export async function importBundleFromFile(
  file: File,
  targetTutorId: TutorId
): Promise<TutorBundle> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as Partial<TutorBundle>;
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid JSON bundle format.');
    }
    return mergeWithDefaults(targetTutorId, {
      ...parsed,
      id: targetTutorId,
      assetSource: 'browser-db',
      userModified: true,
      updatedAt: Date.now(),
    });
  }

  if (lower.endsWith('.zip')) {
    const zip = await JSZip.loadAsync(file);
    const bundle = createEmptyTutorBundle(targetTutorId);
    let manifestLivingFile: string | undefined;

    const entries = Object.values(zip.files).filter((entry) => {
      if (entry.dir) return false;
      const baseName = entry.name.split('/').pop() || '';
      if (entry.name.startsWith('__MACOSX/') || baseName.startsWith('._')) return false;
      return true;
    });

    const manifestFile =
      zip.file('manifest.json') ||
      entries.find((e) => e.name.toLowerCase().endsWith('/manifest.json')) ||
      null;
    let manifestBaseFile: string | undefined;
    if (manifestFile) {
      const manifest = JSON.parse(await manifestFile.async('string')) as SiteTutorManifest;
      if (manifest.mouthRoi) bundle.mouthRoi = {...bundle.mouthRoi, ...manifest.mouthRoi};
      if (manifest.lipLandmarks) {
        bundle.lipLandmarks = {...bundle.lipLandmarks, ...manifest.lipLandmarks};
      }
      if (typeof manifest.baseLocked === 'boolean') bundle.baseLocked = manifest.baseLocked;
      if (manifest.customBasePrompt) bundle.customBasePrompt = manifest.customBasePrompt;
      if (manifest.profile && typeof manifest.profile === 'object') {
        bundle.profile = {...manifest.profile};
      }
      if (manifest.livingVideo && Array.isArray(manifest.livingVideo.tracks)) {
        const {sourceUrl: _omit, ...cleanLiving} = manifest.livingVideo;
        bundle.livingVideo = cleanLiving;
      }
      manifestBaseFile = sanitizeRelativeAssetPath(manifest.baseFile) ?? undefined;
      manifestLivingFile = sanitizeRelativeAssetPath(manifest.livingVideoFile) ?? undefined;
    }

    const baseFile =
      (manifestBaseFile
        ? zip.file(manifestBaseFile) ||
          entries.find((e) => e.name.toLowerCase().endsWith(`/${manifestBaseFile!.toLowerCase()}`))
        : null) ||
      entries.find((e) => /(?:^|\/)base\.(png|jpe?g|webp)$/i.test(e.name)) ||
      null;
    if (baseFile) {
      const blob = await baseFile.async('blob');
      bundle.basePlateDataUrl = await normalizeImageTo512(blob);
      bundle.basePlateFileName = baseFile.name.split('/').pop() || baseFile.name;
      bundle.baseLocked = true;
    }

    for (const entry of entries) {
      const justName = entry.name.split('/').pop() || entry.name;
      if (!/\.(png|jpe?g|webp)$/i.test(justName)) continue;
      const slot = matchFilenameToSlot(justName);
      if (slot === 'BASE') {
        if (!bundle.basePlateDataUrl) {
          const blob = await entry.async('blob');
          bundle.basePlateDataUrl = await normalizeImageTo512(blob);
          bundle.basePlateFileName = justName;
          bundle.baseLocked = true;
        }
      } else if (slot) {
        const blob = await entry.async('blob');
        bundle.frames[slot] = {
          id: slot,
          imageDataUrl: await normalizeImageTo512(blob),
          uploadedAt: Date.now(),
          fileName: justName,
        };
      }
    }

    // Restore optional Living Video MP4/WebM from ZIP into IndexedDB
    const videoEntry =
      (manifestLivingFile ? zip.file(manifestLivingFile) : null) ||
      zip.file(/^living\.(mp4|webm|mov|m4v)$/i)[0] ||
      entries.find((e) => /\.(mp4|webm|mov|m4v)$/i.test(e.name));
    if (videoEntry && bundle.livingVideo) {
      const videoBlob = await videoEntry.async('blob');
      const videoName = videoEntry.name.split('/').pop() || 'living.mp4';
      await saveLivingVideoBlob(targetTutorId, videoBlob, videoName);
    }

    bundle.assetSource = 'browser-db';
    bundle.userModified = true;
    bundle.updatedAt = Date.now();
    return bundle;
  }

  throw new Error('Unsupported file type. Please import a .zip or .json tutor bundle.');
}

export function estimateDataUrlBytes(dataUrl: string | null | undefined): number {
  if (!dataUrl || !dataUrl.startsWith('data:')) return 0;
  const commaIdx = dataUrl.indexOf(',');
  const base64Length = commaIdx >= 0 ? dataUrl.length - (commaIdx + 1) : dataUrl.length;
  return Math.max(0, Math.round((base64Length * 3) / 4));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function listStoredBundleAssets(bundle: TutorBundle): StoredAssetRecord[] {
  const records: StoredAssetRecord[] = [];

  if (bundle.basePlateDataUrl) {
    records.push({
      slotId: 'BASE',
      fileName: bundle.basePlateFileName || 'base.png',
      imageDataUrl: bundle.basePlateDataUrl,
      sizeBytes: estimateDataUrlBytes(bundle.basePlateDataUrl),
      uploadedAt: bundle.updatedAt || null,
    });
  }

  for (const slotId of FRAME_SLOT_IDS) {
    const frame = bundle.frames[slotId];
    if (frame?.imageDataUrl) {
      records.push({
        slotId,
        fileName: frame.fileName || `${slotId}.png`,
        imageDataUrl: frame.imageDataUrl,
        sizeBytes: estimateDataUrlBytes(frame.imageDataUrl),
        uploadedAt: frame.uploadedAt,
      });
    }
  }

  return records;
}

export function getBundleTotalBytes(bundle: TutorBundle): number {
  return listStoredBundleAssets(bundle).reduce((sum, item) => sum + item.sizeBytes, 0);
}

export async function inspectAndPersistBrowserStorage(
  requestPersist = false
): Promise<BrowserStorageHealth> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const storageApi = typeof navigator !== 'undefined' ? navigator.storage : undefined;

  if (!storageApi) {
    return {
      supported: false,
      persisted: false,
      usageBytes: null,
      quotaBytes: null,
      origin,
    };
  }

  let persisted = false;
  try {
    if (typeof storageApi.persisted === 'function') {
      persisted = await storageApi.persisted();
    }
    if (!persisted && requestPersist && typeof storageApi.persist === 'function') {
      persisted = await storageApi.persist();
    }
  } catch {
    persisted = false;
  }

  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  try {
    if (typeof storageApi.estimate === 'function') {
      const estimate = await storageApi.estimate();
      usageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
      quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
    }
  } catch {
    // Ignore storage estimate failure in restricted iframes
  }

  return {
    supported: true,
    persisted,
    usageBytes,
    quotaBytes,
    origin,
  };
}

export function downloadStoredAsset(record: StoredAssetRecord): void {
  const a = document.createElement('a');
  a.href = record.imageDataUrl;
  const fallbackExt = record.imageDataUrl.startsWith('data:image/webp') ? 'webp' : 'png';
  const cleanName = record.fileName.includes('.')
    ? record.fileName
    : `${record.slotId === 'BASE' ? 'base' : record.slotId}.${fallbackExt}`;
  a.download = cleanName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed to encode blob as Data URL'));
    reader.readAsDataURL(blob);
  });
}

async function fetchImageUrlAsDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const resp = await fetch(url, {cache: 'no-cache'});
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return null;
    const blob = await resp.blob();
    if (!blob || blob.size === 0) return null;
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

/**
 * Loads the published virtual tutor catalog from `/tutors/catalog.json`.
 * Falls back to probing `/tutors/tutorA` and `/tutors/tutorB` if catalog.json is absent.
 */
export async function loadSiteCatalog(): Promise<SiteTutorCatalog> {
  if (typeof window !== 'undefined') {
    try {
      const resp = await fetch(SITE_CATALOG_URL, {cache: 'no-cache'});
      if (resp.ok) {
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('json')) {
          const parsed = (await resp.json()) as Partial<SiteTutorCatalog>;
          if (parsed && Array.isArray(parsed.tutors)) {
            const validTutors: SiteTutorCatalogItem[] = [];
            const seen = new Set<TutorId>();
            for (const raw of parsed.tutors) {
              if (!raw || typeof raw.id !== 'string' || !isValidTutorId(raw.id)) continue;
              if (seen.has(raw.id)) continue;
              seen.add(raw.id);
              const meta = getTutorDisplayMeta(raw.id, null, raw);
              validTutors.push({
                id: raw.id,
                displayName: meta.displayName,
                shortLabel: meta.shortLabel,
                roleTitle: meta.roleTitle,
                gender: meta.gender,
                age: meta.age,
                accent: meta.accent,
                tags: meta.tags,
                greeting: meta.greeting,
                published: raw.published !== false,
                avatarUrl: raw.avatarUrl || `${SITE_TUTOR_BASE_URL}/${raw.id}/base.webp`,
                hasLivingVideo: Boolean(raw.hasLivingVideo),
                visemeCount: typeof raw.visemeCount === 'number' ? raw.visemeCount : undefined,
                updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : parsed.updatedAt,
              });
            }
            return {
              version: typeof parsed.version === 'number' ? parsed.version : 1,
              updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
              tutors: validTutors,
            };
          }
        }
      }
    } catch {
      // Fall through to legacy probe
    }
  }

  // Fallback for repos that have public/tutors/tutorA & tutorB without catalog.json
  const fallbackTutors: SiteTutorCatalogItem[] = [];
  for (const tid of ['tutorA', 'tutorB'] as TutorId[]) {
    const bundle = await loadSiteDefaultBundle(tid);
    if (bundle) {
      const meta = getTutorDisplayMeta(tid, bundle);
      fallbackTutors.push({
        id: tid,
        displayName: meta.displayName,
        shortLabel: meta.shortLabel,
        roleTitle: meta.roleTitle,
        gender: meta.gender,
        age: meta.age,
        accent: meta.accent,
        tags: meta.tags,
        greeting: meta.greeting,
        published: true,
        avatarUrl: bundle.basePlateDataUrl || undefined,
        hasLivingVideo: Boolean(bundle.livingVideo),
        visemeCount: FRAME_SLOT_IDS.filter((s) => Boolean(bundle.frames[s]?.imageDataUrl)).length,
        updatedAt: bundle.updatedAt,
      });
    }
  }

  return {
    version: 1,
    updatedAt: Date.now(),
    tutors: fallbackTutors,
  };
}

/**
 * Lists all TutorIds currently saved in the user's local browser IndexedDB.
 */
export async function loadInstalledTutorIds(): Promise<TutorId[]> {
  try {
    const db = await openDatabase();
    if (!db.objectStoreNames.contains(STORE_NAME)) return [];
    const records = await new Promise<TutorBundle[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as TutorBundle[]) || []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list installed tutors'));
    });
    return records
      .filter((r) => r && isValidTutorId(r.id) && hasBundleAssets(r))
      .map((r) => r.id);
  } catch {
    return [];
  }
}

/**
 * Downloads a published site tutor from `/tutors/<tutorId>/` and persists all its
 * images (as data URLs) and optional living.mp4 (as Blob) into browser IndexedDB
 * so the user can use it offline without re-fetching.
 */
export async function installSiteTutorToBrowser(
  tutorId: TutorId,
  catalogProfile?: Partial<TutorProfileMeta> | null,
  onProgress?: (pct: number, label: string) => void
): Promise<TutorBundle> {
  onProgress?.(5, 'Reading tutor manifest...');
  const siteBundle = await loadSiteDefaultBundle(tutorId);
  if (!siteBundle) {
    throw new Error(`No published tutor assets found at /tutors/${tutorId}/`);
  }

  const slotsToFetch = FRAME_SLOT_IDS.filter((id) => Boolean(siteBundle.frames[id]?.imageDataUrl));
  const totalSteps =
    (siteBundle.basePlateDataUrl ? 1 : 0) +
    slotsToFetch.length +
    (siteBundle.livingVideo?.sourceUrl ? 1 : 0) +
    1;
  let completed = 0;
  const tick = (label: string) => {
    completed += 1;
    const pct = Math.min(98, Math.round((completed / Math.max(1, totalSteps)) * 100));
    onProgress?.(pct, label);
  };

  const localBundle: TutorBundle = {
    ...siteBundle,
    profile: {
      ...(catalogProfile || {}),
      ...(siteBundle.profile || {}),
    },
    frames: {...siteBundle.frames},
    assetSource: 'browser-db',
    userModified: true,
    updatedAt: Date.now(),
  };

  if (localBundle.basePlateDataUrl) {
    const dataUrl = await fetchImageUrlAsDataUrl(localBundle.basePlateDataUrl);
    if (dataUrl) {
      localBundle.basePlateDataUrl = dataUrl;
    }
    tick('Saved base portrait');
  }

  // Fetch viseme frames in small parallel batches of 4
  for (let i = 0; i < slotsToFetch.length; i += 4) {
    const batch = slotsToFetch.slice(i, i + 4);
    await Promise.all(
      batch.map(async (slotId) => {
        const frame = localBundle.frames[slotId];
        if (!frame?.imageDataUrl) return;
        const dataUrl = await fetchImageUrlAsDataUrl(frame.imageDataUrl);
        if (dataUrl) {
          localBundle.frames[slotId] = {
            ...frame,
            imageDataUrl: dataUrl,
            uploadedAt: Date.now(),
          };
        }
        tick(`Saved viseme ${slotId}`);
      })
    );
  }

  if (localBundle.livingVideo?.sourceUrl) {
    const videoRecord = await loadLivingVideoBlob(tutorId, localBundle.livingVideo);
    if (videoRecord?.blob) {
      await saveLivingVideoBlob(tutorId, videoRecord.blob, videoRecord.fileName);
      const {sourceUrl: _omit, ...cleanLiving} = localBundle.livingVideo;
      localBundle.livingVideo = cleanLiving;
    }
    tick('Saved living video');
  }

  await saveTutorBundle(localBundle);
  onProgress?.(100, 'Installed to local browser storage');
  return localBundle;
}

/**
 * Removes a tutor's locally installed copy from browser IndexedDB.
 */
export async function uninstallBrowserTutor(tutorId: TutorId): Promise<void> {
  const db = await openDatabase();
  const stores = db.objectStoreNames.contains(VIDEO_STORE_NAME)
    ? [STORE_NAME, VIDEO_STORE_NAME]
    : [STORE_NAME];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.objectStore(STORE_NAME).delete(tutorId);
    if (stores.includes(VIDEO_STORE_NAME)) {
      tx.objectStore(VIDEO_STORE_NAME).delete(tutorId);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to uninstall tutor'));
  });
}

/**
 * Admin Plan-B publisher: exports `catalog.json` + all populated tutor folders
 * (up to 10 slots) into a single `tutors-site-pack.zip` ready to unzip into `public/tutors/`.
 */
export async function exportSitePackAsZip(
  bundles: Record<TutorId, TutorBundle>
): Promise<{exportedCount: number; publishedCount: number}> {
  const zip = new JSZip();
  const catalogItems: SiteTutorCatalogItem[] = [];
  let exportedCount = 0;

  for (const tutorId of TUTOR_IDS) {
    const bundle = bundles[tutorId];
    if (!bundle || !hasBundleAssets(bundle)) continue;

    const tutorFolder = zip.folder(tutorId);
    if (!tutorFolder) continue;

    let baseFile: string | undefined;
    if (bundle.basePlateDataUrl) {
      const resolvedBase = await resolveAssetBase64AndExt(bundle.basePlateDataUrl);
      if (resolvedBase) {
        baseFile = `base.${resolvedBase.ext}`;
        tutorFolder.file(baseFile, resolvedBase.base64, {base64: true});
      }
    }

    const frameFiles: Record<string, string> = {};
    const visemesFolder = tutorFolder.folder('visemes');
    if (visemesFolder) {
      for (const slotId of FRAME_SLOT_IDS) {
        const frame = bundle.frames[slotId];
        if (frame?.imageDataUrl) {
          const resolved = await resolveAssetBase64AndExt(frame.imageDataUrl);
          if (resolved) {
            const fileName = `${slotId}.${resolved.ext}`;
            visemesFolder.file(fileName, resolved.base64, {base64: true});
            frameFiles[slotId] = `visemes/${fileName}`;
          }
        }
      }
    }

    let livingVideoFile: string | undefined;
    let exportedLivingMeta: LivingVideoMeta | undefined;
    if (bundle.livingVideo) {
      const {sourceUrl: _omitSourceUrl, ...cleanMeta} = bundle.livingVideo;
      const videoRecord = await loadLivingVideoBlob(bundle.id, bundle.livingVideo);
      if (videoRecord?.blob) {
        const extMatch = videoRecord.fileName.match(/\.(mp4|webm|mov|m4v)$/i);
        const ext = extMatch
          ? extMatch[1].toLowerCase()
          : videoRecord.mimeType.includes('webm')
            ? 'webm'
            : 'mp4';
        livingVideoFile = `living.${ext}`;
        tutorFolder.file(livingVideoFile, videoRecord.blob);
        exportedLivingMeta = cleanMeta;
      }
    }

    const meta = getTutorDisplayMeta(tutorId, bundle);
    const cleanProfile: TutorProfileMeta = {
      displayName: meta.displayName,
      shortLabel: meta.shortLabel,
      roleTitle: meta.roleTitle,
      gender: meta.gender,
      age: meta.age,
      accent: meta.accent,
      tags: meta.tags,
      greeting: meta.greeting,
      published: meta.published,
    };

    const manifest: SiteTutorManifest = {
      id: bundle.id,
      version: bundle.version,
      updatedAt: bundle.updatedAt || Date.now(),
      baseLocked: bundle.baseLocked,
      basePlateFileName: bundle.basePlateFileName,
      baseFile,
      customBasePrompt: bundle.customBasePrompt,
      mouthRoi: bundle.mouthRoi,
      lipLandmarks: bundle.lipLandmarks,
      hasBasePlate: Boolean(baseFile),
      uploadedSlots: FRAME_SLOT_IDS.filter((id) => Boolean(frameFiles[id])),
      frameFiles,
      livingVideo: exportedLivingMeta,
      livingVideoFile,
      profile: cleanProfile,
    };

    tutorFolder.file('manifest.json', JSON.stringify(manifest, null, 2));
    exportedCount += 1;

    catalogItems.push({
      id: tutorId,
      ...cleanProfile,
      avatarUrl: baseFile ? `${SITE_TUTOR_BASE_URL}/${tutorId}/${baseFile}` : undefined,
      hasLivingVideo: Boolean(livingVideoFile),
      visemeCount: Object.keys(frameFiles).length,
      updatedAt: manifest.updatedAt,
    });
  }

  const catalog: SiteTutorCatalog = {
    version: 1,
    updatedAt: Date.now(),
    tutors: catalogItems,
  };

  zip.file('catalog.json', JSON.stringify(catalog, null, 2));
  const zipBlob = await zip.generateAsync({type: 'blob'});
  triggerDownload(zipBlob, 'tutors-site-pack.zip');

  return {
    exportedCount,
    publishedCount: catalogItems.filter((item) => item.published !== false).length,
  };
}
