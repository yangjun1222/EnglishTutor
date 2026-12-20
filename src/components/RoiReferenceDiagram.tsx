import React from 'react';
import {TutorId} from '../types/tutor';
import {TUTOR_PRESETS} from '../data/tutorPresets';
import {useLanguage} from '../i18n/LanguageContext';

interface RoiReferenceDiagramProps {
  tutorId: TutorId;
}

interface ExampleSpec {
  // Coordinates in canonical 512x512 portrait space
  roi: {x: number; y: number; width: number; height: number; feather: number};
  zoomCrop: {x: number; y: number; size: number};
  dots: {
    philtrum: {x: number; y: number};
    upperLip: {x: number; y: number};
    lowerLip: {x: number; y: number};
    leftCorner: {x: number; y: number};
    rightCorner: {x: number; y: number};
    chin: {x: number; y: number};
  };
}

const EXAMPLE_SPECS: Record<'female' | 'male', ExampleSpec> = {
  female: {
    roi: {x: 188, y: 236, width: 136, height: 96, feather: 14},
    zoomCrop: {x: 156, y: 186, size: 200},
    dots: {
      philtrum: {x: 257, y: 248},
      upperLip: {x: 257, y: 257},
      lowerLip: {x: 257, y: 276},
      leftCorner: {x: 217, y: 259},
      rightCorner: {x: 296, y: 258},
      chin: {x: 256, y: 313},
    },
  },
  male: {
    roi: {x: 192, y: 208, width: 128, height: 90, feather: 14},
    zoomCrop: {x: 160, y: 160, size: 192},
    dots: {
      philtrum: {x: 256, y: 219},
      upperLip: {x: 256, y: 228},
      lowerLip: {x: 256, y: 243},
      leftCorner: {x: 221, y: 230},
      rightCorner: {x: 290, y: 229},
      chin: {x: 256, y: 281},
    },
  },
};

