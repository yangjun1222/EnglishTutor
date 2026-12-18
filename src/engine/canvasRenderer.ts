import {
  ActiveVisemeWeight,
  AvatarMotionPose,
  FrameSlotId,
  LipLandmarks,
  LivingVideoTrackFrame,
  MouthBlendMode,
  MouthRoi,
  NATURAL_KEY_VISEME_MAP,
  Point2D,
  TutorBundle,
  TutorPreset,
  VisemeId,
} from '../types/tutor';
import {VISEME_LANDMARK_DELTAS} from '../data/tutorPresets';
import {
  AlignmentStats,
  FaceFrameAligner,
  FrameAlignmentTransform,
  IDENTITY_ALIGNMENT,
} from './frameAlignment';

const CANONICAL_SIZE = 512;
const STAGE_SCALE = 2; // 1024x1024 internal high-DPI stage over canonical 512x512 ROI coordinates
const STAGE_SIZE = CANONICAL_SIZE * STAGE_SCALE;

export interface LoadedImageBank {
  baseImage: HTMLImageElement | null;
  frames: Partial<Record<FrameSlotId, HTMLImageElement>>;
}

interface ProceduralMouthParams {
  openY: number; // Jaw vertical opening (0..26)
  widthScale: number; // Horizontal width multiplier (0.55..1.22)
  lipPress: number; // Bilabial inward press (0..1)
  roundness: number; // Pursed O-shape roundness (0..1)
  upperTeeth: number; // Upper teeth visibility (0..1)
  lowerTeeth: number; // Lower teeth visibility (0..1)
  teethOnLowerLip: number; // Labiodental /f/ /v/ contact (0..1)
  tongueTip: number; // Dental /θ/ /ð/ tongue between teeth (0..1)
  tongueBack: number; // Open-mouth tongue floor visibility (0..1)
  funnel: number; // Post-alveolar /ʃ/ protrusion (0..1)
}

const PROCEDURAL_VISEME_PARAMS: Record<VisemeId, ProceduralMouthParams> = {
  V00: {
    openY: 0,
    widthScale: 1.0,
    lipPress: 0,
    roundness: 0,
    upperTeeth: 0,
    lowerTeeth: 0,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0,
    funnel: 0,
  },
  V01: {
    openY: 0,
    widthScale: 0.92,
    lipPress: 1.0,
    roundness: 0,
    upperTeeth: 0,
    lowerTeeth: 0,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0,
    funnel: 0,
  },
  V02: {
    openY: 24,
    widthScale: 0.96,
    lipPress: 0,
    roundness: 0.25,
    upperTeeth: 0.85,
    lowerTeeth: 0.5,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.95,
    funnel: 0,
  },
  V03: {
    openY: 9,
    widthScale: 1.18,
    lipPress: 0,
    roundness: 0,
    upperTeeth: 0.95,
    lowerTeeth: 0.65,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.2,
    funnel: 0,
  },
  V04: {
    openY: 12,
    widthScale: 0.56,
    lipPress: 0,
    roundness: 1.0,
    upperTeeth: 0.15,
    lowerTeeth: 0,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.15,
    funnel: 0.35,
  },
  V05: {
    openY: 7,
    widthScale: 0.96,
    lipPress: 0.15,
    roundness: 0,
    upperTeeth: 1.0,
    lowerTeeth: 0,
    teethOnLowerLip: 1.0,
    tongueTip: 0,
    tongueBack: 0,
    funnel: 0,
  },
  V06: {
    openY: 11,
    widthScale: 1.02,
    lipPress: 0,
    roundness: 0,
    upperTeeth: 0.95,
    lowerTeeth: 0.75,
    teethOnLowerLip: 0,
    tongueTip: 1.0,
    tongueBack: 0.35,
    funnel: 0,
  },
  V07: {
    openY: 13,
    widthScale: 0.94,
    lipPress: 0,
    roundness: 0.2,
    upperTeeth: 0.55,
    lowerTeeth: 0.25,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.45,
    funnel: 0,
  },
  V08: {
    openY: 12,
    widthScale: 0.98,
    lipPress: 0,
    roundness: 0.1,
    upperTeeth: 0.65,
    lowerTeeth: 0.35,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.75,
    funnel: 0,
  },
  V09: {
    openY: 6.5,
    widthScale: 1.08,
    lipPress: 0,
    roundness: 0,
    upperTeeth: 1.0,
    lowerTeeth: 0.9,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.15,
    funnel: 0,
  },
  V10: {
    openY: 11,
    widthScale: 0.72,
    lipPress: 0,
    roundness: 0.7,
    upperTeeth: 0.5,
    lowerTeeth: 0.35,
    teethOnLowerLip: 0,
    tongueTip: 0,
    tongueBack: 0.2,
    funnel: 1.0,
  },
};

// 18 non-overlapping triangles over 14 vertices:
// 0..7 = ROI border corners/midpoints clockwise from top-left
// 8 = philtrum, 9 = leftCorner, 10 = upperLip, 11 = rightCorner, 12 = lowerLip, 13 = chin
const ROI_TRIANGLES: Array<[number, number, number]> = [
  [0, 1, 8],
  [1, 2, 8],
  [0, 8, 9],
  [0, 9, 7],
  [2, 3, 11],
  [2, 11, 8],
  [8, 10, 9],
  [8, 11, 10],
  [9, 10, 12],
  [10, 11, 12],
  [7, 9, 6],
  [9, 12, 13],
  [9, 13, 6],
  [6, 13, 5],
  [5, 13, 4],
  [12, 11, 13],
  [11, 3, 4],
  [11, 4, 13],
];

function buildMeshVertices(
  w: number,
  h: number,
  lm: LipLandmarks,
  visemeId?: VisemeId,
  warpStrength = 1,
  scale = 1
): Point2D[] {
  const delta = visemeId ? VISEME_LANDMARK_DELTAS[visemeId] : null;
  const k = Math.max(0, Math.min(1, warpStrength));
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const pad = Math.min(12 * scale, w * 0.12);
  const padV = Math.min(8 * scale, h * 0.12);
  const roiScaleX = Math.max(0.2, Math.min(1.5, w / scale / 200));
  const roiScaleY = Math.max(0.2, Math.min(1.5, h / scale / 160));

  const leftCorner: Point2D = {
    x: clamp((lm.leftCorner.x - (delta?.cornerDx ?? 0) * roiScaleX * k) * scale, pad, w - pad),
    y: clamp((lm.leftCorner.y + (delta?.cornerDy ?? 0) * roiScaleY * k) * scale, padV, h - padV),
  };
  const rightCorner: Point2D = {
    x: clamp((lm.rightCorner.x + (delta?.cornerDx ?? 0) * roiScaleX * k) * scale, pad, w - pad),
    y: clamp((lm.rightCorner.y + (delta?.cornerDy ?? 0) * roiScaleY * k) * scale, padV, h - padV),
  };
  const upperLip: Point2D = {
    x: clamp(lm.upperLip.x * scale, pad, w - pad),
    y: clamp((lm.upperLip.y + (delta?.upperDy ?? 0) * roiScaleY * k) * scale, padV, h - padV),
  };
  const lowerLip: Point2D = {
    x: clamp(lm.lowerLip.x * scale, pad, w - pad),
    y: clamp((lm.lowerLip.y + (delta?.lowerDy ?? 0) * roiScaleY * k) * scale, padV, h - padV),
  };
  const philtrum: Point2D = {
    x: clamp(lm.philtrum.x * scale, pad, w - pad),
    y: clamp(lm.philtrum.y * scale, padV, h - padV),
  };
  const chin: Point2D = {
    x: clamp(lm.chin.x * scale, pad, w - pad),
    y: clamp((lm.chin.y + (delta?.chinDy ?? 0) * roiScaleY * k) * scale, padV, h - padV),
  };

  return [
    {x: 0, y: 0}, // 0
    {x: w / 2, y: 0}, // 1
    {x: w, y: 0}, // 2
    {x: w, y: h / 2}, // 3
    {x: w, y: h}, // 4
    {x: w / 2, y: h}, // 5
    {x: 0, y: h}, // 6
    {x: 0, y: h / 2}, // 7
    philtrum, // 8
    leftCorner, // 9
    upperLip, // 10
    rightCorner, // 11
    lowerLip, // 12
    chin, // 13
  ];
}

