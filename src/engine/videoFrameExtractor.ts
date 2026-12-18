import {
  ExtractedVideoFrame,
  VideoSlotSelection,
} from '../types/tutor';

export interface VideoMetadata {
  durationMs: number;
  width: number;
  height: number;
}

/**
 * Loads an HTMLVideoElement from an object URL and reads its exact duration and dimensions.
 */
export function readVideoMetadata(objectUrl: string): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };

    video.onloadedmetadata = () => {
      const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 8;
      const meta: VideoMetadata = {
        durationMs: Math.round(durationSec * 1000),
        width: video.videoWidth || 1024,
        height: video.videoHeight || 1024,
      };
      cleanup();
      resolve(meta);
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Could not decode video file. Please upload an MP4, WebM, or MOV video.'));
    };

    video.src = objectUrl;
  });
}

function seekVideoElement(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const clampedSec = Math.max(
      0,
      Math.min(Math.max(0, (video.duration || 8) - 0.02), targetSec)
    );

    // If already essentially at the requested timestamp and frame data is ready
    if (Math.abs(video.currentTime - clampedSec) < 0.004 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      video.onseeked = null;
      video.onerror = null;
      resolve();
    }, 2500);

    video.onseeked = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      video.onseeked = null;
      video.onerror = null;
      resolve();
    };

    video.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      video.onseeked = null;
      video.onerror = null;
      reject(new Error('Failed while seeking video frame.'));
    };

    video.currentTime = clampedSec;
  });
}

/**
 * Draws the current video frame center-cropped to a high-resolution square data URL
 * (up to 1024x1024 WebP at 94% quality), matching the Asset Factory picture pipeline.
 */
export function drawCurrentVideoFrameToDataUrl(video: HTMLVideoElement): string {
  const srcW = video.videoWidth || 512;
  const srcH = video.videoHeight || 512;
  const side = Math.min(srcW, srcH);
  const sx = (srcW - side) / 2;
  const sy = (srcH - side) / 2;

  const targetSize = side >= 1024 ? 1024 : Math.max(512, side);

  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for frame extraction.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, side, side, 0, 0, targetSize, targetSize);

  const webp = canvas.toDataURL('image/webp', 0.94);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/png');
}

function createPreparedVideoElement(objectUrl: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    const onReady = () => {
      video.onloadeddata = null;
      video.onerror = null;
      resolve(video);
    };

    video.onloadeddata = onReady;
    video.onerror = () => {
      video.onloadeddata = null;
      video.onerror = null;
      reject(new Error('Could not load video frames in this browser.'));
    };
    video.src = objectUrl;
  });
}

/**
 * Captures all 19 video slots (BASE + 18 viseme/blink frames) sequentially from the
 * local browser video element at each backend-selected millisecond timestamp.
 */
export async function captureAllVideoSlots(
  objectUrl: string,
  selections: VideoSlotSelection[],
  onProgress?: (completed: number, total: number) => void
): Promise<ExtractedVideoFrame[]> {
  const video = await createPreparedVideoElement(objectUrl);
  const results: ExtractedVideoFrame[] = [];

  try {
    for (let i = 0; i < selections.length; i++) {
      const sel = selections[i];
      await seekVideoElement(video, sel.timestampMs / 1000);
      // Small animation frame settle ensures decoded video frame is painted cleanly
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const imageDataUrl = drawCurrentVideoFrameToDataUrl(video);
      results.push({
        ...sel,
        imageDataUrl,
        included: true,
      });
      onProgress?.(i + 1, selections.length);
    }
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }

  return results;
}

/**
 * Captures a single square high-res frame at a specific timestamp (used for instant
 * +/-1 frame nudging and timeline scrubbing with zero backend calls).
 */
export async function captureSingleVideoFrame(
  objectUrl: string,
  timestampMs: number
): Promise<string> {
  const video = await createPreparedVideoElement(objectUrl);
  try {
    await seekVideoElement(video, timestampMs / 1000);
    await new Promise<void>((r) => requestAnimationFrame(() => r()));
    return drawCurrentVideoFrameToDataUrl(video);
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}
