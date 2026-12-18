import {FrameSlotId, MouthRoi} from '../types/tutor';

const CANONICAL_SIZE = 512;
const WORK_SIZE = 256; // 1 work pixel = 2 canonical pixels
const WORK_SCALE = WORK_SIZE / CANONICAL_SIZE; // 0.5

export interface FrameAlignmentTransform {
  /** Horizontal shift in canonical 512px space to align frame onto BASE */
  dx: number;
  /** Vertical shift in canonical 512px space to align frame onto BASE */
  dy: number;
  /** In-plane roll angle in radians to align frame onto BASE */
  angleRad: number;
  /** Uniform scale ratio (frameFace / baseFace); 1.0 when framing matches */
  scale: number;
  /** Rotation pivot in canonical 512px space (upper nose bridge / eye center) */
  pivotX: number;
  pivotY: number;
  /** Gentle clamped brightness multiplier (0.92..1.08) to match BASE ROI perimeter tone */
  brightnessGain: number;
  /** Whether alignment measurably improved rigid-face similarity */
  applied: boolean;
}

export interface DetectedEyeBand {
  /** Center X of the eye region in canonical 512px space */
  cx: number;
  /** Center Y of the eye region in canonical 512px space */
  cy: number;
  /** Width of the feathered eye-only mask in canonical 512px space */
  width: number;
  /** Height of the feathered eye-only mask in canonical 512px space */
  height: number;
  /** Detected automatically from |alignedBlink - base| diff vs fallback geometry */
  autoDetected: boolean;
}

export interface AlignmentStats {
  alignedCount: number;
  maxShiftPx: number;
  blinkEyeAutoDetected: boolean;
}

export const IDENTITY_ALIGNMENT: FrameAlignmentTransform = {
  dx: 0,
  dy: 0,
  angleRad: 0,
  scale: 1,
  pivotX: 256,
  pivotY: 180,
  brightnessGain: 1,
  applied: false,
};

interface GrayImage {
  width: number;
  height: number;
  luma: Float32Array;
  gradX: Float32Array;
  gradY: Float32Array;
}

interface AnchorPoint {
  x: number; // work-grid X
  y: number; // work-grid Y
  luma: number;
  gx: number;
  gy: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function bilinearSample(arr: Float32Array, w: number, h: number, x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) return -1;
  const fx = x - x0;
  const fy = y - y0;
  const i00 = y0 * w + x0;
  const v00 = arr[i00];
  const v10 = arr[i00 + 1];
  const v01 = arr[i00 + w];
  const v11 = arr[i00 + w + 1];
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/**
 * Automatic Rigid Face Registration & Eye-Band Localization Engine:
 * - Aligns every uploaded/extracted viseme and BLINK frame to the locked BASE portrait
 *   using rigid facial anchor features (nose bridge, eyebrows, upper cheeks, eye sockets
 *   for visemes; forehead, nose bridge, cheeks, and chin for BLINK).
 * - Compensates 2D translation (up to ±26px) + subtle in-plane head roll (up to ±3.5°).
 * - Automatically detects the exact eye band of the aligned BLINK frame so blinking
 *   composites ONLY a tight feathered oval over the eyelids (eliminating upper-head jitter).
 * - Computes a subtle clamped brightness gain along the ROI perimeter to remove exposure flicker.
 * - Caches all computations per image reference so 30 FPS rendering has ZERO extra search cost.
 */
export class FaceFrameAligner {
  private workCanvas: HTMLCanvasElement;
  private workCtx: CanvasRenderingContext2D;

  private cachedBaseImg: HTMLImageElement | null = null;
  private cachedBaseGray: GrayImage | null = null;
  private cachedRoiKey = '';

  private alignmentCache = new WeakMap<HTMLImageElement, Map<string, FrameAlignmentTransform>>();
  private eyeBandCache = new WeakMap<HTMLImageElement, Map<string, DetectedEyeBand>>();

  constructor() {
    this.workCanvas = document.createElement('canvas');
    this.workCanvas.width = WORK_SIZE;
    this.workCanvas.height = WORK_SIZE;
    this.workCtx = this.workCanvas.getContext('2d', {willReadFrequently: true})!;
  }

  private extractGray(img: CanvasImageSource): GrayImage {
    const ctx = this.workCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, WORK_SIZE, WORK_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(img, 0, 0, WORK_SIZE, WORK_SIZE);

    const data = ctx.getImageData(0, 0, WORK_SIZE, WORK_SIZE).data;
    const total = WORK_SIZE * WORK_SIZE;
    const luma = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }

    const gradX = new Float32Array(total);
    const gradY = new Float32Array(total);
    for (let y = 1; y < WORK_SIZE - 1; y++) {
      const row = y * WORK_SIZE;
      for (let x = 1; x < WORK_SIZE - 1; x++) {
        const idx = row + x;
        gradX[idx] = (luma[idx + 1] - luma[idx - 1]) * 0.5;
        gradY[idx] = (luma[idx + WORK_SIZE] - luma[idx - WORK_SIZE]) * 0.5;
      }
    }

    return {width: WORK_SIZE, height: WORK_SIZE, luma, gradX, gradY};
  }