/**
 * Draw one warped triangle from source ROI canvas onto destination ROI canvas
 * using an exact 2x3 affine matrix transform.
 */
function drawAffineTriangle(
  dstCtx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  s0: Point2D,
  s1: Point2D,
  s2: Point2D,
  d0: Point2D,
  d1: Point2D,
  d2: Point2D
): void {
  const denom =
    s0.x * (s1.y - s2.y) + s1.x * (s2.y - s0.y) + s2.x * (s0.y - s1.y);
  if (Math.abs(denom) < 1e-4) return;

  const a =
    (d0.x * (s1.y - s2.y) + d1.x * (s2.y - s0.y) + d2.x * (s0.y - s1.y)) / denom;
  const c =
    (d0.x * (s2.x - s1.x) + d1.x * (s0.x - s2.x) + d2.x * (s1.x - s0.x)) / denom;
  const e =
    (d0.x * (s1.x * s2.y - s2.x * s1.y) +
      d1.x * (s2.x * s0.y - s0.x * s2.y) +
      d2.x * (s0.x * s1.y - s1.x * s0.y)) /
    denom;

  const b =
    (d0.y * (s1.y - s2.y) + d1.y * (s2.y - s0.y) + d2.y * (s0.y - s1.y)) / denom;
  const d =
    (d0.y * (s2.x - s1.x) + d1.y * (s0.x - s2.x) + d2.y * (s1.x - s0.x)) / denom;
  const f =
    (d0.y * (s1.x * s2.y - s2.x * s1.y) +
      d1.y * (s2.x * s0.y - s0.x * s2.y) +
      d2.y * (s0.x * s1.y - s1.x * s0.y)) /
    denom;

  dstCtx.save();
  dstCtx.beginPath();
  dstCtx.moveTo(d0.x, d0.y);
  dstCtx.lineTo(d1.x, d1.y);
  dstCtx.lineTo(d2.x, d2.y);
  dstCtx.closePath();
  dstCtx.clip();
  dstCtx.transform(a, b, c, d, e, f);
  dstCtx.drawImage(srcCanvas, 0, 0);
  dstCtx.restore();
}

export class DigitalHumanCanvasRenderer {
  private stageCanvas: HTMLCanvasElement;
  private stageCtx: CanvasRenderingContext2D;

  private roiCompositeCanvas: HTMLCanvasElement;
  private roiCompositeCtx: CanvasRenderingContext2D;

  private roiTempCanvas: HTMLCanvasElement;
  private roiTempCtx: CanvasRenderingContext2D;

  private roiCropCanvas: HTMLCanvasElement;
  private roiCropCtx: CanvasRenderingContext2D;

  private maskCanvas: HTMLCanvasElement;
  private maskCtx: CanvasRenderingContext2D;
  private cachedMaskKey = '';

  private blinkPatchCanvas: HTMLCanvasElement;
  private blinkPatchCtx: CanvasRenderingContext2D;
  private blinkMaskCanvas: HTMLCanvasElement;
  private blinkMaskCtx: CanvasRenderingContext2D;
  private cachedBlinkMaskKey = '';

  private aligner = new FaceFrameAligner();

  constructor() {
    this.stageCanvas = document.createElement('canvas');
    this.stageCanvas.width = STAGE_SIZE;
    this.stageCanvas.height = STAGE_SIZE;
    this.stageCtx = this.stageCanvas.getContext('2d')!;

    this.roiCompositeCanvas = document.createElement('canvas');
    this.roiCompositeCanvas.width = 200 * STAGE_SCALE;
    this.roiCompositeCanvas.height = 160 * STAGE_SCALE;
    this.roiCompositeCtx = this.roiCompositeCanvas.getContext('2d')!;

    this.roiTempCanvas = document.createElement('canvas');
    this.roiTempCanvas.width = 200 * STAGE_SCALE;
    this.roiTempCanvas.height = 160 * STAGE_SCALE;
    this.roiTempCtx = this.roiTempCanvas.getContext('2d')!;

    this.roiCropCanvas = document.createElement('canvas');
    this.roiCropCanvas.width = 200 * STAGE_SCALE;
    this.roiCropCanvas.height = 160 * STAGE_SCALE;
    this.roiCropCtx = this.roiCropCanvas.getContext('2d')!;

    this.maskCanvas = document.createElement('canvas');
    this.maskCanvas.width = 200 * STAGE_SCALE;
    this.maskCanvas.height = 160 * STAGE_SCALE;
    this.maskCtx = this.maskCanvas.getContext('2d')!;

    this.blinkPatchCanvas = document.createElement('canvas');
    this.blinkPatchCanvas.width = 180 * STAGE_SCALE;
    this.blinkPatchCanvas.height = 64 * STAGE_SCALE;
    this.blinkPatchCtx = this.blinkPatchCanvas.getContext('2d')!;

    this.blinkMaskCanvas = document.createElement('canvas');
    this.blinkMaskCanvas.width = 180 * STAGE_SCALE;
    this.blinkMaskCanvas.height = 64 * STAGE_SCALE;
    this.blinkMaskCtx = this.blinkMaskCanvas.getContext('2d')!;
  }

  /**
   * Soft elliptical feather mask strictly for the eye band during BLINK compositing,
   * preventing any hard rectangle border or forehead/hair jump.
   */
  private ensureEyeFeatherMask(w: number, h: number): HTMLCanvasElement {
    const key = `${w}x${h}`;
    if (this.cachedBlinkMaskKey === key) return this.blinkMaskCanvas;

    this.blinkMaskCanvas.width = w;
    this.blinkMaskCanvas.height = h;
    const ctx = this.blinkMaskCtx;
    ctx.clearRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(w / 2, h / 2);
    const grad = ctx.createRadialGradient(0, 0, 0.36, 0, 0, 1);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.88)');
    grad.addColorStop(0.8, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    this.cachedBlinkMaskKey = key;
    return this.blinkMaskCanvas;
  }

