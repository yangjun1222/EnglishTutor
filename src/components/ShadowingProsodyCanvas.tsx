import React, {useEffect, useRef} from 'react';
import {Play, RotateCcw, Sparkles, Volume2} from 'lucide-react';
import {
  PROSODY_BINS,
  ProsodyScoreResult,
  ProsodyTrack,
} from '../engine/prosodyAnalyzer';
import {useLanguage} from '../i18n/LanguageContext';

export interface LiveTraceSample {
  progress: number; // 0..1 across recording window
  energy: number; // 0..1
  pitchSt: number | null; // -7..+7 relative semitones
}

interface ShadowingProsodyCanvasProps {
  chunkText: string;
  teacherTrack: ProsodyTrack | null;
  learnerTrack: ProsodyTrack | null;
  scoreResult: ProsodyScoreResult | null;
  isTeacherSpeaking: boolean;
  isRecordingShadow: boolean;
  liveTraceRef: React.MutableRefObject<LiveTraceSample[]>;
  liveMicLevel: number;
  learnerAudioUrl: string | null;
  onReplayTeacher: () => void;
  onRetryShadow: () => void;
}

function diffToColor(diff: number, alpha = 1): string {
  if (diff < 0.34) {
    return `rgba(16, 185, 129, ${alpha})`; // Emerald match
  }
  if (diff < 0.62) {
    return `rgba(245, 158, 11, ${alpha})`; // Amber mild drift
  }
  return `rgba(244, 63, 94, ${alpha})`; // Coral mismatch
}

function gradeBadgeStyle(grade: 'S' | 'A' | 'B' | 'C'): string {
  switch (grade) {
    case 'S':
      return 'bg-[#10B981]/20 border-[#10B981]/55 text-[#34D399]';
    case 'A':
      return 'bg-[#0EA5E9]/20 border-[#0EA5E9]/55 text-[#38BDF8]';
    case 'B':
      return 'bg-[#F59E0B]/20 border-[#F59E0B]/55 text-[#FBBF24]';
    default:
      return 'bg-[#F43F5E]/20 border-[#F43F5E]/50 text-[#FDA4AF]';
  }
}