  private cachedRefCanvas: CanvasImageSource | null = null;
  private cachedRefGray: GrayImage | null = null;
  private cachedRefAnchors: AnchorPoint[] | null = null;
  private cachedRefRoiKey = '';

  /**
   * One-time wide-range similarity registration (scale + translation + roll) between
   * a reference BASE portrait and a Living Video keyframe (Frame 0).
   * Handles camera zoom differences (0.60x..1.70x) and framing offsets (±60px) so the
   * speaking mouth ROI matches the video face size 1:1.
   */
  estimateSimilarityToReference(params: {
    referenceSource: CanvasImageSource;
    frameSource: CanvasImageSource;
    roi: MouthRoi;
    defaultEyeY: number;
  }): FrameAlignmentTransform {
    const {referenceSource, frameSource, roi, defaultEyeY} = params;

    const faceCenterX = clamp(roi.x + roi.width / 2, 160, 352);
    const estEyeY = clamp(Math.min(defaultEyeY, roi.y - 54), 105, Math.max(115, roi.y - 36));
    const pivotX = faceCenterX;
    const pivotY = clamp(estEyeY + 20, 120, Math.max(130, roi.y - 16));

    const roiKey = `vid|${Math.round(roi.x)},${Math.round(roi.y)},${Math.round(roi.width)},${Math.round(roi.height)}|${Math.round(defaultEyeY)}`;
    if (
      this.cachedRefCanvas !== referenceSource ||
      this.cachedRefRoiKey !== roiKey ||
      !this.cachedRefGray ||
      !this.cachedRefAnchors
    ) {
      this.cachedRefCanvas = referenceSource;
      this.cachedRefRoiKey = roiKey;
      this.cachedRefGray = this.extractGray(referenceSource);
      this.cachedRefAnchors = this.collectRigidAnchors({
        baseGray: this.cachedRefGray,
        roi,
        faceCenterX,
        estEyeY,
        isBlink: true,
      });
    }

    const baseGray = this.cachedRefGray;
    const anchors = this.cachedRefAnchors;
    if (!anchors || anchors.length < 40) {
      return {...IDENTITY_ALIGNMENT, pivotX, pivotY};
    }

    const frameGray = this.extractGray(frameSource);
    const wPivotX = pivotX * WORK_SCALE;
    const wPivotY = pivotY * WORK_SCALE;

    // Subsample anchors during coarse search to keep total calibration ~20-30ms
    const coarseStep = anchors.length > 260 ? 2 : 1;
    const evalError = (
      dxCan: number,
      dyCan: number,
      angleRad: number,
      scale: number,
      step = 1
    ): number => {
      const dxW = dxCan * WORK_SCALE;
      const dyW = dyCan * WORK_SCALE;
      const cosA = Math.cos(-angleRad);
      const sinA = Math.sin(-angleRad);

      let errSum = 0;
      let count = 0;
      let total = 0;
      for (let i = 0; i < anchors.length; i += step) {
        total += 1;
        const a = anchors[i];
        const rx = a.x - wPivotX - dxW;
        const ry = a.y - wPivotY - dyW;
        const sx = wPivotX + scale * (rx * cosA - ry * sinA);
        const sy = wPivotY + scale * (rx * sinA + ry * cosA);

        const fl = bilinearSample(frameGray.luma, WORK_SIZE, WORK_SIZE, sx, sy);
        if (fl < 0) continue;
        const fgx = bilinearSample(frameGray.gradX, WORK_SIZE, WORK_SIZE, sx, sy);
        const fgy = bilinearSample(frameGray.gradY, WORK_SIZE, WORK_SIZE, sx, sy);

        const lDiff = Math.min(30, Math.abs(fl - a.luma));
        const gDiff = Math.min(24, Math.abs(fgx - a.gx) + Math.abs(fgy - a.gy));
        errSum += lDiff * 0.45 + gDiff * 1.15;
        count += 1;
      }

      if (count < total * 0.55) return 1e9;
      return errSum / count;
    };

    const identityErr = evalError(0, 0, 0, 1, 1);

    // Baseline best error at scale = 1.0 so we only change scale if it genuinely wins
    let unitBestErr = identityErr;
    let unitDx = 0;
    let unitDy = 0;
    for (let dy = -48; dy <= 48; dy += 8) {
      for (let dx = -40; dx <= 40; dx += 8) {
        const e = evalError(dx, dy, 0, 1, coarseStep);
        if (e < unitBestErr) {
          unitBestErr = e;
          unitDx = dx;
          unitDy = dy;
        }
      }
    }
    const uDx0 = unitDx;
    const uDy0 = unitDy;
    unitBestErr = evalError(unitDx, unitDy, 0, 1, 1);
    for (let dy = uDy0 - 6; dy <= uDy0 + 6; dy += 2) {
      for (let dx = uDx0 - 6; dx <= uDx0 + 6; dx += 2) {
        const e = evalError(dx, dy, 0, 1, 1);
        if (e < unitBestErr) {
          unitBestErr = e;
          unitDx = dx;
          unitDy = dy;
        }
      }
    }

    // 1. Coarse joint search: scale in [0.62, 1.70] + dx in [-48, 48] + dy in [-56, 56]
    let bestScale = 1;
    let bestDx = unitDx;
    let bestDy = unitDy;
    let bestAngle = 0;
    let bestErr = evalError(unitDx, unitDy, 0, 1, coarseStep);

    for (let sc = 0.62; sc <= 1.705; sc += 0.06) {
      for (let dy = -56; dy <= 56; dy += 8) {
        for (let dx = -48; dx <= 48; dx += 8) {
          const e = evalError(dx, dy, 0, sc, coarseStep);
          if (e < bestErr) {
            bestErr = e;
            bestScale = sc;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
    }

    // 2. Medium joint refinement on full anchors
    const cScale = bestScale;
    const cDx = bestDx;
    const cDy = bestDy;
    bestErr = evalError(bestDx, bestDy, 0, bestScale, 1);

    for (let sc = Math.max(0.58, cScale - 0.06); sc <= Math.min(1.75, cScale + 0.061); sc += 0.015) {
      for (let dy = cDy - 8; dy <= cDy + 8; dy += 2) {
        for (let dx = cDx - 8; dx <= cDx + 8; dx += 2) {
          const e = evalError(dx, dy, 0, sc, 1);
          if (e < bestErr) {
            bestErr = e;
            bestScale = sc;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
    }

    // 3. Roll refinement (±4.0° step 0.4°)
    const degToRad = Math.PI / 180;
    for (let deg = -4.0; deg <= 4.01; deg += 0.4) {
      const rad = deg * degToRad;
      const e = evalError(bestDx, bestDy, rad, bestScale, 1);
      if (e < bestErr) {
        bestErr = e;
        bestAngle = rad;
      }
    }

    // 4. Fine scale + sub-pixel translation refinement
    const mScale = bestScale;
    for (let sc = Math.max(0.58, mScale - 0.02); sc <= Math.min(1.75, mScale + 0.021); sc += 0.005) {
      const e = evalError(bestDx, bestDy, bestAngle, sc, 1);
      if (e < bestErr) {
        bestErr = e;
        bestScale = sc;
      }
    }

    const mDx = bestDx;
    const mDy = bestDy;
    for (let dy = mDy - 2; dy <= mDy + 2.01; dy += 0.5) {
      for (let dx = mDx - 2; dx <= mDx + 2.01; dx += 0.5) {
        const e = evalError(dx, dy, bestAngle, bestScale, 1);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    // Gate scale change so identical-framing videos remain locked at exact 1.0
    const scaleMeaningful =
      Math.abs(bestScale - 1) >= 0.025 && bestErr < unitBestErr * 0.93;

    const finalScale = scaleMeaningful ? clamp(bestScale, 0.58, 1.75) : 1;
    const finalDx = clamp(scaleMeaningful ? bestDx : unitDx, -64, 64);
    const finalDy = clamp(scaleMeaningful ? bestDy : unitDy, -72, 72);
    const finalAngle = clamp(scaleMeaningful ? bestAngle : 0, -5.5 * degToRad, 5.5 * degToRad);

    const brightnessGain = this.estimatePerimeterBrightnessGain({
      baseGray,
      frameGray,
      roi,
      dx: finalDx,
      dy: finalDy,
      angleRad: finalAngle,
      scale: finalScale,
      pivotX,
      pivotY,
    });

    const applied =
      scaleMeaningful ||
      Math.hypot(finalDx, finalDy) >= 0.4 ||
      Math.abs(finalAngle) >= 0.003;

    return {
      dx: finalDx,
      dy: finalDy,
      angleRad: finalAngle,
      scale: finalScale,
      pivotX,
      pivotY,
      brightnessGain,
      applied,
    };
  }

  /**
   * Warm-started rigid face registration for sequential Living Video Base frames.
   * Tracks translation + roll (around an optional calibrated `fixedScale`) while ignoring
   * blinking eyelids so natural video blinks never disturb tracked mouth anchors.
   */
  trackCanvasToReference(params: {
    referenceSource: CanvasImageSource;
    frameSource: CanvasImageSource;
    roi: MouthRoi;
    defaultEyeY: number;
    fixedScale?: number;
    initialGuess?: {dx: number; dy: number; angleRad: number};
  }): FrameAlignmentTransform {
    const {
      referenceSource,
      frameSource,
      roi,
      defaultEyeY,
      fixedScale = 1,
      initialGuess,
    } = params;
    const scale = clamp(fixedScale, 0.58, 1.75);

    const faceCenterX = clamp(roi.x + roi.width / 2, 160, 352);
    const estEyeY = clamp(Math.min(defaultEyeY, roi.y - 54), 105, Math.max(115, roi.y - 36));
    const pivotX = faceCenterX;
    const pivotY = clamp(estEyeY + 20, 120, Math.max(130, roi.y - 16));

    const roiKey = `vid|${Math.round(roi.x)},${Math.round(roi.y)},${Math.round(roi.width)},${Math.round(roi.height)}|${Math.round(defaultEyeY)}`;
    if (
      this.cachedRefCanvas !== referenceSource ||
      this.cachedRefRoiKey !== roiKey ||
      !this.cachedRefGray ||
      !this.cachedRefAnchors
    ) {
      this.cachedRefCanvas = referenceSource;
      this.cachedRefRoiKey = roiKey;
      this.cachedRefGray = this.extractGray(referenceSource);
      // Exclude eyelids (like isBlink=true) so natural blinks in the video don't pull dy;
      // the mouth stays closed in the living loop, giving strong rigid chin/cheek/nose lock.
      this.cachedRefAnchors = this.collectRigidAnchors({
        baseGray: this.cachedRefGray,
        roi,
        faceCenterX,
        estEyeY,
        isBlink: true,
      });
    }

    const baseGray = this.cachedRefGray;
    const anchors = this.cachedRefAnchors;
    if (!anchors || anchors.length < 40) {
      return {...IDENTITY_ALIGNMENT, scale, pivotX, pivotY};
    }

    const frameGray = this.extractGray(frameSource);
    const wPivotX = pivotX * WORK_SCALE;
    const wPivotY = pivotY * WORK_SCALE;

    const evalError = (dxCan: number, dyCan: number, angleRad: number): number => {
      const dxW = dxCan * WORK_SCALE;
      const dyW = dyCan * WORK_SCALE;
      const cosA = Math.cos(-angleRad);
      const sinA = Math.sin(-angleRad);

      let errSum = 0;
      let count = 0;
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        const rx = a.x - wPivotX - dxW;
        const ry = a.y - wPivotY - dyW;
        const sx = wPivotX + scale * (rx * cosA - ry * sinA);
        const sy = wPivotY + scale * (rx * sinA + ry * cosA);

        const fl = bilinearSample(frameGray.luma, WORK_SIZE, WORK_SIZE, sx, sy);
        if (fl < 0) continue;
        const fgx = bilinearSample(frameGray.gradX, WORK_SIZE, WORK_SIZE, sx, sy);
        const fgy = bilinearSample(frameGray.gradY, WORK_SIZE, WORK_SIZE, sx, sy);

        const lDiff = Math.min(30, Math.abs(fl - a.luma));
        const gDiff = Math.min(24, Math.abs(fgx - a.gx) + Math.abs(fgy - a.gy));
        errSum += lDiff * 0.45 + gDiff * 1.15;
        count += 1;
      }

      if (count < anchors.length * 0.55) return 1e9;
      return errSum / count;
    };

    const degToRad = Math.PI / 180;
    const maxShift = Math.abs(scale - 1) > 0.02 ? 72 : 42;
    const seedDx = initialGuess ? clamp(initialGuess.dx, -maxShift, maxShift) : 0;
    const seedDy = initialGuess ? clamp(initialGuess.dy, -maxShift, maxShift) : 0;
    const seedAngle = initialGuess ? clamp(initialGuess.angleRad, -5.5 * degToRad, 5.5 * degToRad) : 0;

    let bestDx = seedDx;
    let bestDy = seedDy;
    let bestAngle = seedAngle;
    let bestErr = evalError(bestDx, bestDy, bestAngle);

    // Also test identity (0,0,0) when scale is near 1.0 in case tracking drifted
    if (Math.abs(scale - 1) < 0.02) {
      const idErr = evalError(0, 0, 0);
      if (idErr < bestErr) {
        bestErr = idErr;
        bestDx = 0;
        bestDy = 0;
        bestAngle = 0;
      }
    }

    // 1. Coarse translation around seed (±16px if warm-started, ±28px on first frame)
    const searchRadius = initialGuess ? 16 : 28;
    const sDx = bestDx;
    const sDy = bestDy;
    for (let dy = sDy - searchRadius; dy <= sDy + searchRadius; dy += 4) {
      for (let dx = sDx - searchRadius; dx <= sDx + searchRadius; dx += 4) {
        const e = evalError(dx, dy, bestAngle);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    // 2. Medium 1px translation refinement
    const cDx = bestDx;
    const cDy = bestDy;
    for (let dy = cDy - 4; dy <= cDy + 4; dy += 1) {
      for (let dx = cDx - 4; dx <= cDx + 4; dx += 1) {
        const e = evalError(dx, dy, bestAngle);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    // 3. Roll search around seed (±2.4° if warm-started, ±4.8° on first frame)
    const angleSpanDeg = initialGuess ? 2.4 : 4.8;
    const baseAngleDeg = bestAngle / degToRad;
    for (let deg = baseAngleDeg - angleSpanDeg; deg <= baseAngleDeg + angleSpanDeg + 0.01; deg += 0.4) {
      const clampedDeg = clamp(deg, -5.5, 5.5);
      const rad = clampedDeg * degToRad;
      const e = evalError(bestDx, bestDy, rad);
      if (e < bestErr) {
        bestErr = e;
        bestAngle = rad;
      }
    }

    // 4. Fine sub-pixel translation (±1.5px step 0.5px) + fine angle (±0.4° step 0.2°)
    const mDx = bestDx;
    const mDy = bestDy;
    for (let dy = mDy - 1.5; dy <= mDy + 1.51; dy += 0.5) {
      for (let dx = mDx - 1.5; dx <= mDx + 1.51; dx += 0.5) {
        const e = evalError(dx, dy, bestAngle);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    const mAngle = bestAngle;
    for (let dDeg = -0.4; dDeg <= 0.41; dDeg += 0.2) {
      const rad = clamp(mAngle + dDeg * degToRad, -5.5 * degToRad, 5.5 * degToRad);
      const e = evalError(bestDx, bestDy, rad);
      if (e < bestErr) {
        bestErr = e;
        bestAngle = rad;
      }
    }

    const finalDx = clamp(bestDx, -maxShift, maxShift);
    const finalDy = clamp(bestDy, -maxShift, maxShift);
    const finalAngle = clamp(bestAngle, -5.5 * degToRad, 5.5 * degToRad);

    const brightnessGain = this.estimatePerimeterBrightnessGain({
      baseGray,
      frameGray,
      roi,
      dx: finalDx,
      dy: finalDy,
      angleRad: finalAngle,
      scale,
      pivotX,
      pivotY,
    });

    return {
      dx: finalDx,
      dy: finalDy,
      angleRad: finalAngle,
      scale,
      pivotX,
      pivotY,
      brightnessGain,
      applied:
        Math.abs(scale - 1) >= 0.015 ||
        Math.hypot(finalDx, finalDy) >= 0.2 ||
        Math.abs(finalAngle) >= 0.002,
    };
  }

  private ensureBaseGray(baseImg: HTMLImageElement, roi: MouthRoi): GrayImage {
    const roiKey = `${Math.round(roi.x)},${Math.round(roi.y)},${Math.round(roi.width)},${Math.round(roi.height)}`;
    if (this.cachedBaseImg !== baseImg || this.cachedRoiKey !== roiKey || !this.cachedBaseGray) {
      this.cachedBaseImg = baseImg;
      this.cachedRoiKey = roiKey;
      this.cachedBaseGray = this.extractGray(baseImg);
    }
    return this.cachedBaseGray;
  }

  private makeCacheKey(slotId: FrameSlotId, roi: MouthRoi, baseSrc: string): string {
    return `${slotId}|${Math.round(roi.x)},${Math.round(roi.y)},${Math.round(roi.width)},${Math.round(roi.height)}|${baseSrc.slice(0, 48)}:${baseSrc.length}`;
  }

  /**
   * Returns (and caches) the rigid alignment transform mapping `frameImg` onto `baseImg`.
   */
  getAlignment(params: {
    baseImg: HTMLImageElement | null;
    frameImg: HTMLImageElement | undefined;
    slotId: FrameSlotId;
    roi: MouthRoi;
    defaultEyeY: number;
  }): FrameAlignmentTransform {
    const {baseImg, frameImg, slotId, roi, defaultEyeY} = params;
    if (
      !baseImg ||
      !frameImg ||
      baseImg === frameImg ||
      !baseImg.complete ||
      !frameImg.complete ||
      baseImg.naturalWidth === 0 ||
      frameImg.naturalWidth === 0
    ) {
      return IDENTITY_ALIGNMENT;
    }

    const cacheKey = this.makeCacheKey(slotId, roi, baseImg.src);
    let slotMap = this.alignmentCache.get(frameImg);
    if (slotMap?.has(cacheKey)) {
      return slotMap.get(cacheKey)!;
    }

    const baseGray = this.ensureBaseGray(baseImg, roi);
    const frameGray = this.extractGray(frameImg);

    const isBlink = slotId === 'BLINK';
    const faceCenterX = clamp(roi.x + roi.width / 2, 160, 352);
    const estEyeY = clamp(Math.min(defaultEyeY, roi.y - 54), 105, Math.max(115, roi.y - 36));
    const pivotX = faceCenterX;
    const pivotY = clamp(estEyeY + 20, 120, Math.max(130, roi.y - 16));

    // Build rigid facial anchor points from BASE (strictly excluding moving mouth or blinking eyelids)
    const anchors = this.collectRigidAnchors({
      baseGray,
      roi,
      faceCenterX,
      estEyeY,
      isBlink,
    });

    if (anchors.length < 40) {
      const fallback = {...IDENTITY_ALIGNMENT, pivotX, pivotY};
      if (!slotMap) {
        slotMap = new Map();
        this.alignmentCache.set(frameImg, slotMap);
      }
      slotMap.set(cacheKey, fallback);
      return fallback;
    }

    const wPivotX = pivotX * WORK_SCALE;
    const wPivotY = pivotY * WORK_SCALE;

    // Evaluate truncated L1 error on gradient + zero-mean luminance (robust to minor blinks/lighting)
    const evalError = (dxCan: number, dyCan: number, angleRad: number, scale = 1): number => {
      const dxW = dxCan * WORK_SCALE;
      const dyW = dyCan * WORK_SCALE;
      const cosA = Math.cos(-angleRad);
      const sinA = Math.sin(-angleRad);

      let errSum = 0;
      let count = 0;
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        // Inverse map from BASE pixel (a.x, a.y) -> FRAME pixel (sx, sy)
        const rx = a.x - wPivotX - dxW;
        const ry = a.y - wPivotY - dyW;
        const sx = wPivotX + scale * (rx * cosA - ry * sinA);
        const sy = wPivotY + scale * (rx * sinA + ry * cosA);

        const fl = bilinearSample(frameGray.luma, WORK_SIZE, WORK_SIZE, sx, sy);
        if (fl < 0) continue;
        const fgx = bilinearSample(frameGray.gradX, WORK_SIZE, WORK_SIZE, sx, sy);
        const fgy = bilinearSample(frameGray.gradY, WORK_SIZE, WORK_SIZE, sx, sy);

        const lDiff = Math.min(30, Math.abs(fl - a.luma));
        const gDiff = Math.min(24, Math.abs(fgx - a.gx) + Math.abs(fgy - a.gy));
        errSum += lDiff * 0.45 + gDiff * 1.15;
        count += 1;
      }

      if (count < anchors.length * 0.6) return 1e9;
      return errSum / count;
    };

    const identityErr = evalError(0, 0, 0, 1);

    // 1. Coarse translation search: ±24 canonical px (step 4px)
    let bestDx = 0;
    let bestDy = 0;
    let bestAngle = 0;
    let bestScale = 1;
    let bestErr = identityErr;

    for (let dy = -24; dy <= 24; dy += 4) {
      for (let dx = -24; dx <= 24; dx += 4) {
        const e = evalError(dx, dy, 0, 1);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    // 2. Medium translation refinement: ±4px (step 1px)
    const cDx = bestDx;
    const cDy = bestDy;
    for (let dy = cDy - 4; dy <= cDy + 4; dy += 1) {
      for (let dx = cDx - 4; dx <= cDx + 4; dx += 1) {
        const e = evalError(dx, dy, 0, 1);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    // 3. In-plane head roll search: ±3.2° (step 0.4°)
    const degToRad = Math.PI / 180;
    for (let deg = -3.2; deg <= 3.21; deg += 0.4) {
      const rad = deg * degToRad;
      const e = evalError(bestDx, bestDy, rad, 1);
      if (e < bestErr) {
        bestErr = e;
        bestAngle = rad;
      }
    }

    // 3b. Gentle scale check (0.82..1.24) to catch AI-edited viseme frames that slightly zoomed in/out
    const unitScaleErr = bestErr;
    let candScale = 1;
    let candScaleErr = unitScaleErr;
    for (let sc = 0.82; sc <= 1.245; sc += 0.02) {
      const e = evalError(bestDx, bestDy, bestAngle, sc);
      if (e < candScaleErr) {
        candScaleErr = e;
        candScale = sc;
      }
    }
    if (Math.abs(candScale - 1) >= 0.025 && candScaleErr < unitScaleErr * 0.94) {
      bestScale = candScale;
      bestErr = candScaleErr;
      // Re-refine scale finely (±0.02 step 0.005)
      const s0 = bestScale;
      for (let sc = Math.max(0.8, s0 - 0.02); sc <= Math.min(1.26, s0 + 0.021); sc += 0.005) {
        const e = evalError(bestDx, bestDy, bestAngle, sc);
        if (e < bestErr) {
          bestErr = e;
          bestScale = sc;
        }
      }
    }

    // 4. Fine sub-pixel translation (±1.5px step 0.5px) + fine angle (±0.4° step 0.2°)
    const mDx = bestDx;
    const mDy = bestDy;
    for (let dy = mDy - 1.5; dy <= mDy + 1.51; dy += 0.5) {
      for (let dx = mDx - 1.5; dx <= mDx + 1.51; dx += 0.5) {
        const e = evalError(dx, dy, bestAngle, bestScale);
        if (e < bestErr) {
          bestErr = e;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    const mAngle = bestAngle;
    for (let dDeg = -0.4; dDeg <= 0.41; dDeg += 0.2) {
      const rad = mAngle + dDeg * degToRad;
      const e = evalError(bestDx, bestDy, rad, bestScale);
      if (e < bestErr) {
        bestErr = e;
        bestAngle = rad;
      }
    }

    // Only apply alignment if it genuinely reduces error (keeps pre-aligned image-edit frames untouched)
    const shiftMag = Math.hypot(bestDx, bestDy);
    const angleDegAbs = Math.abs(bestAngle / degToRad);
    const scaleDelta = Math.abs(bestScale - 1);
    const meaningfulImprovement =
      bestErr < identityErr * 0.94 &&
      (shiftMag >= 0.4 || angleDegAbs >= 0.2 || scaleDelta >= 0.025);

    const finalDx = meaningfulImprovement ? clamp(bestDx, -26, 26) : 0;
    const finalDy = meaningfulImprovement ? clamp(bestDy, -26, 26) : 0;
    const finalAngle = meaningfulImprovement ? clamp(bestAngle, -3.5 * degToRad, 3.5 * degToRad) : 0;
    const finalScale = meaningfulImprovement ? clamp(bestScale, 0.8, 1.26) : 1;

    // 5. Measure subtle brightness gain along the ROI outer skin perimeter
    const brightnessGain = isBlink
      ? 1
      : this.estimatePerimeterBrightnessGain({
          baseGray,
          frameGray,
          roi,
          dx: finalDx,
          dy: finalDy,
          angleRad: finalAngle,
          scale: finalScale,
          pivotX,
          pivotY,
        });

    const result: FrameAlignmentTransform = {
      dx: finalDx,
      dy: finalDy,
      angleRad: finalAngle,
      scale: finalScale,
      pivotX,
      pivotY,
      brightnessGain,
      applied: meaningfulImprovement,
    };

    if (!slotMap) {
      slotMap = new Map();
      this.alignmentCache.set(frameImg, slotMap);
    }
    slotMap.set(cacheKey, result);
    return result;
  }

  /**
   * Automatically locates the exact tight eye band on the aligned BLINK frame
   * by measuring |alignedBlink - base| inside the upper face (so only eyelids change!).
   */
  getBlinkEyeBand(params: {
    baseImg: HTMLImageElement | null;
    blinkImg: HTMLImageElement | undefined;
    roi: MouthRoi;
    defaultEyeY: number;
    alignment: FrameAlignmentTransform;
  }): DetectedEyeBand {
    const {baseImg, blinkImg, roi, defaultEyeY, alignment} = params;
    const faceCenterX = clamp(roi.x + roi.width / 2, 150, 362);
    const fallbackCy = clamp(Math.min(defaultEyeY, roi.y - 52), 110, Math.max(120, roi.y - 34));
    const fallback: DetectedEyeBand = {
      cx: faceCenterX,
      cy: fallbackCy,
      width: clamp(roi.width * 1.15, 130, 175),
      height: 46,
      autoDetected: false,
    };

    if (
      !baseImg ||
      !blinkImg ||
      !baseImg.complete ||
      !blinkImg.complete ||
      baseImg.naturalWidth === 0 ||
      blinkImg.naturalWidth === 0
    ) {
      return fallback;
    }

    const cacheKey = this.makeCacheKey('BLINK', roi, baseImg.src);
    let bandMap = this.eyeBandCache.get(blinkImg);
    if (bandMap?.has(cacheKey)) {
      return bandMap.get(cacheKey)!;
    }

    const baseGray = this.ensureBaseGray(baseImg, roi);
    const blinkGray = this.extractGray(blinkImg);

    const wPivotX = alignment.pivotX * WORK_SCALE;
    const wPivotY = alignment.pivotY * WORK_SCALE;
    const dxW = alignment.dx * WORK_SCALE;
    const dyW = alignment.dy * WORK_SCALE;
    const alignScale = alignment.scale || 1;
    const cosA = Math.cos(-alignment.angleRad);
    const sinA = Math.sin(-alignment.angleRad);

    // Restrict search strictly to the inner face eye zone (never hair/ears/mouth)
    const minX = Math.max(8, Math.round((faceCenterX - 96) * WORK_SCALE));
    const maxX = Math.min(WORK_SIZE - 8, Math.round((faceCenterX + 96) * WORK_SCALE));
    const minY = Math.max(8, Math.round(Math.max(70, roi.y - 148) * WORK_SCALE));
    const maxY = Math.min(WORK_SIZE - 8, Math.round(Math.max(115, roi.y - 24) * WORK_SCALE));

    let weightSum = 0;
    let sumX = 0;
    let sumY = 0;
    const diffs: Array<{x: number; y: number; d: number}> = [];

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const rx = x - wPivotX - dxW;
        const ry = y - wPivotY - dyW;
        const sx = wPivotX + alignScale * (rx * cosA - ry * sinA);
        const sy = wPivotY + alignScale * (rx * sinA + ry * cosA);
        const bl = bilinearSample(blinkGray.luma, WORK_SIZE, WORK_SIZE, sx, sy);
        if (bl < 0) continue;

        const diff = Math.abs(bl - baseGray.luma[y * WORK_SIZE + x]);
        if (diff > 16) {
          const w = diff - 14;
          weightSum += w;
          sumX += x * w;
          sumY += y * w;
          diffs.push({x, y, d: w});
        }
      }
    }

    let result = fallback;
    if (diffs.length >= 20 && weightSum > 180) {
      const meanX = sumX / weightSum;
      const meanY = sumY / weightSum;

      // Measure spread around weighted centroid to tightly wrap both eyes
      let varX = 0;
      let varY = 0;
      for (let i = 0; i < diffs.length; i++) {
        const pt = diffs[i];
        varX += (pt.x - meanX) * (pt.x - meanX) * pt.d;
        varY += (pt.y - meanY) * (pt.y - meanY) * pt.d;
      }
      const stdX = Math.sqrt(varX / weightSum);
      const stdY = Math.sqrt(varY / weightSum);

      const cxCan = clamp(meanX / WORK_SCALE, faceCenterX - 28, faceCenterX + 28);
      const cyCan = clamp(meanY / WORK_SCALE, Math.max(85, roi.y - 135), Math.max(115, roi.y - 28));
      // Tightly wrap both eyes plus a soft feathered margin, never bleeding into forehead hair or ears
      const widthCan = clamp((stdX / WORK_SCALE) * 4.1 + 30, 128, 178);
      const heightCan = clamp((stdY / WORK_SCALE) * 4.4 + 22, 36, 56);

      result = {
        cx: cxCan,
        cy: cyCan,
        width: widthCan,
        height: heightCan,
        autoDetected: true,
      };
    }

    if (!bandMap) {
      bandMap = new Map();
      this.eyeBandCache.set(blinkImg, bandMap);
    }
    bandMap.set(cacheKey, result);
    return result;
  }

  private collectRigidAnchors(params: {
    baseGray: GrayImage;
    roi: MouthRoi;
    faceCenterX: number;
    estEyeY: number;
    isBlink: boolean;
  }): AnchorPoint[] {
    const {baseGray, roi, faceCenterX, estEyeY, isBlink} = params;
    const anchors: AnchorPoint[] = [];

    const minX = Math.max(6, Math.round((faceCenterX - 118) * WORK_SCALE));
    const maxX = Math.min(WORK_SIZE - 6, Math.round((faceCenterX + 118) * WORK_SCALE));
    const minY = Math.max(6, Math.round(64 * WORK_SCALE));
    const maxY = isBlink
      ? Math.min(WORK_SIZE - 6, Math.round(Math.min(440, roi.y + roi.height + 24) * WORK_SCALE))
      : Math.min(WORK_SIZE - 6, Math.round(Math.max(120, roi.y + 4) * WORK_SCALE));

    const eyeExcludeTop = (estEyeY - 28) * WORK_SCALE;
    const eyeExcludeBot = (estEyeY + 26) * WORK_SCALE;
    const mouthExcludeTop = (roi.y - 6) * WORK_SCALE;
    const mouthExcludeBot = (roi.y + roi.height + 8) * WORK_SCALE;
    const mouthExcludeLeft = (roi.x - 6) * WORK_SCALE;
    const mouthExcludeRight = (roi.x + roi.width + 6) * WORK_SCALE;

    const stride = 3;
    for (let y = minY; y <= maxY; y += stride) {
      if (isBlink && y >= eyeExcludeTop && y <= eyeExcludeBot) continue;

      for (let x = minX; x <= maxX; x += stride) {
        if (
          !isBlink &&
          x >= mouthExcludeLeft &&
          x <= mouthExcludeRight &&
          y >= mouthExcludeTop &&
          y <= mouthExcludeBot
        ) {
          continue;
        }

        const idx = y * WORK_SIZE + x;
        const gx = baseGray.gradX[idx];
        const gy = baseGray.gradY[idx];
        const mag = Math.abs(gx) + Math.abs(gy);
        // Prefer textured facial structure (brows, nose bridge, eye contours, cheekbones) over flat backdrop
        if (mag < 2.2) continue;

        anchors.push({
          x,
          y,
          luma: baseGray.luma[idx],
          gx,
          gy,
        });
      }
    }

    // Fallback if portrait is very soft-lit: accept lower-gradient interior pixels
    if (anchors.length < 60) {
      for (let y = minY; y <= maxY; y += 4) {
        if (isBlink && y >= eyeExcludeTop && y <= eyeExcludeBot) continue;
        for (let x = minX; x <= maxX; x += 4) {
          const idx = y * WORK_SIZE + x;
          anchors.push({
            x,
            y,
            luma: baseGray.luma[idx],
            gx: baseGray.gradX[idx],
            gy: baseGray.gradY[idx],
          });
        }
      }
    }

    return anchors;
  }

  private estimatePerimeterBrightnessGain(params: {
    baseGray: GrayImage;
    frameGray: GrayImage;
    roi: MouthRoi;
    dx: number;
    dy: number;
    angleRad: number;
    scale?: number;
    pivotX: number;
    pivotY: number;
  }): number {
    const {baseGray, frameGray, roi, dx, dy, angleRad, scale = 1, pivotX, pivotY} = params;
    const wPivotX = pivotX * WORK_SCALE;
    const wPivotY = pivotY * WORK_SCALE;
    const dxW = dx * WORK_SCALE;
    const dyW = dy * WORK_SCALE;
    const cosA = Math.cos(-angleRad);
    const sinA = Math.sin(-angleRad);

    const cx = (roi.x + roi.width / 2) * WORK_SCALE;
    const cy = (roi.y + roi.height / 2) * WORK_SCALE;
    const rxOuter = (roi.width * 0.44) * WORK_SCALE;
    const ryOuter = (roi.height * 0.44) * WORK_SCALE;

    let baseSum = 0;
    let frameSum = 0;
    let count = 0;

    // Sample 24 points around the elliptical outer skin rim of the mouth ROI
    for (let i = 0; i < 24; i++) {
      const theta = (i / 24) * Math.PI * 2;
      const x = cx + Math.cos(theta) * rxOuter;
      const y = cy + Math.sin(theta) * ryOuter;

      const bl = bilinearSample(baseGray.luma, WORK_SIZE, WORK_SIZE, x, y);
      if (bl < 20) continue;

      const relX = x - wPivotX - dxW;
      const relY = y - wPivotY - dyW;
      const sx = wPivotX + scale * (relX * cosA - relY * sinA);
      const sy = wPivotY + scale * (relX * sinA + relY * cosA);
      const fl = bilinearSample(frameGray.luma, WORK_SIZE, WORK_SIZE, sx, sy);
      if (fl < 20) continue;

      baseSum += bl;
      frameSum += fl;
      count += 1;
    }

    if (count < 10 || frameSum < 100) return 1;
    const rawGain = baseSum / frameSum;
    return clamp(rawGain, 0.92, 1.08);
  }
}
