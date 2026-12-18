import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Eye, EyeOff, RotateCcw, Save, Sliders, ZoomIn, ZoomOut} from 'lucide-react';
import {
  FRAME_SLOT_IDS,
  FrameSlotId,
  LipLandmarks,
  MouthRoi,
  TutorBundle,
  TutorPreset,
} from '../types/tutor';
import {VISEME_SPEC_MAP} from '../data/tutorPresets';
import {useLanguage} from '../i18n/LanguageContext';
import {RoiReferenceDiagram} from './RoiReferenceDiagram';

interface RoiLandmarkEditorProps {
  bundle: TutorBundle;
  preset: TutorPreset;
  onUpdateRoi: (roi: MouthRoi) => void;
  onUpdateLandmarks: (landmarks: LipLandmarks) => void;
  onResetAlignment: () => void;
  onSaveToDb: () => void;
  saveFeedback: string | null;
}

type LandmarkKey = keyof LipLandmarks;

interface LandmarkSpec {
  key: LandmarkKey;
  labelEn: string;
  labelZh: string;
  color: string;
  labelDx: number;
  labelDy: number;
}

const LANDMARK_KEYS: LandmarkSpec[] = [
  {key: 'philtrum', labelEn: 'Philtrum', labelZh: '人中', color: '#38bdf8', labelDx: 0, labelDy: -12},
  {key: 'upperLip', labelEn: 'Upper Lip', labelZh: '上唇', color: '#0ea5e9', labelDx: 10, labelDy: -8},
  {key: 'lowerLip', labelEn: 'Lower Lip', labelZh: '下唇', color: '#0ea5e9', labelDx: 10, labelDy: 12},
  {key: 'leftCorner', labelEn: 'Left Corner', labelZh: '左嘴角', color: '#f59e0b', labelDx: -10, labelDy: 0},
  {key: 'rightCorner', labelEn: 'Right Corner', labelZh: '右嘴角', color: '#f59e0b', labelDx: 10, labelDy: 0},
  {key: 'chin', labelEn: 'Chin / Jaw', labelZh: '下巴', color: '#38bdf8', labelDx: 0, labelDy: 14},
];

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

type DragMode =
  | {type: 'none'}
  | {type: 'roi'; offsetX: number; offsetY: number}
  | {type: 'resize'; corner: ResizeCorner; startRoi: MouthRoi; startLandmarks: LipLandmarks}
  | {type: 'landmark'; key: LandmarkKey};

interface ViewportRect {
  x: number;
  y: number;
  size: number;
}

const FULL_VIEWPORT: ViewportRect = {x: 0, y: 0, size: 512};
const CANVAS_INTERNAL_SIZE = 1024;
const MIN_ROI_WIDTH = 40;
const MAX_ROI_WIDTH = 280;
const MIN_ROI_HEIGHT = 30;
const MAX_ROI_HEIGHT = 220;
const MIN_FEATHER_PX = 2;
const MAX_FEATHER_PX = 48;

function scaleLandmarksForRoi(
  prevLandmarks: LipLandmarks,
  prevW: number,
  prevH: number,
  nextW: number,
  nextH: number
): LipLandmarks {
  const sx = prevW > 0 ? nextW / prevW : 1;
  const sy = prevH > 0 ? nextH / prevH : 1;
  const padX = Math.max(2, Math.min(6, Math.floor(nextW * 0.1)));
  const padY = Math.max(2, Math.min(6, Math.floor(nextH * 0.1)));
  const scalePt = (pt: {x: number; y: number}) => ({
    x: Math.round(Math.max(padX, Math.min(nextW - padX, pt.x * sx))),
    y: Math.round(Math.max(padY, Math.min(nextH - padY, pt.y * sy))),
  });
  return {
    leftCorner: scalePt(prevLandmarks.leftCorner),
    rightCorner: scalePt(prevLandmarks.rightCorner),
    upperLip: scalePt(prevLandmarks.upperLip),
    lowerLip: scalePt(prevLandmarks.lowerLip),
    philtrum: scalePt(prevLandmarks.philtrum),
    chin: scalePt(prevLandmarks.chin),
  };
}