  /**
   * Pre-computes and returns alignment diagnostics across all currently loaded frames
   * (cached per image so subsequent calls are instant).
   */
  inspectAlignmentStats(
    bundle: TutorBundle,
    preset: TutorPreset,
    images: LoadedImageBank
  ): AlignmentStats {
    const baseImg = images.baseImage;
    if (!baseImg || !baseImg.complete || baseImg.naturalWidth === 0) {
      return {alignedCount: 0, maxShiftPx: 0, blinkEyeAutoDetected: false};
    }

    let alignedCount = 0;
    let maxShiftPx = 0;
    let blinkEyeAutoDetected = false;

    for (const [slotKey, img] of Object.entries(images.frames) as Array<
      [FrameSlotId, HTMLImageElement | undefined]
    >) {
      if (!img || !img.complete || img.naturalWidth === 0) continue;
      const align = this.aligner.getAlignment({
        baseImg,
        frameImg: img,
        slotId: slotKey,
        roi: bundle.mouthRoi,
        defaultEyeY: preset.demoEyeCenterY,
      });
      if (align.applied) {
        alignedCount += 1;
        const shift = Math.hypot(align.dx, align.dy);
        if (shift > maxShiftPx) maxShiftPx = shift;
      }
      if (slotKey === 'BLINK') {
        const band = this.aligner.getBlinkEyeBand({
          baseImg,
          blinkImg: img,
          roi: bundle.mouthRoi,
          defaultEyeY: preset.demoEyeCenterY,
          alignment: align,
        });
        blinkEyeAutoDetected = band.autoDetected;
      }
    }

    return {
      alignedCount,
      maxShiftPx: Math.round(maxShiftPx * 10) / 10,
      blinkEyeAutoDetected,
    };
  }