export function ShadowingProsodyCanvas({
  chunkText,
  teacherTrack,
  learnerTrack,
  scoreResult,
  isTeacherSpeaking,
  isRecordingShadow,
  liveTraceRef,
  liveMicLevel,
  learnerAudioUrl,
  onReplayTeacher,
  onRetryShadow,
}: ShadowingProsodyCanvasProps) {
  const {bi} = useLanguage();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const teacherStartRef = useRef<number>(0);
  const scoreRevealStartRef = useRef<number>(0);
  const learnerAudioElRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (isTeacherSpeaking) {
      teacherStartRef.current = performance.now();
    }
  }, [isTeacherSpeaking]);

  useEffect(() => {
    if (scoreResult && !scoreResult.tooQuiet) {
      scoreRevealStartRef.current = performance.now();
    }
  }, [scoreResult]);

  // Stop local learner playback if URL changes or unmounts
  useEffect(() => {
    return () => {
      if (learnerAudioElRef.current) {
        learnerAudioElRef.current.pause();
        learnerAudioElRef.current = null;
      }
    };
  }, [learnerAudioUrl]);

  const handlePlayLearnerRecording = () => {
    if (!learnerAudioUrl) return;
    if (learnerAudioElRef.current) {
      learnerAudioElRef.current.pause();
    }
    const audio = new Audio(learnerAudioUrl);
    learnerAudioElRef.current = audio;
    void audio.play().catch(() => {
      // Ignore autoplay blocks
    });
  };

  // Dynamic 60 FPS studio Canvas loop (teacher reference, live trace, animated difference ribbon & rhythm pulses)
  useEffect(() => {
    let rafId = 0;

    const render = (now: number) => {
      rafId = requestAnimationFrame(render);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 640;
      const cssH = canvas.clientHeight || 200;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const W = cssW;
      const H = cssH;
      const padL = 36;
      const padR = 14;
      const padT = 24;
      const plotW = Math.max(100, W - padL - padR);

      // Split canvas into top Intonation Melody (62%) and bottom Rhythm Pulse (32%)
      const pitchTop = padT;
      const pitchH = Math.round((H - padT - 12) * 0.62);
      const pitchMidY = pitchTop + pitchH * 0.5;
      const rhythmTop = pitchTop + pitchH + 10;
      const rhythmH = Math.max(36, H - rhythmTop - 10);
      const rhythmMidY = rhythmTop + rhythmH * 0.5;

      // Clear studio dark background
      ctx.fillStyle = '#090D14';
      ctx.fillRect(0, 0, W, H);

      // Subtle pitch guide lines (+4 st, 0 st, -4 st)
      ctx.strokeStyle = 'rgba(35, 48, 69, 0.7)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      const stLevels = [4, 0, -4];
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#5B6B82';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      const stToY = (st: number) => {
        const norm = Math.max(-7, Math.min(7, st)) / 7;
        return pitchMidY - norm * (pitchH * 0.44);
      };

      for (const st of stLevels) {
        const y = stToY(st);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(W - padR, y);
        ctx.stroke();
        ctx.fillText(st > 0 ? `+${st}` : `${st}`, padL - 6, y);
      }
      ctx.setLineDash([]);

      // Word anchors along top header
      const words = chunkText.trim().split(/\s+/).filter(Boolean);
      if (words.length > 0) {
        ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = '#7C8EA6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const maxWords = Math.min(words.length, 10);
        for (let i = 0; i < maxWords; i++) {
          const x = padL + ((i + 0.5) / maxWords) * plotW;
          const label = words[i].replace(/[^\w'-]/g, '').slice(0, 12);
          ctx.fillText(label, x, 6);
        }
      }

      // Rhythm divider baseline
      ctx.strokeStyle = 'rgba(35, 48, 69, 0.9)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, rhythmMidY);
      ctx.lineTo(W - padR, rhythmMidY);
      ctx.stroke();

      ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#5B6B82';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('BEAT', padL - 6, rhythmMidY);

      const binToX = (bin: number) => padL + (bin / (PROSODY_BINS - 1)) * plotW;

      // Helper: build continuous display points from a pitch track (smooth interpolation across tiny gaps)
      const resolvePitchPoints = (track: ProsodyTrack) => {
        const pts: Array<{x: number; y: number; st: number} | null> = [];
        let lastVal = 0;
        let seenAny = false;
        for (let i = 0; i < PROSODY_BINS; i++) {
          const v = track.pitchSt[i];
          if (v !== null) {
            lastVal = v;
            seenAny = true;
            pts.push({x: binToX(i), y: stToY(v), st: v});
          } else if (seenAny && track.energyEnv[i] > 0.22) {
            pts.push({x: binToX(i), y: stToY(lastVal * 0.7), st: lastVal * 0.7});
          } else {
            pts.push(null);
          }
        }
        return pts;
      };

      // Animated reveal progress after scoring (0 -> 1 over 700ms)
      const revealT =
        scoreResult && !scoreResult.tooQuiet
          ? Math.min(1, (now - scoreRevealStartRef.current) / 700)
          : 1;
      const revealBins = Math.floor(revealT * PROSODY_BINS);
      const shimmerPhase = (now / 1000) * 2.4;

      // 1. Draw Teacher Rhythm Bars (upward Sky Blue pulses)
      if (teacherTrack) {
        const barW = Math.max(2, plotW / PROSODY_BINS - 1.5);
        for (let i = 0; i < PROSODY_BINS; i++) {
          const x = binToX(i) - barW * 0.5;
          const e = teacherTrack.energyEnv[i];
          const barH = Math.max(2, e * (rhythmH * 0.45));
          const pulse = isTeacherSpeaking
            ? 0.85 + 0.15 * Math.sin(shimmerPhase * 3 + i * 0.35)
            : 1;
          ctx.fillStyle = `rgba(56, 189, 248, ${0.28 + e * 0.45})`;
          ctx.fillRect(x, rhythmMidY - barH * pulse, barW, barH * pulse);
        }

        // Teacher stress beat diamonds
        for (const peak of teacherTrack.stressPeaks) {
          const px = padL + peak * plotW;
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.moveTo(px, rhythmMidY - rhythmH * 0.48 - 3);
          ctx.lineTo(px + 3.5, rhythmMidY - rhythmH * 0.48);
          ctx.lineTo(px, rhythmMidY - rhythmH * 0.48 + 3);
          ctx.lineTo(px - 3.5, rhythmMidY - rhythmH * 0.48);
          ctx.closePath();
          ctx.fill();
        }
      }

      // 2. Draw Learner Rhythm Bars (downward mirrored bars: Emerald/Amber/Red)
      if (learnerTrack && scoreResult && !scoreResult.tooQuiet) {
        const barW = Math.max(2, plotW / PROSODY_BINS - 1.5);
        for (let i = 0; i < Math.min(PROSODY_BINS, revealBins); i++) {
          const x = binToX(i) - barW * 0.5;
          const e = learnerTrack.energyEnv[i];
          const barH = Math.max(2, e * (rhythmH * 0.45));
          const diff = scoreResult.pointDiffs[i] ?? 0.3;
          ctx.fillStyle = diffToColor(diff, 0.32 + e * 0.55);
          ctx.fillRect(x, rhythmMidY + 1, barW, barH);
        }
      } else if (isRecordingShadow) {
        // Live downward rhythm bars streaming during recording
        const samples = liveTraceRef.current;
        const barW = Math.max(2, plotW / PROSODY_BINS - 1.5);
        for (let s = 0; s < samples.length; s++) {
          const sample = samples[s];
          const sx = padL + sample.progress * plotW;
          const barH = Math.max(2, sample.energy * (rhythmH * 0.46));
          ctx.fillStyle = `rgba(52, 211, 153, ${0.35 + sample.energy * 0.55})`;
          ctx.fillRect(sx - barW * 0.5, rhythmMidY + 1, barW, barH);
        }
      }

      // 3. Draw Difference Aura Ribbon between Teacher & Learner intonation curves
      const tPts = teacherTrack ? resolvePitchPoints(teacherTrack) : [];
      const lPts =
        learnerTrack && scoreResult && !scoreResult.tooQuiet
          ? resolvePitchPoints(learnerTrack)
          : [];

      if (tPts.length > 0 && lPts.length > 0 && scoreResult && !scoreResult.tooQuiet) {
        for (let i = 0; i < Math.min(PROSODY_BINS - 1, revealBins); i++) {
          const t0 = tPts[i];
          const t1 = tPts[i + 1];
          const l0 = lPts[i];
          const l1 = lPts[i + 1];
          if (!t0 || !t1 || !l0 || !l1) continue;

          const diff = scoreResult.pointDiffs[i] ?? 0.3;
          const breath = 0.22 + 0.08 * Math.sin(shimmerPhase - i * 0.2);
          ctx.fillStyle = diffToColor(diff, breath);
          ctx.beginPath();
          ctx.moveTo(t0.x, t0.y);
          ctx.lineTo(t1.x, t1.y);
          ctx.lineTo(l1.x, l1.y);
          ctx.lineTo(l0.x, l0.y);
          ctx.closePath();
          ctx.fill();
        }
      }

      // 4. Draw Teacher Reference Intonation Curve (glowing Sky Blue spline)
      if (teacherTrack && tPts.length > 0) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
        ctx.shadowBlur = isTeacherSpeaking ? 10 : 5;
        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2.6;

        let drawing = false;
        ctx.beginPath();
        for (let i = 0; i < tPts.length; i++) {
          const p = tPts[i];
          if (!p) {
            drawing = false;
            continue;
          }
          if (!drawing) {
            ctx.moveTo(p.x, p.y);
            drawing = true;
          } else {
            ctx.lineTo(p.x, p.y);
          }
        }
        ctx.stroke();

        // Luminous stress anchor beads on Teacher curve
        ctx.shadowBlur = 0;
        for (const peak of teacherTrack.stressPeaks) {
          const idx = Math.max(
            0,
            Math.min(PROSODY_BINS - 1, Math.round(peak * (PROSODY_BINS - 1)))
          );
          const p = tPts[idx];
          if (!p) continue;
          const r = 3.5 + 0.8 * Math.sin(shimmerPhase * 1.5 + idx);
          ctx.fillStyle = '#0B0F17';
          ctx.beginPath();
          ctx.arc(p.x, p.y, r + 1.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#38BDF8';
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Sweeping Playhead Comet while Teacher is modeling
        if (isTeacherSpeaking) {
          const dur = Math.max(900, teacherTrack.durationMs || 1800);
          const prog = Math.min(1, (now - teacherStartRef.current) / dur);
          const cx = padL + prog * plotW;
          const idx = Math.min(
            PROSODY_BINS - 1,
            Math.floor(prog * (PROSODY_BINS - 1))
          );
          const pt = tPts[idx];
          const cy = pt ? pt.y : pitchMidY;

          // Vertical scan beam
          const beamGrad = ctx.createLinearGradient(0, pitchTop, 0, H - 10);
          beamGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
          beamGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.35)');
          beamGrad.addColorStop(1, 'rgba(56, 189, 248, 0.05)');
          ctx.strokeStyle = beamGrad;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(cx, pitchTop);
          ctx.lineTo(cx, H - 10);
          ctx.stroke();

          // Glowing comet head on pitch curve
          ctx.fillStyle = '#E0F2FE';
          ctx.shadowColor = '#38BDF8';
          ctx.shadowBlur = 14;
          ctx.beginPath();
          ctx.arc(cx, cy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }

      // 5. Draw Learner Curve (Either Live Streaming Trace OR Scored Color-Coded Curve)
      if (isRecordingShadow) {
        const samples = liveTraceRef.current;
        if (samples.length > 1) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = '#34D399';
          ctx.shadowColor = 'rgba(52, 211, 153, 0.65)';
          ctx.shadowBlur = 8;
          ctx.lineWidth = 2.8;

          let drawing = false;
          ctx.beginPath();
          let lastX = padL;
          let lastY = pitchMidY;
          for (let i = 0; i < samples.length; i++) {
            const s = samples[i];
            const sx = padL + s.progress * plotW;
            if (s.pitchSt === null) {
              drawing = false;
              continue;
            }
            const sy = stToY(s.pitchSt);
            lastX = sx;
            lastY = sy;
            if (!drawing) {
              ctx.moveTo(sx, sy);
              drawing = true;
            } else {
              ctx.lineTo(sx, sy);
            }
          }
          ctx.stroke();

          // Live glowing emerald pulse dot at recording tip
          const pulseR = 4.5 + liveMicLevel * 5;
          ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
          ctx.beginPath();
          ctx.arc(lastX, lastY, pulseR + 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#34D399';
          ctx.beginPath();
          ctx.arc(lastX, lastY, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      } else if (lPts.length > 0 && scoreResult && !scoreResult.tooQuiet) {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 2.8;

        for (let i = 0; i < Math.min(PROSODY_BINS - 1, revealBins); i++) {
          const p0 = lPts[i];
          const p1 = lPts[i + 1];
          if (!p0 || !p1) continue;
          const diff = scoreResult.pointDiffs[i] ?? 0.3;
          ctx.strokeStyle = diffToColor(diff, 0.95);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.restore();
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [
    chunkText,
    teacherTrack,
    learnerTrack,
    scoreResult,
    isTeacherSpeaking,
    isRecordingShadow,
    liveTraceRef,
    liveMicLevel,
  ]);

  const paceLabel = scoreResult && !scoreResult.tooQuiet
    ? scoreResult.pacingRatio < 0.78
      ? bi('Slightly Fast', '语速偏快')
      : scoreResult.pacingRatio > 1.3
        ? bi('Slightly Slow', '语速偏慢')
        : bi('Pace Matched', '语速吻合')
    : null;

  return (
    <div className="rounded-xl bg-[#0B0F17] border border-[#233045] overflow-hidden">
      {/* Header Legend Strip */}
      <div className="px-3.5 py-2 border-b border-[#1B2536] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-semibold text-[#E8EEF7]">
            {bi('Rhythm & Intonation Radar', '节奏与语调动态对比')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#38BDF8]">
            <span className="w-2.5 h-0.5 bg-[#38BDF8] rounded-full inline-block" />
            {bi('Tutor Curve', '老师曲线')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#34D399]">
            <span className="w-2.5 h-0.5 bg-[#34D399] rounded-full inline-block" />
            {bi('Matched', '贴合')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#F59E0B]">
            <span className="w-2.5 h-0.5 bg-[#F59E0B] rounded-full inline-block" />
            {bi('Drift', '微偏')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#FB7185]">
            <span className="w-2.5 h-0.5 bg-[#F43F5E] rounded-full inline-block" />
            {bi('Off-Pitch', '差异大')}
          </span>
        </div>

        <span className="font-mono text-[10px] text-[#6C7C94] whitespace-nowrap">
          {isRecordingShadow
            ? bi('LIVE MIC TRACE', '实时声波追踪中')
            : teacherTrack?.source === 'audio'
              ? bi('REAL WAV PROSODY', '真实音频声学解析')
              : bi('PHONETIC GUIDE', '标准重音参考线')}
        </span>
      </div>

      {/* Dynamic Animated 60 FPS Canvas */}
      <div className="relative w-full h-[192px]">
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>

      {/* Score Breakdown Card (appears right after a shadowing attempt) */}
      {scoreResult && (
        <div className="p-3.5 border-t border-[#1B2536] bg-[#0E1420] space-y-3">
          {scoreResult.tooQuiet ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#FBBF24]">
              <span>{bi(scoreResult.feedbackEn, scoreResult.feedbackZh)}</span>
              <button
                type="button"
                onClick={onRetryShadow}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#F59E0B]/45 text-[#FBBF24] font-semibold whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                {bi('Try Again', '再测一次')}
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                {/* Overall Score & Grade */}
                <div className="sm:col-span-4 flex items-center gap-3">
                  <div
                    className={`w-12 h-12 rounded-xl border flex flex-col items-center justify-center shrink-0 ${gradeBadgeStyle(
                      scoreResult.grade
                    )}`}
                  >
                    <span className="text-lg font-bold font-mono leading-none">
                      {scoreResult.grade}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#98A8BF]">
                      {bi('Shadowing Score', '跟读综合得分')}
                    </div>
                    <div className="text-xl font-bold font-mono tabular-nums text-[#E8EEF7] leading-tight">
                      {scoreResult.overallScore}
                      <span className="text-xs font-normal text-[#6C7C94] ml-0.5">
                        /100
                      </span>
                    </div>
                  </div>
                </div>

                {/* Rhythm & Intonation Bars */}
                <div className="sm:col-span-8 grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#98A8BF]">
                        {bi('Rhythm & Pace', '节奏与重音')}
                      </span>
                      <span className="font-mono font-semibold text-[#38BDF8] tabular-nums">
                        {scoreResult.rhythmScore}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#131A26] overflow-hidden border border-[#1B2536]">
                      <div
                        className="h-full bg-[#38BDF8] transition-[width] duration-500"
                        style={{width: `${scoreResult.rhythmScore}%`}}
                      />
                    </div>
                    {paceLabel && (
                      <div className="text-[10px] font-mono text-[#6C7C94]">
                        {paceLabel} ({Math.round(scoreResult.pacingRatio * 100)}%)
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#98A8BF]">
                        {bi('Intonation', '语调起伏')}
                      </span>
                      <span className="font-mono font-semibold text-[#34D399] tabular-nums">
                        {scoreResult.intonationScore}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#131A26] overflow-hidden border border-[#1B2536]">
                      <div
                        className="h-full bg-[#10B981] transition-[width] duration-500"
                        style={{width: `${scoreResult.intonationScore}%`}}
                      />
                    </div>
                    <div className="text-[10px] font-mono text-[#6C7C94]">
                      {bi('Pitch-normalized (fair for all voices)', '已做男女声基频归一')}
                    </div>
                  </div>
                </div>
              </div>

              {/* Actionable Coaching Tip + Playback Buttons */}
              <div className="pt-2.5 border-t border-[#1B2536] flex flex-wrap items-center justify-between gap-2.5">
                <p className="text-xs text-[#CBD5E1] flex items-center gap-1.5 min-w-0 flex-1">
                  <Sparkles className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                  <span>{bi(scoreResult.feedbackEn, scoreResult.feedbackZh)}</span>
                </p>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onReplayTeacher}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[11px] font-medium text-[#38BDF8] whitespace-nowrap"
                  >
                    <Volume2 className="w-3 h-3" />
                    {bi('Tutor', '听老师')}
                  </button>
                  {learnerAudioUrl && (
                    <button
                      type="button"
                      onClick={handlePlayLearnerRecording}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[11px] font-medium text-[#34D399] whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      {bi('My Voice', '听我的')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onRetryShadow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/45 text-[11px] font-semibold text-[#34D399] whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {bi('Retry', '再测')}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