function computeRoiZoomViewport(roi: MouthRoi): ViewportRect {
  const maxSide = Math.max(roi.width, roi.height);
  // Keep ~30% breathing room around the blue rectangle so compact mouth boxes zoom deeply and stay sharp
  const viewSize = Math.max(72, Math.min(360, Math.round(maxSide * 1.32)));
  const centerX = roi.x + roi.width / 2;
  const centerY = roi.y + roi.height / 2;
  const vx = Math.max(0, Math.min(512 - viewSize, centerX - viewSize / 2));
  const vy = Math.max(0, Math.min(512 - viewSize, centerY - viewSize / 2));
  return {x: vx, y: vy, size: viewSize};
}

export function RoiLandmarkEditor({
  bundle,
  preset,
  onUpdateRoi,
  onUpdateLandmarks,
  onResetAlignment,
  onSaveToDb,
  saveFeedback,
}: RoiLandmarkEditorProps) {
  const {bi} = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [dragMode, setDragMode] = useState<DragMode>({type: 'none'});
  const [showMesh, setShowMesh] = useState(true);
  const [showExample, setShowExample] = useState(true);
  const [zoomToRoi, setZoomToRoi] = useState(false);
  // Lock zoom camera while actively dragging the blue box so it never fights the cursor
  const [lockedZoomViewport, setLockedZoomViewport] = useState<ViewportRect | null>(null);
  const [onionSlot, setOnionSlot] = useState<FrameSlotId | 'NONE'>('NONE');
  const [onionOpacity, setOnionOpacity] = useState(0.5);
  const [baseImg, setBaseImg] = useState<HTMLImageElement | null>(null);
  const [onionImg, setOnionImg] = useState<HTMLImageElement | null>(null);

  const baseSrc = bundle.basePlateDataUrl || preset.starterPortraitUrl;
  const uploadedSlots = FRAME_SLOT_IDS.filter((id) => Boolean(bundle.frames[id]?.imageDataUrl));

  const activeViewport = useMemo<ViewportRect>(() => {
    if (!zoomToRoi) return FULL_VIEWPORT;
    if (lockedZoomViewport) return lockedZoomViewport;
    return computeRoiZoomViewport(bundle.mouthRoi);
  }, [zoomToRoi, lockedZoomViewport, bundle.mouthRoi]);

  const zoomFactor = 512 / activeViewport.size;

  useEffect(() => {
    const img = new Image();
    img.onload = () => setBaseImg(img);
    img.src = baseSrc;
  }, [baseSrc]);

  useEffect(() => {
    if (onionSlot === 'NONE') {
      setOnionImg(null);
      return;
    }
    const src = bundle.frames[onionSlot]?.imageDataUrl;
    if (!src) {
      setOnionImg(null);
      return;
    }
    const img = new Image();
    img.onload = () => setOnionImg(img);
    img.src = src;
  }, [onionSlot, bundle.frames]);

  // Draw interactive 1024x1024 crisp alignment stage (supports Full Portrait & Zoomed ROI View)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scale = CANVAS_INTERNAL_SIZE / activeViewport.size;
    const toCanvasX = (wx: number) => (wx - activeViewport.x) * scale;
    const toCanvasY = (wy: number) => (wy - activeViewport.y) * scale;

    ctx.clearRect(0, 0, CANVAS_INTERNAL_SIZE, CANVAS_INTERNAL_SIZE);
    ctx.fillStyle = '#111722';
    ctx.fillRect(0, 0, CANVAS_INTERNAL_SIZE, CANVAS_INTERNAL_SIZE);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Draw native-resolution cropped region directly from source image for razor-sharp zoom
    const drawPortraitImage = (img: HTMLImageElement, alpha = 1) => {
      const srcW = img.naturalWidth || 512;
      const srcH = img.naturalHeight || 512;
      const sx = (activeViewport.x / 512) * srcW;
      const sy = (activeViewport.y / 512) * srcH;
      const sw = (activeViewport.size / 512) * srcW;
      const sh = (activeViewport.size / 512) * srcH;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, CANVAS_INTERNAL_SIZE, CANVAS_INTERNAL_SIZE);
      ctx.restore();
    };

    if (baseImg && baseImg.complete) {
      drawPortraitImage(baseImg, 1);
    }

    // Optional onion-skin comparison overlay of an uploaded viseme frame
    if (onionImg && onionImg.complete && onionOpacity > 0) {
      drawPortraitImage(onionImg, onionOpacity);
    }

    const {x, y, width, height, featherPx} = bundle.mouthRoi;
    const lm = bundle.lipLandmarks;

    const rx = toCanvasX(x);
    const ry = toCanvasY(y);
    const rw = width * scale;
    const rh = height * scale;

    // Dim outside ROI lightly so mouth region pops
    ctx.save();
    ctx.fillStyle = 'rgba(11, 15, 23, 0.36)';
    ctx.beginPath();
    ctx.rect(0, 0, CANVAS_INTERNAL_SIZE, CANVAS_INTERNAL_SIZE);
    ctx.rect(rx, ry, rw, rh);
    ctx.fill('evenodd');
    ctx.restore();

    // Feathered ellipse preview inside ROI
    ctx.save();
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.ellipse(
      rx + rw / 2,
      ry + rh / 2,
      Math.max(4, (width / 2 - Math.min(featherPx * 0.5, width * 0.35)) * scale),
      Math.max(4, (height / 2 - Math.min(featherPx * 0.5, height * 0.35)) * scale),
      0,
      0,
      Math.PI * 2
    );
    ctx.stroke();
    ctx.restore();

    // Outer ROI bounding box
    ctx.save();
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 3;
    ctx.strokeRect(rx, ry, rw, rh);

    // Draggable corner resize handles
    const corners: Array<{id: ResizeCorner; cx: number; cy: number}> = [
      {id: 'nw', cx: rx, cy: ry},
      {id: 'ne', cx: rx + rw, cy: ry},
      {id: 'sw', cx: rx, cy: ry + rh},
      {id: 'se', cx: rx + rw, cy: ry + rh},
    ];
    for (const c of corners) {
      const activeCorner = dragMode.type === 'resize' && dragMode.corner === c.id;
      const boxSize = activeCorner ? 16 : 13;
      ctx.fillStyle = activeCorner ? '#38bdf8' : '#0b0f17';
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 3;
      ctx.fillRect(c.cx - boxSize / 2, c.cy - boxSize / 2, boxSize, boxSize);
      ctx.strokeRect(c.cx - boxSize / 2, c.cy - boxSize / 2, boxSize, boxSize);
    }
    ctx.restore();

    // Optional piecewise-affine warp mesh lines
    if (showMesh) {
      const worldPts = [
        {x, y},
        {x: x + width / 2, y},
        {x: x + width, y},
        {x: x + width, y: y + height / 2},
        {x: x + width, y: y + height},
        {x: x + width / 2, y: y + height},
        {x, y: y + height},
        {x, y: y + height / 2},
        {x: x + lm.philtrum.x, y: y + lm.philtrum.y},
        {x: x + lm.leftCorner.x, y: y + lm.leftCorner.y},
        {x: x + lm.upperLip.x, y: y + lm.upperLip.y},
        {x: x + lm.rightCorner.x, y: y + lm.rightCorner.y},
        {x: x + lm.lowerLip.x, y: y + lm.lowerLip.y},
        {x: x + lm.chin.x, y: y + lm.chin.y},
      ];
      const pts = worldPts.map((p) => ({x: toCanvasX(p.x), y: toCanvasY(p.y)}));
      const tris: Array<[number, number, number]> = [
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
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.36)';
      ctx.lineWidth = 1.6;
      for (const [i0, i1, i2] of tris) {
        ctx.beginPath();
        ctx.moveTo(pts[i0].x, pts[i0].y);
        ctx.lineTo(pts[i1].x, pts[i1].y);
        ctx.lineTo(pts[i2].x, pts[i2].y);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Draw draggable 6 lip landmark handles (plus crisp labels when zoomed into ROI)
    const handleRadius = zoomToRoi ? 13 : 11;
    for (const item of LANDMARK_KEYS) {
      const pt = lm[item.key];
      const gx = toCanvasX(x + pt.x);
      const gy = toCanvasY(y + pt.y);
      const isDraggingThis = dragMode.type === 'landmark' && dragMode.key === item.key;

      ctx.save();
      ctx.fillStyle = isDraggingThis ? item.color : '#0b0f17';
      ctx.strokeStyle = item.color;
      ctx.lineWidth = isDraggingThis ? 5 : 4;
      ctx.beginPath();
      ctx.arc(gx, gy, handleRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny inner crosshair dot for pinpoint placement in zoomed view
      if (zoomToRoi) {
        ctx.fillStyle = isDraggingThis ? '#0b0f17' : item.color;
        ctx.beginPath();
        ctx.arc(gx, gy, 2.5, 0, Math.PI * 2);
        ctx.fill();

        const text = bi(item.labelEn, item.labelZh);
        ctx.font = '600 22px "Plus Jakarta Sans", system-ui, sans-serif';
        const metrics = ctx.measureText(text);
        const padX = 10;
        const boxW = metrics.width + padX * 2;
        const boxH = 32;

        let lx = gx;
        let ly = gy;
        if (item.labelDx < 0) {
          lx = gx - handleRadius - 8 - boxW;
          ly = gy - boxH / 2;
        } else if (item.labelDx > 0) {
          lx = gx + handleRadius + 8;
          ly = gy - boxH / 2 + item.labelDy * 1.4;
        } else {
          lx = gx - boxW / 2;
          ly = item.labelDy < 0 ? gy - handleRadius - boxH - 8 : gy + handleRadius + 8;
        }

        // Clamp label inside canvas bounds
        lx = Math.max(8, Math.min(CANVAS_INTERNAL_SIZE - boxW - 8, lx));
        ly = Math.max(8, Math.min(CANVAS_INTERNAL_SIZE - boxH - 8, ly));

        ctx.fillStyle = 'rgba(11, 15, 23, 0.82)';
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(lx, ly, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#E8EEF7';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, lx + padX, ly + boxH / 2);
      }

      ctx.restore();
    }
  }, [
    baseImg,
    onionImg,
    onionOpacity,
    bundle.mouthRoi,
    bundle.lipLandmarks,
    showMesh,
    zoomToRoi,
    activeViewport,
    dragMode,
    bi,
  ]);

  function getWorldCoords(e: React.PointerEvent<HTMLCanvasElement>): {x: number; y: number} {
    const rect = e.currentTarget.getBoundingClientRect();
    const normX = (e.clientX - rect.left) / rect.width;
    const normY = (e.clientY - rect.top) / rect.height;
    return {
      x: activeViewport.x + normX * activeViewport.size,
      y: activeViewport.y + normY * activeViewport.size,
    };
  }

  function applySliderResize(nextWidth: number, nextHeight: number): void {
    const prev = bundle.mouthRoi;
    const clampedW = Math.round(Math.max(MIN_ROI_WIDTH, Math.min(MAX_ROI_WIDTH, nextWidth)));
    const clampedH = Math.round(Math.max(MIN_ROI_HEIGHT, Math.min(MAX_ROI_HEIGHT, nextHeight)));
    // Keep the blue box centered on the mouth as you shrink or grow it with sliders
    const centerX = prev.x + prev.width / 2;
    const centerY = prev.y + prev.height / 2;
    const nextX = Math.round(Math.max(0, Math.min(512 - clampedW, centerX - clampedW / 2)));
    const nextY = Math.round(Math.max(0, Math.min(512 - clampedH, centerY - clampedH / 2)));
    const maxSafeFeather = Math.max(MIN_FEATHER_PX, Math.floor(Math.min(clampedW, clampedH) * 0.45));
    const nextFeather = Math.min(prev.featherPx, maxSafeFeather);

    onUpdateRoi({
      ...prev,
      x: nextX,
      y: nextY,
      width: clampedW,
      height: clampedH,
      featherPx: nextFeather,
    });
    onUpdateLandmarks(
      scaleLandmarksForRoi(bundle.lipLandmarks, prev.width, prev.height, clampedW, clampedH)
    );
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>): void {
    const pt = getWorldCoords(e);
    const {x, y, width, height} = bundle.mouthRoi;

    // 1. Check landmark hit first (scaled cleanly for zoomed-in precision)
    const hitRadius = Math.max(5, 13 / zoomFactor);
    for (const item of LANDMARK_KEYS) {
      const lmPt = bundle.lipLandmarks[item.key];
      const dx = pt.x - (x + lmPt.x);
      const dy = pt.y - (y + lmPt.y);
      if (Math.hypot(dx, dy) <= hitRadius) {
        e.currentTarget.setPointerCapture(e.pointerId);
        if (zoomToRoi) {
          setLockedZoomViewport(activeViewport);
        }
        setDragMode({type: 'landmark', key: item.key});
        return;
      }
    }

    // 2. Check draggable corner resize handles on the blue box
    const cornerHit = Math.max(6, 13 / zoomFactor);
    const cornerCoords: Array<{id: ResizeCorner; cx: number; cy: number}> = [
      {id: 'nw', cx: x, cy: y},
      {id: 'ne', cx: x + width, cy: y},
      {id: 'sw', cx: x, cy: y + height},
      {id: 'se', cx: x + width, cy: y + height},
    ];
    for (const corner of cornerCoords) {
      if (Math.hypot(pt.x - corner.cx, pt.y - corner.cy) <= cornerHit) {
        e.currentTarget.setPointerCapture(e.pointerId);
        if (zoomToRoi) {
          setLockedZoomViewport(activeViewport);
        }
        setDragMode({
          type: 'resize',
          corner: corner.id,
          startRoi: {...bundle.mouthRoi},
          startLandmarks: {
            leftCorner: {...bundle.lipLandmarks.leftCorner},
            rightCorner: {...bundle.lipLandmarks.rightCorner},
            upperLip: {...bundle.lipLandmarks.upperLip},
            lowerLip: {...bundle.lipLandmarks.lowerLip},
            philtrum: {...bundle.lipLandmarks.philtrum},
            chin: {...bundle.lipLandmarks.chin},
          },
        });
        return;
      }
    }

    // 3. Check ROI box drag (move whole rectangle)
    if (pt.x >= x && pt.x <= x + width && pt.y >= y && pt.y <= y + height) {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (zoomToRoi) {
        setLockedZoomViewport(activeViewport);
      }
      setDragMode({type: 'roi', offsetX: pt.x - x, offsetY: pt.y - y});
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (dragMode.type === 'none') return;
    const pt = getWorldCoords(e);
    const roi = bundle.mouthRoi;

    if (dragMode.type === 'roi') {
      const nextX = Math.round(Math.max(0, Math.min(512 - roi.width, pt.x - dragMode.offsetX)));
      const nextY = Math.round(Math.max(0, Math.min(512 - roi.height, pt.y - dragMode.offsetY)));
      onUpdateRoi({...roi, x: nextX, y: nextY});
    } else if (dragMode.type === 'resize') {
      const start = dragMode.startRoi;
      let left = start.x;
      let right = start.x + start.width;
      let top = start.y;
      let bottom = start.y + start.height;

      const clampedPtX = Math.max(0, Math.min(512, pt.x));
      const clampedPtY = Math.max(0, Math.min(512, pt.y));

      if (dragMode.corner === 'nw' || dragMode.corner === 'sw') {
        left = Math.max(right - MAX_ROI_WIDTH, Math.min(right - MIN_ROI_WIDTH, clampedPtX));
      } else {
        right = Math.max(left + MIN_ROI_WIDTH, Math.min(left + MAX_ROI_WIDTH, clampedPtX));
      }

      if (dragMode.corner === 'nw' || dragMode.corner === 'ne') {
        top = Math.max(bottom - MAX_ROI_HEIGHT, Math.min(bottom - MIN_ROI_HEIGHT, clampedPtY));
      } else {
        bottom = Math.max(top + MIN_ROI_HEIGHT, Math.min(top + MAX_ROI_HEIGHT, clampedPtY));
      }

      const nextX = Math.round(left);
      const nextY = Math.round(top);
      const nextW = Math.round(right - left);
      const nextH = Math.round(bottom - top);
      const maxSafeFeather = Math.max(MIN_FEATHER_PX, Math.floor(Math.min(nextW, nextH) * 0.45));

      onUpdateRoi({
        ...roi,
        x: nextX,
        y: nextY,
        width: nextW,
        height: nextH,
        featherPx: Math.min(start.featherPx, maxSafeFeather),
      });
      onUpdateLandmarks(
        scaleLandmarksForRoi(dragMode.startLandmarks, start.width, start.height, nextW, nextH)
      );
    } else if (dragMode.type === 'landmark') {
      const padX = Math.max(2, Math.min(6, Math.floor(roi.width * 0.1)));
      const padY = Math.max(2, Math.min(6, Math.floor(roi.height * 0.1)));
      const localX = Math.round(Math.max(padX, Math.min(roi.width - padX, pt.x - roi.x)));
      const localY = Math.round(Math.max(padY, Math.min(roi.height - padY, pt.y - roi.y)));
      onUpdateLandmarks({
        ...bundle.lipLandmarks,
        [dragMode.key]: {x: localX, y: localY},
      });
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (dragMode.type !== 'none') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
      setDragMode({type: 'none'});
      setLockedZoomViewport(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Visual Example Banner (Collapsible, Open by Default) */}
      <div className="space-y-3">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setShowExample((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[#C8D4E6] transition-colors whitespace-nowrap shrink-0"
          >
            {showExample ? (
              <>
                <EyeOff className="w-3.5 h-3.5 text-[#98A8BF]" />
                {bi('Hide Visual Example', '收起标准图示')}
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5 text-[#0EA5E9]" />
                {bi('Show Visual Example', '查看标准图示')}
              </>
            )}
          </button>
        </div>

        {showExample && <RoiReferenceDiagram tutorId={preset.id} />}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
      {/* Left: Interactive 1024x1024 Alignment Stage with ROI Zoom */}
      <div className="lg:col-span-6 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-[#E8EEF7] font-display">
              {bi('Interactive Mouth ROI & Landmark Stage', '嘴部区域（ROI）与关键点交互标注')}
            </h3>
            <p className="text-xs text-[#98A8BF] mt-0.5">
              {bi(
                'Drag the blue box to move, drag its 4 corners to resize, or drag the blue/yellow dots. Zoom in for pinpoint placement.',
                '拖动蓝色框可移动，拖动四角方块可缩放尺寸，拖动蓝/黄点可微调锚点；点击「放大蓝色框」可高清放大标注。'
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setLockedZoomViewport(null);
                setZoomToRoi((v) => !v);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                zoomToRoi
                  ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0F17]'
                  : 'bg-[#0EA5E9]/15 border-[#0EA5E9]/50 text-[#38BDF8] hover:bg-[#0EA5E9]/25'
              }`}
            >
              {zoomToRoi ? (
                <>
                  <ZoomOut className="w-3.5 h-3.5" />
                  {bi('Full Portrait (1×)', '全图视图 (1×)')}
                </>
              ) : (
                <>
                  <ZoomIn className="w-3.5 h-3.5" />
                  {bi('Zoom Inside Blue Box', '放大蓝色框')}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowMesh((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showMesh
                  ? 'bg-[#0EA5E9]/15 border-[#0EA5E9]/50 text-[#38BDF8]'
                  : 'bg-[#131A26] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
              }`}
            >
              {showMesh ? bi('Hide Mesh', '隐藏网格') : bi('Show Mesh', '显示网格')}
            </button>
          </div>
        </div>

        <div className="relative aspect-square w-full max-w-[512px] mx-auto rounded-xl overflow-hidden border border-[#233045] bg-[#111722]">
          <canvas
            ref={canvasRef}
            width={CANVAS_INTERNAL_SIZE}
            height={CANVAS_INTERNAL_SIZE}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="w-full h-full touch-none cursor-crosshair block"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#98A8BF] font-mono tabular-nums max-w-[512px] mx-auto">
          <span>
            ROI: ({bundle.mouthRoi.x}, {bundle.mouthRoi.y}) · {bundle.mouthRoi.width}×
            {bundle.mouthRoi.height}px
          </span>
          <span>
            {bi('Zoom', '缩放')}: {zoomFactor.toFixed(1)}× · {bi('Feather', '羽化')}:{' '}
            {bundle.mouthRoi.featherPx}px
          </span>
        </div>

        {/* Concise Color Legend for the 6 Landmarks */}
        <div className="max-w-[512px] mx-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#98A8BF] pt-1">
          <span>
            <strong className="text-[#38BDF8]">{bi('Blue dots', '蓝色点')}:</strong>{' '}
            {bi(
              'Philtrum · Upper Lip · Lower Lip · Chin',
              '人中 · 上唇中点 · 下唇中点 · 下巴'
            )}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="text-[#F59E0B]">{bi('Yellow dots', '黄色点')}:</strong>{' '}
            {bi('Left Corner · Right Corner', '左嘴角 · 右嘴角')}
          </span>
        </div>
      </div>

      {/* Right: Numeric Controls, Onion-Skin Verification & Save */}
      <div className="lg:col-span-6 space-y-6">
        <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#E8EEF7] font-display">
              <Sliders className="w-4 h-4 text-[#0EA5E9]" />
              <span>{bi('Mouth ROI Bounding Box & Feathering', '嘴部 ROI 区域框与边缘羽化')}</span>
            </div>
            <button
              type="button"
              onClick={onResetAlignment}
              className="inline-flex items-center gap-1.5 text-xs text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {bi('Reset Default', '恢复默认')}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 block">
              <div className="flex justify-between text-xs">
                <span className="text-[#98A8BF]">{bi('ROI Origin X', 'ROI 水平位置 X')}</span>
                <span className="font-mono tabular-nums text-[#E8EEF7]">{bundle.mouthRoi.x} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={512 - bundle.mouthRoi.width}
                value={bundle.mouthRoi.x}
                onChange={(e) =>
                  onUpdateRoi({...bundle.mouthRoi, x: Number(e.target.value)})
                }
                className="w-full accent-[#0EA5E9]"
              />
            </label>

            <label className="space-y-1.5 block">
              <div className="flex justify-between text-xs">
                <span className="text-[#98A8BF]">{bi('ROI Origin Y', 'ROI 垂直位置 Y')}</span>
                <span className="font-mono tabular-nums text-[#E8EEF7]">{bundle.mouthRoi.y} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={512 - bundle.mouthRoi.height}
                value={bundle.mouthRoi.y}
                onChange={(e) =>
                  onUpdateRoi({...bundle.mouthRoi, y: Number(e.target.value)})
                }
                className="w-full accent-[#0EA5E9]"
              />
            </label>

            <label className="space-y-1.5 block">
              <div className="flex justify-between text-xs">
                <span className="text-[#98A8BF]">{bi('ROI Width', 'ROI 宽度')}</span>
                <span className="font-mono tabular-nums text-[#E8EEF7]">{bundle.mouthRoi.width} px</span>
              </div>
              <input
                type="range"
                min={MIN_ROI_WIDTH}
                max={MAX_ROI_WIDTH}
                value={bundle.mouthRoi.width}
                onChange={(e) => applySliderResize(Number(e.target.value), bundle.mouthRoi.height)}
                className="w-full accent-[#0EA5E9]"
              />
            </label>

            <label className="space-y-1.5 block">
              <div className="flex justify-between text-xs">
                <span className="text-[#98A8BF]">{bi('ROI Height', 'ROI 高度')}</span>
                <span className="font-mono tabular-nums text-[#E8EEF7]">{bundle.mouthRoi.height} px</span>
              </div>
              <input
                type="range"
                min={MIN_ROI_HEIGHT}
                max={MAX_ROI_HEIGHT}
                value={bundle.mouthRoi.height}
                onChange={(e) => applySliderResize(bundle.mouthRoi.width, Number(e.target.value))}
                className="w-full accent-[#0EA5E9]"
              />
            </label>
          </div>

          <label className="space-y-1.5 block pt-1 border-t border-[#1B2536]">
            <div className="flex justify-between text-xs">
              <span className="text-[#98A8BF]">
                {bi('Feathered Alpha Mask Softness', '边缘羽化柔和度')}
              </span>
              <span className="font-mono tabular-nums text-[#E8EEF7]">
                {bundle.mouthRoi.featherPx} px
              </span>
            </div>
            <input
              type="range"
              min={MIN_FEATHER_PX}
              max={MAX_FEATHER_PX}
              value={bundle.mouthRoi.featherPx}
              onChange={(e) =>
                onUpdateRoi({...bundle.mouthRoi, featherPx: Number(e.target.value)})
              }
              className="w-full accent-[#0EA5E9]"
            />
          </label>
        </div>

        {/* Onion-Skin Alignment Inspector */}
        <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h4 className="text-sm font-semibold text-[#E8EEF7] font-display">
                {bi('Onion-Skin Frame Alignment Check', '洋葱皮口型对齐检查')}
              </h4>
              <p className="text-xs text-[#98A8BF] mt-0.5">
                {bi(
                  'Overlay any uploaded viseme on top of the base portrait to verify eyes and nose stay locked.',
                  '将任意已上传的口型图半透明叠加在基础人像上，检查眼睛和鼻子是否完全重合。'
                )}
              </p>
            </div>
          </div>

          {uploadedSlots.length === 0 ? (
            <p className="text-xs text-[#6C7C94] py-2">
              {bi(
                'Upload one or more viseme frames first to inspect pixel alignment here.',
                '请先上传至少一张口型图片或从短视频提取帧，然后在此检查对齐效果。'
              )}
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setOnionSlot('NONE')}
                  className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    onionSlot === 'NONE'
                      ? 'bg-[#0EA5E9] border-[#0EA5E9] text-[#0B0F17] font-semibold'
                      : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                  }`}
                >
                  {bi('Off', '关闭')}
                </button>
                {uploadedSlots.map((slotId) => (
                  <button
                    key={slotId}
                    type="button"
                    onClick={() => setOnionSlot(slotId)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                      onionSlot === slotId
                        ? 'bg-[#F59E0B] border-[#F59E0B] text-[#0B0F17] font-semibold'
                        : 'bg-[#0B0F17] border-[#233045] text-[#98A8BF] hover:text-[#E8EEF7]'
                    }`}
                  >
                    {slotId}
                  </button>
                ))}
              </div>

              {onionSlot !== 'NONE' && (
                <label className="space-y-1.5 block">
                  <div className="flex justify-between text-xs">
                    <span className="text-[#98A8BF]">
                      {bi('Overlay Opacity', '叠加透明度')} · {VISEME_SPEC_MAP[onionSlot].name}
                    </span>
                    <span className="font-mono tabular-nums text-[#F59E0B]">
                      {Math.round(onionOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(onionOpacity * 100)}
                    onChange={(e) => setOnionOpacity(Number(e.target.value) / 100)}
                    className="w-full accent-[#F59E0B]"
                  />
                </label>
              )}
            </div>
          )}
        </div>

        {/* Save Action */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <div className="text-xs text-[#98A8BF]">
            {saveFeedback ? (
              <span className="text-[#10B981] font-medium">{saveFeedback}</span>
            ) : (
              <span>
                {bi(
                  'Changes auto-save locally to browser IndexedDB for instant offline Live Tutor playback.',
                  '所有调整会自动保存到本地浏览器 IndexedDB，供实时数字人离线播放。'
                )}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onSaveToDb}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] transition-colors whitespace-nowrap shrink-0"
          >
            <Save className="w-4 h-4" />
            {bi('Save Character Bundle', '保存角色配置')}
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
