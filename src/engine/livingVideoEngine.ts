import {LivingVideoMeta, LivingVideoTrackFrame, MouthRoi} from '../types/tutor';
import {FaceFrameAligner} from './frameAlignment';

/**
 * Living Video Base Engine (100% browser-local, zero GPU, zero external CDN/WASM):
 *
 * 1. On video upload, samples up to 6.0 seconds at 15 FPS (max 90 frames) center-cropped
 *    to 512x512, captures a crisp 1024x1024 Frame 0 (`base.png`), and pre-tracks the rigid
 *    face pose `(dx, dy, angleRad, brightnessGain)` across every frame using FaceFrameAligner.
 * 2. Smooths the tracked curve with a 2-pass 3-tap filter so dynamic mouth anchoring rides
 *    smoothly on top of the moving head with zero jitter.
 * 3. During live tutoring, decodes the cached IndexedDB video Blob into a synchronized
 *    `ImageBitmap[]` ring buffer matching `meta.tracks[i]` 1:1 (eliminating HTML5 `<video>`
 *    decoder lag and enabling seamless Ping-Pong looping with soft turnaround easing).
 */

export const LIVING_VIDEO_MAX_DURATION_MS = 6000;
export const LIVING_VIDEO_TARGET_FPS = 15;
export const LIVING_VIDEO_FRAME_SIZE = 512;

export interface LivingVideoAnalysisResult {
  meta: LivingVideoMeta;
  frame0DataUrl: string;
}

export interface LivingVideoSample {
  bitmap: ImageBitmap;
  track: LivingVideoTrackFrame;
  frameIndex: number;
  totalFrames: number;
  direction: 1 | -1;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function loadVideoElement(objectUrl: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';

    const cleanup = () => {
      video.onloadeddata = null;
      video.onerror = null;
    };

    video.onloadeddata = () => {
      cleanup();
      resolve(video);
    };

    video.onerror = () => {
      cleanup();
      reject(new Error('Could not decode the uploaded video file. Please use MP4 or WebM.'));
    };

    video.src = objectUrl;
    video.load();
  });
}

function seekVideoTo(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve) => {
    const safeSec = clamp(targetSec, 0, Math.max(0, (video.duration || 0) - 0.02));
    if (Math.abs(video.currentTime - safeSec) < 0.008 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      clearTimeout(timeoutId);
      resolve();
    };

    const onSeeked = () => finish();
    const timeoutId = window.setTimeout(finish, 900);
    video.addEventListener('seeked', onSeeked, {once: true});
    try {
      video.currentTime = safeSec;
    } catch {
      finish();
    }
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load base reference image.'));
    img.src = src;
  });
}

function drawCenterCroppedSquare(
  video: HTMLVideoElement,
  ctx: CanvasRenderingContext2D,
  targetSize: number
): void {
  const vw = video.videoWidth || targetSize;
  const vh = video.videoHeight || targetSize;
  const side = Math.min(vw, vh);
  const sx = (vw - side) / 2;
  const sy = (vh - side) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, targetSize, targetSize);
  ctx.drawImage(video, sx, sy, side, side, 0, 0, targetSize, targetSize);
}

function smoothTracks(raw: LivingVideoTrackFrame[]): LivingVideoTrackFrame[] {
  if (raw.length < 3) return raw;
  let current = raw.map((t) => ({...t}));

  // 2 passes of zero-phase [0.25, 0.5, 0.25] smoothing preserves endpoints and removes micro-jitter
  for (let pass = 0; pass < 2; pass++) {
    const next = current.map((t) => ({...t}));
    for (let i = 1; i < current.length - 1; i++) {
      const prev = current[i - 1];
      const curr = current[i];
      const after = current[i + 1];
      next[i] = {
        ...curr,
        dx: prev.dx * 0.25 + curr.dx * 0.5 + after.dx * 0.25,
        dy: prev.dy * 0.25 + curr.dy * 0.5 + after.dy * 0.25,
        angleRad: prev.angleRad * 0.25 + curr.angleRad * 0.5 + after.angleRad * 0.25,
        scale:
          (prev.scale ?? 1) * 0.25 + (curr.scale ?? 1) * 0.5 + (after.scale ?? 1) * 0.25,
        brightnessGain:
          prev.brightnessGain * 0.25 + curr.brightnessGain * 0.5 + after.brightnessGain * 0.25,
      };
    }
    current = next;
  }

  return current;
}