  /**
   * Solid-core elliptical feather mask: keeps 100% full opacity across the entire lip/teeth interior
   * and applies a smooth cosine-like fade strictly along the outer featherPx rim.
   */
  private ensureFeatherMask(w: number, h: number, featherPx: number): HTMLCanvasElement {
    const key = `${w}x${h}:${featherPx}`;
    if (this.cachedMaskKey === key) return this.maskCanvas;

    this.maskCanvas.width = w;
    this.maskCanvas.height = h;
    const ctx = this.maskCtx;
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const rx = w / 2;
    const ry = h / 2;
    const featherRatio = Math.max(0.06, Math.min(0.42, featherPx / Math.min(rx, ry)));
    const solidStop = Math.max(0.45, 1 - featherRatio);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(rx, ry);
    const grad = ctx.createRadialGradient(0, 0, solidStop, 0, 0, 1);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.88)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.42)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    this.cachedMaskKey = key;
    return this.maskCanvas;
  }

  renderFrame(params: {
    targetCanvas: HTMLCanvasElement;
    bundle: TutorBundle;
    preset: TutorPreset;
    images: LoadedImageBank;
    activeVisemes: ActiveVisemeWeight[];
    useDemoMode: boolean;
    blinkAmount: number; // 0 = eyes open, 1 = eyes closed
    breathingOffsetPx: number; // legacy fallback vertical shift
    motionPose?: AvatarMotionPose; // organic breathing, sway, tilt & speech nod pose
    closeUpProgress: number; // 0 = full 512x512, 1 = zoomed into 200x160 mouth ROI
    showRoiOverlay?: boolean;
    blendMode?: MouthBlendMode;
    warpStrength?: number;
    articulationIntensity?: number;
    autoAlignFrames?: boolean;
    livingVideoFrame?: {bitmap: ImageBitmap; track: LivingVideoTrackFrame} | null;
  }): 'uploaded' | 'demo' | 'hybrid' {
    const {
      targetCanvas,
      bundle,
      preset,
      images,
      activeVisemes,
      useDemoMode,
      blinkAmount,
      breathingOffsetPx,
      motionPose,
      closeUpProgress,
      showRoiOverlay = false,
      blendMode = 'crisp',
      warpStrength = 0.35,
      articulationIntensity = 0.75,
      autoAlignFrames = true,
      livingVideoFrame = null,
    } = params;

    const usingLivingVideo = Boolean(livingVideoFrame && !useDemoMode);
    const livingTrack = usingLivingVideo ? livingVideoFrame!.track : null;

    // When livingVideo or motionPose is active, keep stage coordinates clean without vertical drift
    const stageBreathY = usingLivingVideo || motionPose ? 0 : breathingOffsetPx;

    const sCtx = this.stageCtx;
    sCtx.setTransform(1, 0, 0, 1, 0, 0);
    sCtx.clearRect(0, 0, STAGE_SIZE, STAGE_SIZE);
    sCtx.scale(STAGE_SCALE, STAGE_SCALE);
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';

    sCtx.fillStyle = '#181e29';
    sCtx.fillRect(0, 0, CANONICAL_SIZE, CANONICAL_SIZE);

    // 1. Draw Living Video frame (real 3D breathing/blinking/sway) OR static base plate
    const baseImg = images.baseImage;
    if (usingLivingVideo && livingVideoFrame) {
      sCtx.drawImage(livingVideoFrame.bitmap, 0, 0, CANONICAL_SIZE, CANONICAL_SIZE);
    } else if (baseImg && baseImg.complete && baseImg.naturalWidth > 0) {
      sCtx.drawImage(baseImg, 0, stageBreathY, CANONICAL_SIZE, CANONICAL_SIZE);
    } else {
      this.drawLoadingPortraitFallback(sCtx, preset);
    }

    // 2. Blink frame or procedural eye closure — skipped in Living Video mode (video already blinks naturally!)
    if (!usingLivingVideo && blinkAmount > 0.02) {
      const blinkImg = !useDemoMode ? images.frames.BLINK : undefined;
      if (blinkImg && blinkImg.complete && blinkImg.naturalWidth > 0) {
        const blinkAlign = autoAlignFrames
          ? this.aligner.getAlignment({
              baseImg,
              frameImg: blinkImg,
              slotId: 'BLINK',
              roi: bundle.mouthRoi,
              defaultEyeY: preset.demoEyeCenterY,
            })
          : IDENTITY_ALIGNMENT;

        const eyeBand = this.aligner.getBlinkEyeBand({
          baseImg,
          blinkImg,
          roi: bundle.mouthRoi,
          defaultEyeY: preset.demoEyeCenterY,
          alignment: blinkAlign,
        });

        const patchLeft = Math.max(0, eyeBand.cx - eyeBand.width / 2);
        const patchTop = Math.max(0, eyeBand.cy - eyeBand.height / 2);
        const patchW = Math.min(CANONICAL_SIZE - patchLeft, eyeBand.width);
        const patchH = Math.min(CANONICAL_SIZE - patchTop, eyeBand.height);
        const bw = Math.max(16, Math.round(patchW * STAGE_SCALE));
        const bh = Math.max(16, Math.round(patchH * STAGE_SCALE));

        if (this.blinkPatchCanvas.width !== bw || this.blinkPatchCanvas.height !== bh) {
          this.blinkPatchCanvas.width = bw;
          this.blinkPatchCanvas.height = bh;
        }

        const bCtx = this.blinkPatchCtx;
        bCtx.setTransform(1, 0, 0, 1, 0, 0);
        bCtx.clearRect(0, 0, bw, bh);
        bCtx.imageSmoothingEnabled = true;
        bCtx.imageSmoothingQuality = 'high';

        // Draw rigidly aligned BLINK image strictly inside the tight eye-band buffer
        bCtx.save();
        bCtx.scale(STAGE_SCALE, STAGE_SCALE);
        bCtx.translate(-patchLeft, -patchTop);
        if (blinkAlign.applied) {
          const invScale = 1 / (blinkAlign.scale || 1);
          bCtx.translate(blinkAlign.pivotX + blinkAlign.dx, blinkAlign.pivotY + blinkAlign.dy);
          bCtx.rotate(blinkAlign.angleRad);
          bCtx.scale(invScale, invScale);
          bCtx.translate(-blinkAlign.pivotX, -blinkAlign.pivotY);
        }
        bCtx.drawImage(blinkImg, 0, 0, CANONICAL_SIZE, CANONICAL_SIZE);
        bCtx.restore();

        // Feather mask strictly over the two eyes so forehead, hair, ears & background stay 100% frozen
        const eyeMask = this.ensureEyeFeatherMask(bw, bh);
        bCtx.save();
        bCtx.globalCompositeOperation = 'destination-in';
        bCtx.drawImage(eyeMask, 0, 0);
        bCtx.restore();

        sCtx.save();
        sCtx.globalAlpha = Math.min(1, blinkAmount);
        sCtx.drawImage(
          this.blinkPatchCanvas,
          patchLeft,
          patchTop + stageBreathY,
          patchW,
          patchH
        );
        sCtx.restore();
      } else {
        this.drawProceduralBlink(sCtx, preset, blinkAmount, stageBreathY);
      }
    }

    // 3. Determine whether we have uploaded visemes or are rendering Demo / Hybrid procedural mouth
    const roi = useDemoMode ? preset.defaultMouthRoi : bundle.mouthRoi;
    const landmarks = useDemoMode ? preset.defaultLipLandmarks : bundle.lipLandmarks;
    const uploadedCount = activeVisemes.filter((v) =>
      Boolean(this.resolveVisemeFrame(images, v.id, articulationIntensity))
    ).length;

    const nonRestWeight = activeVisemes.reduce(
      (sum, entry) => sum + (entry.id === 'V00' ? 0 : entry.weight),
      0
    );
    const livingPatchAlpha = usingLivingVideo ? Math.min(1, nonRestWeight * 3.2) : 1;

    let engineMode: 'uploaded' | 'demo' | 'hybrid' = 'demo';

    if (usingLivingVideo && nonRestWeight < 0.015) {
      // Idle / listening / pause: show 100% untouched real living video face & closed lips
      engineMode = uploadedCount > 0 ? 'uploaded' : 'hybrid';
    } else if (!useDemoMode && uploadedCount > 0) {
      engineMode = uploadedCount === activeVisemes.length ? 'uploaded' : 'hybrid';
      this.renderUploadedMouthRoi({
        stageCtx: sCtx,
        roi,
        landmarks,
        images,
        activeVisemes,
        breathingOffsetPx: stageBreathY,
        preset,
        blendMode,
        warpStrength,
        articulationIntensity,
        autoAlignFrames,
        livingTrack,
        livingPatchAlpha,
      });
    } else {
      engineMode = usingLivingVideo ? 'hybrid' : 'demo';
      this.renderProceduralDemoMouthRoi({
        stageCtx: sCtx,
        roi,
        landmarks,
        activeVisemes,
        breathingOffsetPx: stageBreathY,
        preset,
        articulationIntensity,
        livingTrack,
        livingPatchAlpha,
      });
    }

    // Optional ROI alignment frame indicator (tracks live head pose in Living Video mode)
    if (showRoiOverlay) {
      sCtx.save();
      if (livingTrack) {
        const s = livingTrack.scale ?? 1;
        sCtx.translate(livingTrack.pivotX, livingTrack.pivotY);
        sCtx.scale(s, s);
        sCtx.rotate(-livingTrack.angleRad);
        sCtx.translate(-livingTrack.pivotX - livingTrack.dx, -livingTrack.pivotY - livingTrack.dy);
      }
      sCtx.strokeStyle = 'rgba(14, 165, 233, 0.75)';
      sCtx.lineWidth = 1.5;
      sCtx.setLineDash([5, 4]);
      sCtx.strokeRect(roi.x, roi.y + stageBreathY, roi.width, roi.height);
      sCtx.restore();
    }

    // 4. Composite final 1024x1024 stage onto display canvas with Close-Up zoom
    // (Skip synthetic 2D cardboard sway when Living Video already provides genuine 3D video motion)
    const outCtx = targetCanvas.getContext('2d');
    if (outCtx) {
      const outW = targetCanvas.width;
      const outH = targetCanvas.height;
      outCtx.save();
      outCtx.setTransform(1, 0, 0, 1, 0, 0);
      outCtx.clearRect(0, 0, outW, outH);
      outCtx.fillStyle = '#111722';
      outCtx.fillRect(0, 0, outW, outH);
      outCtx.imageSmoothingEnabled = true;
      outCtx.imageSmoothingQuality = 'high';

      if (!usingLivingVideo && motionPose && motionPose.overscanFactor > 0.001) {
        const scaleToOut = outW / CANONICAL_SIZE;
        // Anchor head sway & breathing around the lower torso / shoulder pivot so shoulders stay grounded
        const pivotX = outW * 0.5;
        const pivotY = outH * 0.9;
        // Safe ~4.8% studio overscan prevents dark canvas edges at peak tilt/sway; relaxes during Close-Up
        const overscan =
          1 + 0.048 * (1 - Math.max(0, Math.min(1, closeUpProgress))) * motionPose.overscanFactor;

        outCtx.translate(
          pivotX + motionPose.offsetX * scaleToOut,
          pivotY + motionPose.offsetY * scaleToOut
        );
        outCtx.rotate((motionPose.rotationDeg * Math.PI) / 180);
        outCtx.scale(motionPose.scaleX * overscan, motionPose.scaleY * overscan);
        outCtx.translate(-pivotX, -pivotY);
      }

      if (closeUpProgress > 0.002) {
        const ease =
          closeUpProgress < 0.5
            ? 2 * closeUpProgress * closeUpProgress
            : 1 - Math.pow(-2 * closeUpProgress + 2, 2) / 2;

        const trackScale = livingTrack ? (livingTrack.scale ?? 1) : 1;
        const targetCropSize = Math.min(
          CANONICAL_SIZE - 16,
          (Math.max(roi.width, roi.height) + 16) * Math.max(0.75, trackScale)
        );
        const baseCx = roi.x + roi.width / 2;
        const baseCy = roi.y + roi.height / 2 + stageBreathY;
        let roiCenterX = baseCx;
        let roiCenterY = baseCy;
        if (livingTrack) {
          const rx = baseCx - livingTrack.pivotX - livingTrack.dx;
          const ry = baseCy - livingTrack.pivotY - livingTrack.dy;
          const cosA = Math.cos(-livingTrack.angleRad);
          const sinA = Math.sin(-livingTrack.angleRad);
          roiCenterX = livingTrack.pivotX + trackScale * (rx * cosA - ry * sinA);
          roiCenterY = livingTrack.pivotY + trackScale * (rx * sinA + ry * cosA);
        }

        const targetSx = Math.max(
          0,
          Math.min(CANONICAL_SIZE - targetCropSize, roiCenterX - targetCropSize / 2)
        );
        const targetSy = Math.max(
          0,
          Math.min(CANONICAL_SIZE - targetCropSize, roiCenterY - targetCropSize / 2)
        );

        const sx = targetSx * ease * STAGE_SCALE;
        const sy = targetSy * ease * STAGE_SCALE;
        const sw = (CANONICAL_SIZE + (targetCropSize - CANONICAL_SIZE) * ease) * STAGE_SCALE;
        const sh = (CANONICAL_SIZE + (targetCropSize - CANONICAL_SIZE) * ease) * STAGE_SCALE;

        outCtx.drawImage(this.stageCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
      } else {
        outCtx.drawImage(this.stageCanvas, 0, 0, STAGE_SIZE, STAGE_SIZE, 0, 0, outW, outH);
      }

      outCtx.restore();
    }

    return engineMode;
  }

  /**
   * Resolves the best loaded image AND its concrete FrameSlotId for a viseme:
   * - In Calm / Natural articulation (<= 0.85), prefers dedicated *_natural key frames
   *   (V02_natural..V10_natural) when uploaded, falling back smoothly to core frames.
   * - In Enunciated articulation (> 0.85), prefers core frames with fallback to *_natural.
   */
  private resolveVisemeFrame(
    images: LoadedImageBank,
    visemeId: VisemeId,
    articulationIntensity: number
  ): {slotId: FrameSlotId; img: HTMLImageElement} | undefined {
    const isLoaded = (img?: HTMLImageElement | null): img is HTMLImageElement =>
      Boolean(img && img.complete && img.naturalWidth > 0);

    const naturalSlot = NATURAL_KEY_VISEME_MAP[visemeId];
    const naturalImg = naturalSlot ? images.frames[naturalSlot] : undefined;
    const coreImg =
      images.frames[visemeId] ??
      (visemeId === 'V00' ? images.baseImage ?? undefined : undefined);

    if (articulationIntensity <= 0.85) {
      if (naturalSlot && isLoaded(naturalImg)) return {slotId: naturalSlot, img: naturalImg};
      if (isLoaded(coreImg)) return {slotId: visemeId, img: coreImg};
      return undefined;
    }

    if (isLoaded(coreImg)) return {slotId: visemeId, img: coreImg};
    if (naturalSlot && isLoaded(naturalImg)) return {slotId: naturalSlot, img: naturalImg};
    return undefined;
  }

  /**
   * Draws an uploaded viseme image into a 2x ROI buffer (`roi.width * STAGE_SCALE` x `roi.height * STAGE_SCALE`),
   * applying rigid alignment (dx, dy, angleRad) and subtle clamped perimeter brightness matching.
   */
  private drawAlignedRoiSource(params: {
    dstCtx: CanvasRenderingContext2D;
    img: HTMLImageElement;
    roi: MouthRoi;
    w: number;
    h: number;
    alpha: number;
    align: FrameAlignmentTransform;
  }): void {
    const {dstCtx, img, roi, w, h, alpha, align} = params;
    const needsBrightness = Math.abs(align.brightnessGain - 1) > 0.012;

    dstCtx.save();
    dstCtx.globalAlpha = alpha;
    if (needsBrightness) {
      dstCtx.filter = `brightness(${align.brightnessGain.toFixed(3)})`;
    }

    if (align.applied) {
      const invScale = 1 / (align.scale || 1);
      dstCtx.scale(STAGE_SCALE, STAGE_SCALE);
      dstCtx.translate(-roi.x, -roi.y);
      dstCtx.translate(align.pivotX + align.dx, align.pivotY + align.dy);
      dstCtx.rotate(align.angleRad);
      dstCtx.scale(invScale, invScale);
      dstCtx.translate(-align.pivotX, -align.pivotY);
      dstCtx.drawImage(img, 0, 0, CANONICAL_SIZE, CANONICAL_SIZE);
    } else {
      const scaleX = img.naturalWidth / CANONICAL_SIZE;
      const scaleY = img.naturalHeight / CANONICAL_SIZE;
      dstCtx.drawImage(
        img,
        roi.x * scaleX,
        roi.y * scaleY,
        roi.width * scaleX,
        roi.height * scaleY,
        0,
        0,
        w,
        h
      );
    }

    dstCtx.restore();
  }

  /**
   * High-Resolution Opaque Mouth ROI Compositor:
   * - Applies automatic rigid head-pose alignment + subtle perimeter tone matching per frame.
   * - Uses exact cumulative Porter-Duff alpha (layer 0 = 1.0, layer i = w[i] / cumW) so the
   *   interior mouth patch is 100% opaque with ZERO closed-mouth base portrait bleed-through.
   * - In 'crisp' / 'snap' modes (or single active viseme), draws directly from the high-res
   *   source image onto the 2x ROI buffer with zero intermediate triangle-warp resampling.
   * - In 'warp' mode, applies piecewise-affine triangle morphing scaled by warpStrength (0..1).
   */
  private renderUploadedMouthRoi(params: {
    stageCtx: CanvasRenderingContext2D;
    roi: MouthRoi;
    landmarks: LipLandmarks;
    images: LoadedImageBank;
    activeVisemes: ActiveVisemeWeight[];
    breathingOffsetPx: number;
    preset: TutorPreset;
    blendMode: MouthBlendMode;
    warpStrength: number;
    articulationIntensity: number;
    autoAlignFrames: boolean;
    livingTrack?: LivingVideoTrackFrame | null;
    livingPatchAlpha?: number;
  }): void {
    const {
      stageCtx,
      roi,
      landmarks,
      images,
      activeVisemes,
      breathingOffsetPx,
      preset,
      blendMode,
      warpStrength,
      articulationIntensity,
      autoAlignFrames,
      livingTrack = null,
      livingPatchAlpha = 1,
    } = params;

    const w = Math.round(roi.width * STAGE_SCALE);
    const h = Math.round(roi.height * STAGE_SCALE);

    if (this.roiCompositeCanvas.width !== w || this.roiCompositeCanvas.height !== h) {
      this.roiCompositeCanvas.width = w;
      this.roiCompositeCanvas.height = h;
      this.roiTempCanvas.width = w;
      this.roiTempCanvas.height = h;
      this.roiCropCanvas.width = w;
      this.roiCropCanvas.height = h;
    }

    const compCtx = this.roiCompositeCtx;
    compCtx.setTransform(1, 0, 0, 1, 0, 0);
    compCtx.clearRect(0, 0, w, h);
    compCtx.imageSmoothingEnabled = true;
    compCtx.imageSmoothingQuality = 'high';

    // Resolve available source images (prefers *_natural key frames in Calm/Natural modes <= 85%)
    const resolved = activeVisemes
      .map((entry) => {
        const hit = this.resolveVisemeFrame(images, entry.id, articulationIntensity);
        if (!hit) return null;
        const align = autoAlignFrames
          ? this.aligner.getAlignment({
              baseImg: images.baseImage,
              frameImg: hit.img,
              slotId: hit.slotId,
              roi,
              defaultEyeY: preset.demoEyeCenterY,
            })
          : IDENTITY_ALIGNMENT;
        return {
          id: entry.id,
          slotId: hit.slotId,
          weight: entry.weight,
          img: hit.img,
          align,
        };
      })
      .filter(
        (
          e
        ): e is {
          id: VisemeId;
          slotId: FrameSlotId;
          weight: number;
          img: HTMLImageElement;
          align: FrameAlignmentTransform;
        } => Boolean(e)
      );

    if (resolved.length === 0) {
      this.renderProceduralDemoMouthRoi({
        stageCtx,
        roi,
        landmarks,
        activeVisemes,
        breathingOffsetPx,
        preset,
        articulationIntensity,
        livingTrack,
        livingPatchAlpha,
      });
      return;
    }

    const totalW = resolved.reduce((sum, r) => sum + r.weight, 0) || 1;
    const normalized = resolved.map((r) => ({...r, weight: r.weight / totalW}));

    const useAffineWarp =
      blendMode === 'warp' && warpStrength > 0.02 && normalized.length > 1;

    if (!useAffineWarp) {
      // Direct high-resolution opaque cumulative blend (zero double-resampling, zero ghosting)
      let cumulativeWeight = 0;
      for (let i = 0; i < normalized.length; i++) {
        const item = normalized[i];
        cumulativeWeight += item.weight;
        const alpha = i === 0 ? 1 : Math.min(1, item.weight / cumulativeWeight);

        this.drawAlignedRoiSource({
          dstCtx: compCtx,
          img: item.img,
          roi,
          w,
          h,
          alpha,
          align: item.align,
        });
      }
    } else {
      // Piecewise-Affine Warp-Then-Blend with exact opaque cumulative alpha
      const perVisemeMeshes = normalized.map((item) =>
        buildMeshVertices(w, h, landmarks, item.id, warpStrength, STAGE_SCALE)
      );
      const targetVertices: Point2D[] = perVisemeMeshes[0].map((_, vIdx) => {
        let x = 0;
        let y = 0;
        for (let i = 0; i < normalized.length; i++) {
          x += perVisemeMeshes[i][vIdx].x * normalized[i].weight;
          y += perVisemeMeshes[i][vIdx].y * normalized[i].weight;
        }
        return {x, y};
      });

      const cropCtx = this.roiCropCtx;
      const tempCtx = this.roiTempCtx;
      cropCtx.imageSmoothingEnabled = true;
      cropCtx.imageSmoothingQuality = 'high';
      tempCtx.imageSmoothingEnabled = true;
      tempCtx.imageSmoothingQuality = 'high';

      let cumulativeWeight = 0;
      for (let i = 0; i < normalized.length; i++) {
        const item = normalized[i];
        const srcVertices = perVisemeMeshes[i];
        cumulativeWeight += item.weight;
        const alpha = i === 0 ? 1 : Math.min(1, item.weight / cumulativeWeight);

        cropCtx.setTransform(1, 0, 0, 1, 0, 0);
        cropCtx.clearRect(0, 0, w, h);
        this.drawAlignedRoiSource({
          dstCtx: cropCtx,
          img: item.img,
          roi,
          w,
          h,
          alpha: 1,
          align: item.align,
        });

        tempCtx.clearRect(0, 0, w, h);
        for (const [i0, i1, i2] of ROI_TRIANGLES) {
          drawAffineTriangle(
            tempCtx,
            this.roiCropCanvas,
            srcVertices[i0],
            srcVertices[i1],
            srcVertices[i2],
            targetVertices[i0],
            targetVertices[i1],
            targetVertices[i2]
          );
        }

        compCtx.save();
        compCtx.globalAlpha = alpha;
        compCtx.drawImage(this.roiTempCanvas, 0, 0);
        compCtx.restore();
      }
    }

    // Apply solid-core outer-rim feathered alpha mask
    const mask = this.ensureFeatherMask(w, h, roi.featherPx * STAGE_SCALE);
    compCtx.save();
    compCtx.globalCompositeOperation = 'destination-in';
    compCtx.drawImage(mask, 0, 0);
    compCtx.restore();

    // Composite feathered high-res mouth ROI onto the stage (dynamically anchored if Living Video is active)
    this.compositeRoiOntoStage({
      stageCtx,
      roi,
      breathingOffsetPx,
      livingTrack,
      livingPatchAlpha,
    });
  }

  /**
   * Composites `roiCompositeCanvas` onto `stageCtx`. When a Living Video Base frame is active,
   * applies the exact inverse of the tracked rigid pose `(dx, dy, angleRad)` and perimeter
   * brightness ratio so the speaking mouth rides smoothly on top of the moving real-video head.
   */
  private compositeRoiOntoStage(params: {
    stageCtx: CanvasRenderingContext2D;
    roi: MouthRoi;
    breathingOffsetPx: number;
    livingTrack: LivingVideoTrackFrame | null;
    livingPatchAlpha: number;
  }): void {
    const {stageCtx, roi, breathingOffsetPx, livingTrack, livingPatchAlpha} = params;
    stageCtx.save();
    if (livingTrack) {
      const s = livingTrack.scale ?? 1;
      stageCtx.globalAlpha = Math.max(0, Math.min(1, livingPatchAlpha));
      stageCtx.translate(livingTrack.pivotX, livingTrack.pivotY);
      stageCtx.scale(s, s);
      stageCtx.rotate(-livingTrack.angleRad);
      stageCtx.translate(-livingTrack.pivotX - livingTrack.dx, -livingTrack.pivotY - livingTrack.dy);
      if (Math.abs(livingTrack.brightnessGain - 1) > 0.012) {
        const invGain = Math.max(0.92, Math.min(1.08, 1 / livingTrack.brightnessGain));
        stageCtx.filter = `brightness(${invGain.toFixed(3)})`;
      }
    }
    stageCtx.drawImage(
      this.roiCompositeCanvas,
      roi.x,
      roi.y + breathingOffsetPx,
      roi.width,
      roi.height
    );
    stageCtx.restore();
  }

  /**
   * Procedural Demo Mode Mouth Rig inside the 200x160 ROI:
   * - At V00 rest (weight = 1), leaves the photorealistic base portrait lips untouched.
   * - As speech visemes activate (V01-V10), blends anatomically shaded lips, teeth,
   *   oral cavity, and tongue tip (especially clear for /f/ /v/ and /θ/ /ð/ close-ups).
   */
  private renderProceduralDemoMouthRoi(params: {
    stageCtx: CanvasRenderingContext2D;
    roi: MouthRoi;
    landmarks: LipLandmarks;
    activeVisemes: ActiveVisemeWeight[];
    breathingOffsetPx: number;
    preset: TutorPreset;
    articulationIntensity: number;
    livingTrack?: LivingVideoTrackFrame | null;
    livingPatchAlpha?: number;
  }): void {
    const {
      stageCtx,
      roi,
      landmarks,
      activeVisemes,
      breathingOffsetPx,
      preset,
      articulationIntensity,
      livingTrack = null,
      livingPatchAlpha = 1,
    } = params;

    // Blend procedural viseme parameters from active weights
    const blended: ProceduralMouthParams = {
      openY: 0,
      widthScale: 0,
      lipPress: 0,
      roundness: 0,
      upperTeeth: 0,
      lowerTeeth: 0,
      teethOnLowerLip: 0,
      tongueTip: 0,
      tongueBack: 0,
      funnel: 0,
    };

    let nonRestWeight = 0;
    for (const {id, weight} of activeVisemes) {
      const p = PROCEDURAL_VISEME_PARAMS[id];
      blended.openY += p.openY * weight;
      blended.widthScale += p.widthScale * weight;
      blended.lipPress += p.lipPress * weight;
      blended.roundness += p.roundness * weight;
      blended.upperTeeth += p.upperTeeth * weight;
      blended.lowerTeeth += p.lowerTeeth * weight;
      blended.teethOnLowerLip += p.teethOnLowerLip * weight;
      blended.tongueTip += p.tongueTip * weight;
      blended.tongueBack += p.tongueBack * weight;
      blended.funnel += p.funnel * weight;
      if (id !== 'V00') {
        nonRestWeight += weight;
      }
    }

    // At pure V00 rest, preserve 100% of the untouched photorealistic base portrait mouth
    if (nonRestWeight < 0.015) return;

    const w = Math.round(roi.width);
    const h = Math.round(roi.height);
    if (this.roiCompositeCanvas.width !== w || this.roiCompositeCanvas.height !== h) {
      this.roiCompositeCanvas.width = w;
      this.roiCompositeCanvas.height = h;
    }

    const ctx = this.roiCompositeCtx;
    ctx.clearRect(0, 0, w, h);

    // Compute mouth geometry anchored to user-editable lip landmarks
    const cx = (landmarks.leftCorner.x + landmarks.rightCorner.x) / 2;
    const cy = (landmarks.leftCorner.y + landmarks.rightCorner.y) / 2;
    const baseHalfW = Math.max(24, (landmarks.rightCorner.x - landmarks.leftCorner.x) / 2);

    // Scale procedural mouth amplitude proportionally to articulationIntensity (0.40..1.00)
    const ampScale = 0.45 + 0.55 * Math.max(0.4, Math.min(1.0, articulationIntensity));
    const scaledWidth = 1 + (blended.widthScale - 1) * ampScale;
    const scaledOpenY = blended.openY * ampScale;
    const scaledFunnel = blended.funnel * ampScale;

    const halfW = baseHalfW * scaledWidth;
    const openTop = Math.max(0, scaledOpenY * 0.28);
    const openBot = Math.max(0, scaledOpenY * 0.72);
    const lipThicknessTop = 6.5 + scaledFunnel * 2.5 - blended.lipPress * 1.4;
    const lipThicknessBot = 8.5 + scaledFunnel * 3.0 - blended.lipPress * 1.8;

    // Subtle skin patch behind the moving jaw/lips so the original closed-mouth seam disappears cleanly
    const patchAlpha = Math.min(0.97, nonRestWeight * 1.25);
    ctx.save();
    ctx.globalAlpha = patchAlpha;
    const skinGrad = ctx.createRadialGradient(
      cx,
      cy + openBot * 0.35,
      halfW * 0.45,
      cx,
      cy + openBot * 0.35,
      baseHalfW * 1.48
    );
    skinGrad.addColorStop(0, preset.demoSkinTone);
    skinGrad.addColorStop(0.62, preset.demoSkinTone);
    skinGrad.addColorStop(1, 'rgba(205, 160, 134, 0)');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.ellipse(
      cx,
      cy + openBot * 0.32,
      baseHalfW * 1.46,
      28 + openBot * 0.95,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Subtle chin depression shadow when jaw drops open
    if (openBot > 3) {
      const chinShadow = ctx.createRadialGradient(
        cx,
        cy + openBot + lipThicknessBot + 10,
        4,
        cx,
        cy + openBot + lipThicknessBot + 10,
        halfW * 0.9
      );
      chinShadow.addColorStop(0, 'rgba(72, 42, 34, 0.28)');
      chinShadow.addColorStop(1, 'rgba(72, 42, 34, 0)');
      ctx.fillStyle = chinShadow;
      ctx.beginPath();
      ctx.ellipse(cx, cy + openBot + lipThicknessBot + 10, halfW * 0.9, 12, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Inner mouth cavity path
    const innerTopY = cy - openTop;
    const innerBotY = cy + openBot;
    const cornerY = cy + (blended.openY > 14 ? 2 : 0) - (blended.widthScale > 1.1 ? 2.5 : 0);

    const drawInnerAperturePath = () => {
      ctx.beginPath();
      if (blended.roundness > 0.65) {
        const rx = halfW * 0.72;
        const ry = Math.max(3.5, (openTop + openBot) * 0.68);
        ctx.ellipse(cx, cy + (openBot - openTop) * 0.3, rx, ry, 0, 0, Math.PI * 2);
      } else {
        ctx.moveTo(cx - halfW * 0.88, cornerY);
        ctx.quadraticCurveTo(cx, innerTopY - 1, cx + halfW * 0.88, cornerY);
        ctx.quadraticCurveTo(cx, innerBotY + 2, cx - halfW * 0.88, cornerY);
        ctx.closePath();
      }
    };

    // Draw oral cavity, teeth, and tongue when mouth is open
    if (blended.openY > 1.2) {
      ctx.save();
      drawInnerAperturePath();
      ctx.clip();

      // Deep shaded oral cavity
      const cavGrad = ctx.createLinearGradient(cx, innerTopY, cx, innerBotY + 6);
      cavGrad.addColorStop(0, '#1c0c10');
      cavGrad.addColorStop(0.55, '#311319');
      cavGrad.addColorStop(1, '#4b1d24');
      ctx.fillStyle = cavGrad;
      ctx.fillRect(cx - halfW - 10, innerTopY - 10, (halfW + 10) * 2, openTop + openBot + 24);

      // Lower back tongue floor (V02, V07, V08)
      if (blended.tongueBack > 0.05) {
        ctx.fillStyle = `rgba(176, 92, 98, ${Math.min(0.95, blended.tongueBack)})`;
        ctx.beginPath();
        ctx.ellipse(
          cx,
          innerBotY + 3,
          halfW * 0.65,
          Math.max(5, openBot * 0.58),
          0,
          Math.PI,
          Math.PI * 2
        );
        ctx.fill();
      }

      // Upper front teeth
      if (blended.upperTeeth > 0.05) {
        const teethH = 5.5 + blended.teethOnLowerLip * 2.5 + blended.upperTeeth * 2.5;
        const teethW = halfW * (blended.roundness > 0.6 ? 0.95 : 1.38);
        ctx.save();
        ctx.globalAlpha = Math.min(1, blended.upperTeeth);
        const teethGrad = ctx.createLinearGradient(cx, innerTopY, cx, innerTopY + teethH);
        teethGrad.addColorStop(0, '#ddd6ce');
        teethGrad.addColorStop(0.45, '#f4f1ec');
        teethGrad.addColorStop(1, '#ece7e0');
        ctx.fillStyle = teethGrad;

        ctx.beginPath();
        ctx.roundRect(cx - teethW / 2, innerTopY - 2, teethW, teethH, [0, 0, 4, 4]);
        ctx.fill();

        // Subtle realistic tooth separations
        ctx.strokeStyle = 'rgba(130, 118, 110, 0.25)';
        ctx.lineWidth = 0.75;
        const toothCount = 6;
        const step = teethW / toothCount;
        for (let t = 1; t < toothCount; t++) {
          const tx = cx - teethW / 2 + step * t;
          ctx.beginPath();
          ctx.moveTo(tx, innerTopY);
          ctx.lineTo(tx, innerTopY + teethH);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Lower front teeth
      if (blended.lowerTeeth > 0.05) {
        const lTeethH = 4 + blended.lowerTeeth * 2.5;
        const lTeethW = halfW * 1.18;
        ctx.save();
        ctx.globalAlpha = Math.min(0.92, blended.lowerTeeth);
        ctx.fillStyle = '#e8e3dc';
        ctx.beginPath();
        ctx.roundRect(cx - lTeethW / 2, innerBotY - lTeethH + 2, lTeethW, lTeethH, [3, 3, 0, 0]);
        ctx.fill();
        ctx.restore();
      }

      // Dental /θ/ /ð/ protruding tongue tip clearly visible between upper and lower teeth!
      if (blended.tongueTip > 0.08) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, blended.tongueTip);
        const tW = halfW * 0.66;
        const tH = 6.5 + blended.tongueTip * 3.5;
        const tY = cy + 2.2;
        const tongueGrad = ctx.createLinearGradient(cx, tY - tH / 2, cx, tY + tH / 2);
        tongueGrad.addColorStop(0, '#d98188');
        tongueGrad.addColorStop(0.5, '#c96f78');
        tongueGrad.addColorStop(1, '#9e4c56');
        ctx.fillStyle = tongueGrad;
        ctx.beginPath();
        ctx.ellipse(cx, tY, tW * 0.55, tH * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();

        // Subtle central tongue crease
        ctx.strokeStyle = 'rgba(110, 42, 52, 0.35)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(cx, tY - tH * 0.3);
        ctx.lineTo(cx, tY + tH * 0.3);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    // Upper lip vermilion contour (with Cupid's bow)
    const upperGrad = ctx.createLinearGradient(
      cx,
      innerTopY - lipThicknessTop,
      cx,
      innerTopY + 3
    );
    upperGrad.addColorStop(0, preset.demoLipTone);
    upperGrad.addColorStop(1, preset.demoLipShadow);
    ctx.fillStyle = upperGrad;

    ctx.beginPath();
    ctx.moveTo(cx - halfW, cornerY);
    ctx.bezierCurveTo(
      cx - halfW * 0.48,
      innerTopY - lipThicknessTop * 1.15,
      cx - halfW * 0.16,
      innerTopY - lipThicknessTop * 1.28,
      cx,
      innerTopY - lipThicknessTop * 0.85
    );
    ctx.bezierCurveTo(
      cx + halfW * 0.16,
      innerTopY - lipThicknessTop * 1.28,
      cx + halfW * 0.48,
      innerTopY - lipThicknessTop * 1.15,
      cx + halfW,
      cornerY
    );
    ctx.quadraticCurveTo(cx, innerTopY + (blended.lipPress * 1.6), cx - halfW, cornerY);
    ctx.closePath();
    ctx.fill();

    // Lower lip vermilion contour (tucked upward under upper teeth for V05 /f/ /v/)
    const lowerOffsetForLabiodental = blended.teethOnLowerLip * 4.5;
    const lowerLipTopY = innerBotY - lowerOffsetForLabiodental;
    const lowerGrad = ctx.createLinearGradient(
      cx,
      lowerLipTopY,
      cx,
      lowerLipTopY + lipThicknessBot + 2
    );
    lowerGrad.addColorStop(0, preset.demoLipShadow);
    lowerGrad.addColorStop(0.38, preset.demoLipTone);
    lowerGrad.addColorStop(1, '#9d625d');
    ctx.fillStyle = lowerGrad;

    ctx.beginPath();
    ctx.moveTo(cx - halfW, cornerY);
    ctx.quadraticCurveTo(cx, lowerLipTopY, cx + halfW, cornerY);
    ctx.bezierCurveTo(
      cx + halfW * 0.55,
      lowerLipTopY + lipThicknessBot * 1.18,
      cx - halfW * 0.55,
      lowerLipTopY + lipThicknessBot * 1.18,
      cx - halfW,
      cornerY
    );
    ctx.closePath();
    ctx.fill();

    // Soft natural specular highlight on lower lip
    ctx.fillStyle = 'rgba(255, 232, 224, 0.22)';
    ctx.beginPath();
    ctx.ellipse(
      cx,
      lowerLipTopY + lipThicknessBot * 0.55,
      halfW * 0.34,
      lipThicknessBot * 0.22,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // For V05 labiodental (/f/ /v/), draw crisp upper teeth edge overlapping the tucked lower lip
    if (blended.teethOnLowerLip > 0.25) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, blended.teethOnLowerLip);
      const fTeethW = halfW * 0.85;
      const fTeethH = 5.2;
      ctx.fillStyle = '#f3efe9';
      ctx.beginPath();
      ctx.roundRect(cx - fTeethW / 2, lowerLipTopY - 2.4, fTeethW, fTeethH, [0, 0, 3, 3]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 62, 58, 0.32)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      ctx.restore();
    }

    // Bilabial /p/ /b/ /m/ pressed lip center line
    if (blended.lipPress > 0.1) {
      ctx.strokeStyle = `rgba(68, 32, 34, ${0.75 * blended.lipPress})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - halfW * 0.92, cornerY);
      ctx.quadraticCurveTo(cx, cy + 1.5, cx + halfW * 0.92, cornerY);
      ctx.stroke();
    }

    ctx.restore();

    // Apply feathered ROI mask so edges blend smoothly into the portrait
    const mask = this.ensureFeatherMask(w, h, roi.featherPx);
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0);
    ctx.restore();

    this.compositeRoiOntoStage({
      stageCtx,
      roi,
      breathingOffsetPx,
      livingTrack,
      livingPatchAlpha,
    });
  }

  private drawProceduralBlink(
    ctx: CanvasRenderingContext2D,
    preset: TutorPreset,
    blinkAmount: number,
    breathingOffsetPx: number
  ): void {
    const eyeY = preset.demoEyeCenterY + breathingOffsetPx;
    const eyePositions = [217, 295];

    ctx.save();
    ctx.globalAlpha = Math.min(0.96, blinkAmount);
    for (const ex of eyePositions) {
      // Soft skin-toned upper eyelid closing downward
      const lidH = 15 * blinkAmount;
      const lidGrad = ctx.createLinearGradient(ex, eyeY - 11, ex, eyeY + 8);
      lidGrad.addColorStop(0, preset.demoSkinTone);
      lidGrad.addColorStop(0.85, '#b68971');
      lidGrad.addColorStop(1, '#5d3e34');
      ctx.fillStyle = lidGrad;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY - 3 + lidH * 0.25, 22, Math.max(4, lidH * 0.68), 0, 0, Math.PI * 2);
      ctx.fill();

      // Gentle lash arc
      ctx.strokeStyle = 'rgba(38, 26, 22, 0.85)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(ex - 19, eyeY + 1);
      ctx.quadraticCurveTo(ex, eyeY + 6 * blinkAmount, ex + 19, eyeY + 1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawLoadingPortraitFallback(
    ctx: CanvasRenderingContext2D,
    preset: TutorPreset
  ): void {
    const grad = ctx.createRadialGradient(256, 200, 40, 256, 256, 300);
    grad.addColorStop(0, '#222d40');
    grad.addColorStop(1, '#111722');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    ctx.fillStyle = '#98a8bf';
    ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Loading ${preset.displayName}...`, 256, 260);
  }
}