export function RoiReferenceDiagram({tutorId}: RoiReferenceDiagramProps) {
  const {bi} = useLanguage();
  const preset = TUTOR_PRESETS[tutorId];
  const spec = EXAMPLE_SPECS[preset.gender];

  // Zoomed SVG layout: 580x320 canvas with a 264x264 square zoomed photo centered at x=158, y=28
  const photoX = 158;
  const photoY = 28;
  const photoSize = 264;

  const mapZoomX = (wx: number) =>
    photoX + ((wx - spec.zoomCrop.x) / spec.zoomCrop.size) * photoSize;
  const mapZoomY = (wy: number) =>
    photoY + ((wy - spec.zoomCrop.y) / spec.zoomCrop.size) * photoSize;
  const zoomScale = photoSize / spec.zoomCrop.size;

  const zRoiX = mapZoomX(spec.roi.x);
  const zRoiY = mapZoomY(spec.roi.y);
  const zRoiW = spec.roi.width * zoomScale;
  const zRoiH = spec.roi.height * zoomScale;

  const dPhiltrum = {x: mapZoomX(spec.dots.philtrum.x), y: mapZoomY(spec.dots.philtrum.y)};
  const dUpper = {x: mapZoomX(spec.dots.upperLip.x), y: mapZoomY(spec.dots.upperLip.y)};
  const dLower = {x: mapZoomX(spec.dots.lowerLip.x), y: mapZoomY(spec.dots.lowerLip.y)};
  const dLeft = {x: mapZoomX(spec.dots.leftCorner.x), y: mapZoomY(spec.dots.leftCorner.y)};
  const dRight = {x: mapZoomX(spec.dots.rightCorner.x), y: mapZoomY(spec.dots.rightCorner.y)};
  const dChin = {x: mapZoomX(spec.dots.chin.x), y: mapZoomY(spec.dots.chin.y)};

  // Image placement inside clip rect so the SVG crops the exact zoomCrop region from the 512x512 portrait
  const zoomedImgSize = 512 * zoomScale;
  const zoomedImgX = photoX - spec.zoomCrop.x * zoomScale;
  const zoomedImgY = photoY - spec.zoomCrop.y * zoomScale;

  const clipId = `roi-example-clip-${tutorId}`;

  return (
    <div className="bg-[#131A26] border border-[#233045] rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-[#E8EEF7] font-display">
            {bi(
              'Visual Guide: Ideal Blue Box & 6 Landmark Positions',
              '标准图示参考：理想蓝色框范围与 6 个锚点位置'
            )}
          </h4>
          <p className="text-xs text-[#98A8BF] mt-0.5">
            {bi(
              'Match your blue box and 6 dots to this example—just below the nose, slightly past the chin, and centered on each lip landmark.',
              '请参照下方图示摆放蓝色框和 6 个点位：框顶紧贴鼻底、框底略超下巴，6 个点精准落于人中、嘴角、上下唇与下巴。'
            )}
          </p>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[#38BDF8] whitespace-nowrap">
          {bi('Example ROI', '示例尺寸')}: {spec.roi.width}×{spec.roi.height}px
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        {/* Left: Full Portrait Context showing where the blue box & enlarged area sit */}
        <div className="lg:col-span-4 space-y-2">
          <div className="relative aspect-square w-full max-w-[230px] mx-auto rounded-lg overflow-hidden border border-[#233045] bg-[#0B0F17]">
            <svg viewBox="0 0 512 512" className="w-full h-full block" role="img" aria-label={bi('Full face ideal ROI location', '全脸理想蓝色框位置示意')}>
              <image
                href={preset.starterPortraitUrl}
                x={0}
                y={0}
                width={512}
                height={512}
                preserveAspectRatio="xMidYMid slice"
              />
              {/* Subtle dim outside zoom crop */}
              <path
                d={`M0 0 H512 V512 H0 Z M${spec.zoomCrop.x} ${spec.zoomCrop.y} H${
                  spec.zoomCrop.x + spec.zoomCrop.size
                } V${spec.zoomCrop.y + spec.zoomCrop.size} H${spec.zoomCrop.x} Z`}
                fill="rgba(11, 15, 23, 0.45)"
                fillRule="evenodd"
              />
              {/* Dashed amber frame indicating the zoomed view on the right */}
              <rect
                x={spec.zoomCrop.x}
                y={spec.zoomCrop.y}
                width={spec.zoomCrop.size}
                height={spec.zoomCrop.size}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={3}
                strokeDasharray="10 8"
              />
              {/* Solid blue box */}
              <rect
                x={spec.roi.x}
                y={spec.roi.y}
                width={spec.roi.width}
                height={spec.roi.height}
                fill="none"
                stroke="#0EA5E9"
                strokeWidth={4}
              />
            </svg>
          </div>
          <p className="text-[11px] text-[#98A8BF] text-center">
            {bi(
              '1. Full face: blue box wraps mouth only; amber dashed box = enlarged area',
              '1. 全脸位置：蓝框仅包住嘴部与下巴，黄虚线框即右侧放大区域'
            )}
          </p>
        </div>

        {/* Right: Enlarged Diagram with Exact Callout Lines for Blue Box & All 6 Dots */}
        <div className="lg:col-span-8 space-y-2">
          <div className="w-full rounded-lg overflow-hidden border border-[#233045] bg-[#0B0F17]">
            <svg
              viewBox="0 0 580 320"
              className="w-full h-auto block"
              role="img"
              aria-label={bi(
                'Enlarged ideal mouth ROI and 6 landmark dot positions',
                '放大后的理想蓝色框与 6 个锚点精准位置示意'
              )}
            >
              <defs>
                <clipPath id={clipId}>
                  <rect x={photoX} y={photoY} width={photoSize} height={photoSize} rx={8} />
                </clipPath>
              </defs>

              {/* Background */}
              <rect x={0} y={0} width={580} height={320} fill="#0B0F17" />

              {/* Zoomed portrait crop */}
              <g clipPath={`url(#${clipId})`}>
                <image
                  href={preset.starterPortraitUrl}
                  x={zoomedImgX}
                  y={zoomedImgY}
                  width={zoomedImgSize}
                  height={zoomedImgSize}
                  preserveAspectRatio="xMidYMid slice"
                />
                {/* Dim slightly outside the blue box */}
                <path
                  d={`M${photoX} ${photoY} H${photoX + photoSize} V${photoY + photoSize} H${photoX} Z M${zRoiX} ${zRoiY} H${
                    zRoiX + zRoiW
                  } V${zRoiY + zRoiH} H${zRoiX} Z`}
                  fill="rgba(11, 15, 23, 0.34)"
                  fillRule="evenodd"
                />
                {/* Inner dashed feather ellipse */}
                <ellipse
                  cx={zRoiX + zRoiW / 2}
                  cy={zRoiY + zRoiH / 2}
                  rx={Math.max(8, (spec.roi.width / 2 - spec.roi.feather * 0.5) * zoomScale)}
                  ry={Math.max(8, (spec.roi.height / 2 - spec.roi.feather * 0.5) * zoomScale)}
                  fill="none"
                  stroke="rgba(56, 189, 248, 0.7)"
                  strokeWidth={1.6}
                  strokeDasharray="6 5"
                />
                {/* Outer solid blue ROI box */}
                <rect
                  x={zRoiX}
                  y={zRoiY}
                  width={zRoiW}
                  height={zRoiH}
                  fill="none"
                  stroke="#0EA5E9"
                  strokeWidth={2.5}
                />
                {/* Corner squares */}
                {[
                  [zRoiX, zRoiY],
                  [zRoiX + zRoiW, zRoiY],
                  [zRoiX, zRoiY + zRoiH],
                  [zRoiX + zRoiW, zRoiY + zRoiH],
                ].map(([cx, cy], idx) => (
                  <rect
                    key={idx}
                    x={cx - 4}
                    y={cy - 4}
                    width={8}
                    height={8}
                    fill="#0B0F17"
                    stroke="#0EA5E9"
                    strokeWidth={2}
                  />
                ))}
              </g>

              {/* Border around zoomed portrait crop */}
              <rect
                x={photoX}
                y={photoY}
                width={photoSize}
                height={photoSize}
                rx={8}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={1.5}
                strokeDasharray="6 5"
              />

              {/* Leader Lines (Left Margin -> Box & Left Corner) */}
              {/* 1. Top edge below nose */}
              <polyline
                points={`144,64 ${zRoiX + 18},${zRoiY}`}
                fill="none"
                stroke="#38BDF8"
                strokeWidth={1.25}
              />
              {/* 2. Left Corner (Yellow) */}
              <polyline
                points={`144,132 ${dLeft.x - 6},${dLeft.y}`}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={1.4}
              />
              {/* 3. Feather zone */}
              <polyline
                points={`144,196 ${zRoiX + 18},${zRoiY + zRoiH * 0.62}`}
                fill="none"
                stroke="#38BDF8"
                strokeWidth={1.15}
                strokeDasharray="3 3"
              />
              {/* 4. Bottom edge past chin */}
              <polyline
                points={`144,260 ${zRoiX + 24},${zRoiY + zRoiH}`}
                fill="none"
                stroke="#38BDF8"
                strokeWidth={1.25}
              />

              {/* Leader Lines (Right Margin -> 5 Center/Right Dots) */}
              {/* 1. Philtrum */}
              <polyline
                points={`436,56 ${dPhiltrum.x + 6},${dPhiltrum.y}`}
                fill="none"
                stroke="#38BDF8"
                strokeWidth={1.4}
              />
              {/* 2. Upper Lip */}
              <polyline
                points={`436,112 ${dUpper.x + 6},${dUpper.y}`}
                fill="none"
                stroke="#0EA5E9"
                strokeWidth={1.4}
              />
              {/* 3. Right Corner (Yellow) */}
              <polyline
                points={`436,164 ${dRight.x + 6},${dRight.y}`}
                fill="none"
                stroke="#F59E0B"
                strokeWidth={1.4}
              />
              {/* 4. Lower Lip */}
              <polyline
                points={`436,216 ${dLower.x + 6},${dLower.y}`}
                fill="none"
                stroke="#0EA5E9"
                strokeWidth={1.4}
              />
              {/* 5. Chin / Jaw */}
              <polyline
                points={`436,268 ${dChin.x + 6},${dChin.y}`}
                fill="none"
                stroke="#38BDF8"
                strokeWidth={1.4}
              />

              {/* All 6 Landmark Dots drawn on top of leader lines */}
              {[
                {pt: dPhiltrum, color: '#38BDF8'},
                {pt: dUpper, color: '#0EA5E9'},
                {pt: dLower, color: '#0EA5E9'},
                {pt: dLeft, color: '#F59E0B'},
                {pt: dRight, color: '#F59E0B'},
                {pt: dChin, color: '#38BDF8'},
              ].map((d, idx) => (
                <g key={idx}>
                  <circle
                    cx={d.pt.x}
                    cy={d.pt.y}
                    r={5.5}
                    fill="#0B0F17"
                    stroke={d.color}
                    strokeWidth={2.5}
                  />
                  <circle cx={d.pt.x} cy={d.pt.y} r={1.6} fill={d.color} />
                </g>
              ))}

              {/* Left Margin Labels */}
              {[
                {
                  y: 64,
                  title: bi('Top: Below Nose', '顶边：紧贴鼻底'),
                  sub: bi('Leave nostrils outside', '不要框住鼻孔'),
                  color: '#38BDF8',
                },
                {
                  y: 132,
                  title: bi('Left Corner', '左嘴角（黄点）'),
                  sub: bi('Outer left lip tip', '左侧嘴角端点'),
                  color: '#F59E0B',
                },
                {
                  y: 196,
                  title: bi('Dashed Rim', '虚线羽化区'),
                  sub: bi('Soft skin blend zone', '与皮肤柔和过渡'),
                  color: '#7DD3FC',
                },
                {
                  y: 260,
                  title: bi('Bottom: Past Chin', '底边：略超下巴'),
                  sub: bi('Room for open jaw', '给张嘴留出余量'),
                  color: '#38BDF8',
                },
              ].map((lbl, idx) => (
                <g key={idx}>
                  <rect
                    x={10}
                    y={lbl.y - 20}
                    width={134}
                    height={38}
                    rx={6}
                    fill="#131A26"
                    stroke={lbl.color}
                    strokeWidth={1}
                    strokeOpacity={0.6}
                  />
                  <text
                    x={18}
                    y={lbl.y - 4}
                    fill="#E8EEF7"
                    fontSize={11}
                    fontWeight={600}
                    fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
                  >
                    {lbl.title}
                  </text>
                  <text
                    x={18}
                    y={lbl.y + 11}
                    fill="#98A8BF"
                    fontSize={9.5}
                    fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
                  >
                    {lbl.sub}
                  </text>
                </g>
              ))}

              {/* Right Margin Labels */}
              {[
                {
                  y: 56,
                  title: bi('Philtrum', '人中（蓝点）'),
                  sub: bi('Between nose & lip', '鼻底与上唇中间'),
                  color: '#38BDF8',
                },
                {
                  y: 112,
                  title: bi('Upper Lip', '上唇中点（蓝点）'),
                  sub: bi('Top lip center edge', '上唇中央唇峰'),
                  color: '#0EA5E9',
                },
                {
                  y: 164,
                  title: bi('Right Corner', '右嘴角（黄点）'),
                  sub: bi('Outer right lip tip', '右侧嘴角端点'),
                  color: '#F59E0B',
                },
                {
                  y: 216,
                  title: bi('Lower Lip', '下唇中点（蓝点）'),
                  sub: bi('Bottom lip center', '下唇中央底缘'),
                  color: '#0EA5E9',
                },
                {
                  y: 268,
                  title: bi('Chin / Jaw', '下巴（蓝点）'),
                  sub: bi('Bottom center of chin', '下巴正中底部'),
                  color: '#38BDF8',
                },
              ].map((lbl, idx) => (
                <g key={idx}>
                  <rect
                    x={436}
                    y={lbl.y - 20}
                    width={134}
                    height={38}
                    rx={6}
                    fill="#131A26"
                    stroke={lbl.color}
                    strokeWidth={1}
                    strokeOpacity={0.6}
                  />
                  <text
                    x={444}
                    y={lbl.y - 4}
                    fill="#E8EEF7"
                    fontSize={11}
                    fontWeight={600}
                    fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
                  >
                    {lbl.title}
                  </text>
                  <text
                    x={444}
                    y={lbl.y + 11}
                    fill="#98A8BF"
                    fontSize={9.5}
                    fontFamily="Plus Jakarta Sans, system-ui, sans-serif"
                  >
                    {lbl.sub}
                  </text>
                </g>
              ))}
            </svg>
          </div>
          <p className="text-[11px] text-[#98A8BF] text-center">
            {bi(
              '2. Enlarged view: exact placement of the blue rectangle and all 6 blue/yellow dots',
              '2. 放大示意：蓝色框边界与 6 个蓝/黄锚点的精准位置'
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