/**
 * Analyzes an uploaded Google Flow natural breathing/blinking video clip locally in the browser:
 * - Captures a crisp Frame 0 (`frame0DataUrl`) so users can lock or download `base.png`
 * - Pre-tracks every frame's rigid face pose against `baseImageDataUrl` (or Frame 0)
 */
export async function analyzeLivingVideoFile(params: {
  file: File;
  baseImageDataUrl: string | null;
  useFrame0AsReference: boolean;
  roi: MouthRoi;
  defaultEyeY: number;
  onProgress?: (percent: number, stage: 'decoding' | 'tracking') => void;
}): Promise<LivingVideoAnalysisResult> {
  const {file, baseImageDataUrl, useFrame0AsReference, roi, defaultEyeY, onProgress} = params;
  const objectUrl = URL.createObjectURL(file);

  try {
    onProgress?.(4, 'decoding');
    const video = await loadVideoElement(objectUrl);

    const sourceDurationMs = Math.max(500, Math.round((video.duration || 4) * 1000));
    // Leave a tiny 60ms margin at the end to avoid black trailing GOP frames in some MP4s
    const usableDurationMs = Math.max(400, Math.min(LIVING_VIDEO_MAX_DURATION_MS, sourceDurationMs - 60));
    const frameIntervalMs = Math.round(1000 / LIVING_VIDEO_TARGET_FPS);
    const frameCount = Math.max(
      8,
      Math.min(92, Math.floor(usableDurationMs / frameIntervalMs) + 1)
    );

    // 1. Capture high-res square Frame 0 (up to 1024x1024) for base portrait locking / Flow reference
    await seekVideoTo(video, 0.04);
    const side = Math.min(video.videoWidth || 512, video.videoHeight || 512);
    const hiResSize = side >= 1024 ? 1024 : Math.max(512, side);
    const hiResCanvas = document.createElement('canvas');
    hiResCanvas.width = hiResSize;
    hiResCanvas.height = hiResSize;
    const hiResCtx = hiResCanvas.getContext('2d')!;
    drawCenterCroppedSquare(video, hiResCtx, hiResSize);
    const webp = hiResCanvas.toDataURL('image/webp', 0.94);
    const frame0DataUrl = webp.startsWith('data:image/webp')
      ? webp
      : hiResCanvas.toDataURL('image/png');

    // 2. Prepare 512x512 reference canvas (either existing BASE portrait or Frame 0)
    const refCanvas = document.createElement('canvas');
    refCanvas.width = LIVING_VIDEO_FRAME_SIZE;
    refCanvas.height = LIVING_VIDEO_FRAME_SIZE;
    const refCtx = refCanvas.getContext('2d')!;

    if (!useFrame0AsReference && baseImageDataUrl) {
      const baseImg = await loadImageElement(baseImageDataUrl);
      refCtx.imageSmoothingEnabled = true;
      refCtx.imageSmoothingQuality = 'high';
      refCtx.drawImage(baseImg, 0, 0, LIVING_VIDEO_FRAME_SIZE, LIVING_VIDEO_FRAME_SIZE);
    } else {
      refCtx.drawImage(hiResCanvas, 0, 0, LIVING_VIDEO_FRAME_SIZE, LIVING_VIDEO_FRAME_SIZE);
    }

    // 3. Walk through timestamps and track each frame's face pose relative to reference
    const workCanvas = document.createElement('canvas');
    workCanvas.width = LIVING_VIDEO_FRAME_SIZE;
    workCanvas.height = LIVING_VIDEO_FRAME_SIZE;
    const workCtx = workCanvas.getContext('2d')!;

    const aligner = new FaceFrameAligner();
    const rawTracks: LivingVideoTrackFrame[] = [];
    let lockedScale = 1;
    let prevGuess: {dx: number; dy: number; angleRad: number} | undefined;

    // If tracking against an existing base.png (different from Frame 0), first calibrate
    // wide-range similarity (scale + offset + roll) so zoomed/cropped videos match mouth size 1:1.
    if (!useFrame0AsReference && baseImageDataUrl) {
      drawCenterCroppedSquare(video, workCtx, LIVING_VIDEO_FRAME_SIZE);
      const sim = aligner.estimateSimilarityToReference({
        referenceSource: refCanvas,
        frameSource: workCanvas,
        roi,
        defaultEyeY,
      });
      lockedScale = sim.scale;
      if (sim.applied) {
        prevGuess = {dx: sim.dx, dy: sim.dy, angleRad: sim.angleRad};
      }
    }

    for (let i = 0; i < frameCount; i++) {
      const tMs = Math.min(usableDurationMs, Math.round(i * frameIntervalMs) + 40);
      await seekVideoTo(video, tMs / 1000);
      drawCenterCroppedSquare(video, workCtx, LIVING_VIDEO_FRAME_SIZE);

      const transform = aligner.trackCanvasToReference({
        referenceSource: refCanvas,
        frameSource: workCanvas,
        roi,
        defaultEyeY,
        fixedScale: lockedScale,
        initialGuess: prevGuess,
      });

      rawTracks.push({
        tMs,
        dx: Number(transform.dx.toFixed(2)),
        dy: Number(transform.dy.toFixed(2)),
        angleRad: Number(transform.angleRad.toFixed(5)),
        scale: Number(transform.scale.toFixed(4)),
        pivotX: Math.round(transform.pivotX),
        pivotY: Math.round(transform.pivotY),
        brightnessGain: Number(transform.brightnessGain.toFixed(4)),
      });

      prevGuess = {
        dx: transform.dx,
        dy: transform.dy,
        angleRad: transform.angleRad,
      };

      const pct = Math.round(10 + ((i + 1) / frameCount) * 86);
      onProgress?.(pct, 'tracking');
    }

    const smoothedTracks = smoothTracks(rawTracks).map((t) => ({
      ...t,
      dx: Number(t.dx.toFixed(2)),
      dy: Number(t.dy.toFixed(2)),
      angleRad: Number(t.angleRad.toFixed(5)),
      scale: Number((t.scale ?? lockedScale).toFixed(4)),
      brightnessGain: Number(t.brightnessGain.toFixed(4)),
    }));

    let maxShiftPx = 0;
    let maxRollDeg = 0;
    const radToDeg = 180 / Math.PI;
    for (const t of smoothedTracks) {
      maxShiftPx = Math.max(maxShiftPx, Math.hypot(t.dx, t.dy));
      maxRollDeg = Math.max(maxRollDeg, Math.abs(t.angleRad * radToDeg));
    }

    const meta: LivingVideoMeta = {
      fileName: file.name,
      mimeType: file.type || 'video/mp4',
      sizeBytes: file.size,
      durationMs: usableDurationMs,
      sourceDurationMs,
      fps: LIVING_VIDEO_TARGET_FPS,
      width: video.videoWidth || LIVING_VIDEO_FRAME_SIZE,
      height: video.videoHeight || LIVING_VIDEO_FRAME_SIZE,
      maxShiftPx: Number(maxShiftPx.toFixed(1)),
      maxRollDeg: Number(maxRollDeg.toFixed(2)),
      baseScale: Number(lockedScale.toFixed(3)),
      tracks: smoothedTracks,
      updatedAt: Date.now(),
    };

    onProgress?.(100, 'tracking');
    return {meta, frame0DataUrl};
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Ping-Pong synchronized ImageBitmap ring player for Living Video Base loops.
 * Decodes the exact tracked timestamps once on load so every rendered frame is
 * 100% locked to its tracked mouth pose with zero decoder drift and seamless looping.
 */
export class LivingVideoPlayer {
  private bitmaps: ImageBitmap[] = [];
  private tracks: LivingVideoTrackFrame[] = [];
  private fps = LIVING_VIDEO_TARGET_FPS;
  private startTimeMs = 0;
  private disposed = false;
  private loadToken = 0;
  private ready = false;
  private calibratedBaseKey = '';

  isReady(): boolean {
    return this.ready && !this.disposed && this.bitmaps.length >= 2 && this.tracks.length === this.bitmaps.length;
  }

  getFrameCount(): number {
    return this.bitmaps.length;
  }

  /**
   * Automatic runtime scale & pose calibration against the active `base.png`.
   * Immediately fixes already-cached Living Videos whose camera zoom/framing differs from
   * `base.png` + `V00..V10`, so speaking mouth size matches the video face 1:1 without re-uploading.
   */
  async calibrateAgainstBase(
    baseImg: HTMLImageElement | null,
    roi: MouthRoi,
    defaultEyeY: number
  ): Promise<boolean> {
    if (
      !this.isReady() ||
      !baseImg ||
      !baseImg.complete ||
      baseImg.naturalWidth === 0 ||
      this.bitmaps.length === 0
    ) {
      return false;
    }

    const baseKey = `${baseImg.src.slice(0, 48)}:${baseImg.src.length}|${Math.round(roi.x)},${Math.round(roi.y)},${Math.round(roi.width)},${Math.round(roi.height)}`;
    if (this.calibratedBaseKey === baseKey) {
      return false;
    }
    this.calibratedBaseKey = baseKey;
    const token = this.loadToken;

    const aligner = new FaceFrameAligner();
    const sim = aligner.estimateSimilarityToReference({
      referenceSource: baseImg,
      frameSource: this.bitmaps[0],
      roi,
      defaultEyeY,
    });

    const firstTrack = this.tracks[0];
    const existingScale = firstTrack.scale ?? 1;
    const scaleMismatch = Math.abs(existingScale - sim.scale) >= 0.025;
    const posMismatch =
      Math.hypot(firstTrack.dx - sim.dx, firstTrack.dy - sim.dy) >= 6 &&
      sim.applied;

    if (!scaleMismatch && !posMismatch) {
      // Ensure existing tracks carry explicit scale
      if (firstTrack.scale === undefined) {
        this.tracks = this.tracks.map((t) => ({...t, scale: 1}));
      }
      return false;
    }

    const lockedScale = sim.scale;
    const retracked: LivingVideoTrackFrame[] = [];
    let prevGuess: {dx: number; dy: number; angleRad: number} = {
      dx: sim.dx,
      dy: sim.dy,
      angleRad: sim.angleRad,
    };

    const total = this.bitmaps.length;
    for (let i = 0; i < total; i++) {
      if (this.disposed || token !== this.loadToken || !this.bitmaps[i]) {
        return false;
      }
      const tr = aligner.trackCanvasToReference({
        referenceSource: baseImg,
        frameSource: this.bitmaps[i],
        roi,
        defaultEyeY,
        fixedScale: lockedScale,
        initialGuess: prevGuess,
      });
      retracked.push({
        tMs: this.tracks[i].tMs,
        dx: Number(tr.dx.toFixed(2)),
        dy: Number(tr.dy.toFixed(2)),
        angleRad: Number(tr.angleRad.toFixed(5)),
        scale: Number(tr.scale.toFixed(4)),
        pivotX: Math.round(tr.pivotX),
        pivotY: Math.round(tr.pivotY),
        brightnessGain: Number(tr.brightnessGain.toFixed(4)),
      });
      prevGuess = {dx: tr.dx, dy: tr.dy, angleRad: tr.angleRad};

      // Yield periodically so main-thread UI & 30 FPS canvas rendering never freeze
      if (i % 5 === 4) {
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    }

    if (this.disposed || token !== this.loadToken || retracked.length !== this.bitmaps.length) {
      return false;
    }
    this.tracks = smoothTracks(retracked);
    return true;
  }

  async load(
    blob: Blob,
    meta: LivingVideoMeta,
    onProgress?: (percent: number) => void
  ): Promise<boolean> {
    const token = ++this.loadToken;
    this.clearBitmaps();
    this.ready = false;
    this.calibratedBaseKey = '';

    if (!meta.tracks || meta.tracks.length < 2) {
      return false;
    }

    const objectUrl = URL.createObjectURL(blob);
    const decoded: ImageBitmap[] = [];

    try {
      const video = await loadVideoElement(objectUrl);
      if (this.disposed || token !== this.loadToken) return false;

      const workCanvas = document.createElement('canvas');
      workCanvas.width = LIVING_VIDEO_FRAME_SIZE;
      workCanvas.height = LIVING_VIDEO_FRAME_SIZE;
      const workCtx = workCanvas.getContext('2d')!;

      const total = meta.tracks.length;
      for (let i = 0; i < total; i++) {
        if (this.disposed || token !== this.loadToken) {
          for (const bmp of decoded) bmp.close();
          return false;
        }
        await seekVideoTo(video, meta.tracks[i].tMs / 1000);
        drawCenterCroppedSquare(video, workCtx, LIVING_VIDEO_FRAME_SIZE);
        const bmp = await createImageBitmap(workCanvas);
        decoded.push(bmp);
        onProgress?.(Math.round(((i + 1) / total) * 100));
      }

      if (this.disposed || token !== this.loadToken) {
        for (const bmp of decoded) bmp.close();
        return false;
      }

      this.bitmaps = decoded;
      this.tracks = meta.tracks;
      this.fps = meta.fps || LIVING_VIDEO_TARGET_FPS;
      this.startTimeMs = performance.now();
      this.ready = true;
      return true;
    } catch {
      for (const bmp of decoded) bmp.close();
      return false;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  /**
   * Samples the current video frame + exact synchronized mouth track using
   * smooth Ping-Pong playback with soft turnaround easing (no sudden loop jump).
   */
  sampleAt(nowMs: number): LivingVideoSample | null {
    if (!this.isReady()) return null;

    const n = this.bitmaps.length;
    const span = n - 1;
    // Total duration of one forward leg in ms
    const oneWayMs = Math.max(600, (span / this.fps) * 1000);
    const cycleMs = oneWayMs * 2;
    const elapsed = ((nowMs - this.startTimeMs) % cycleMs + cycleMs) % cycleMs;

    const forward = elapsed < oneWayMs;
    const rawU = forward ? elapsed / oneWayMs : 1 - (elapsed - oneWayMs) / oneWayMs;

    // Soft ease only in the first/last 12% of each leg so middle speed stays natural 1.0x
    // while direction reversals feel like organic breath turnarounds.
    const edge = 0.12;
    let easedU = rawU;
    if (rawU < edge) {
      const k = rawU / edge;
      easedU = edge * (0.5 * k * k + 0.5 * k);
    } else if (rawU > 1 - edge) {
      const k = (1 - rawU) / edge;
      easedU = 1 - edge * (0.5 * k * k + 0.5 * k);
    }

    const idx = clamp(Math.round(easedU * span), 0, span);
    return {
      bitmap: this.bitmaps[idx],
      track: this.tracks[idx],
      frameIndex: idx,
      totalFrames: n,
      direction: forward ? 1 : -1,
    };
  }

  private clearBitmaps(): void {
    for (const bmp of this.bitmaps) {
      try {
        bmp.close();
      } catch {
        // Already closed
      }
    }
    this.bitmaps = [];
    this.tracks = [];
    this.ready = false;
  }

  dispose(): void {
    this.disposed = true;
    this.loadToken += 1;
    this.clearBitmaps();
  }
}
