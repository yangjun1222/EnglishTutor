import {ActiveVisemeWeight, AvatarMotionPose, MotionPreset, VisemeId} from '../types/tutor';

const PRESET_GAINS: Record<MotionPreset, number> = {
  off: 0,
  subtle: 0.55,
  natural: 1.0,
  expressive: 1.55,
};

const VOWEL_ENERGY: Partial<Record<VisemeId, number>> = {
  V02: 1.0, // Open jaw (/ɑː/ /ʌ/ /æ/)
  V03: 0.55, // Spread (/iː/ /ɪ/ /e/)
  V04: 0.75, // Rounded (/uː/ /ʊ/ /ɔː/)
  V07: 0.45, // Half-open mid (/ə/ /ɜː/)
  V08: 0.35, // Velar
  V10: 0.5, // Post-alveolar emphasis
};

/**
 * Local 30 FPS Organic Head & Body Motion Synthesizer:
 * - Asymmetric natural breathing (~0.18 Hz) with subtle torso scale expansion
 * - Non-repeating dual-frequency idle sway & shoulder-pivoted micro-tilt
 * - Critically damped spring-physics speech nods driven by live word & vowel energy
 * - Automatic stabilization (~85% sway/nod damping) during Pronunciation Close-Up
 */
export class AvatarMotionEngine {
  private lastStepMs = 0;
  private currentGain = 1.0;

  // Critically damped spring state for speech-driven head nods
  private nodPos = 0;
  private nodVel = 0;
  private speechTiltPos = 0;
  private speechTiltVel = 0;
  private speechActivity = 0;

  // Word-change impulse tracking
  private lastWord = '';
  private wordCounter = 0;
  private lastImpulseMs = 0;
  private listeningActivity = 0;
  private nextListenNodMs = 0;

  step(params: {
    nowMs: number;
    preset: MotionPreset;
    isPlaying: boolean;
    isListening?: boolean;
    activeVisemes: ActiveVisemeWeight[];
    currentWord: string;
    closeUpProgress: number; // 0 = full portrait, 1 = mouth close-up
  }): AvatarMotionPose {
    const {
      nowMs,
      preset,
      isPlaying,
      isListening = false,
      activeVisemes,
      currentWord,
      closeUpProgress,
    } = params;

    const dtSec =
      this.lastStepMs === 0 ? 1 / 30 : Math.min(0.05, Math.max(0.008, (nowMs - this.lastStepMs) / 1000));
    this.lastStepMs = nowMs;

    // Smoothly ease preset gain so toggling Off/Subtle/Natural/Expressive never snaps
    const targetGain = PRESET_GAINS[preset];
    const gainAlpha = 1 - Math.exp(-dtSec * 6.5);
    this.currentGain += (targetGain - this.currentGain) * gainAlpha;

    if (this.currentGain < 0.001 && targetGain === 0) {
      this.currentGain = 0;
      this.nodPos = 0;
      this.nodVel = 0;
      this.speechTiltPos = 0;
      this.speechTiltVel = 0;
      return {
        offsetX: 0,
        offsetY: 0,
        rotationDeg: 0,
        scaleX: 1,
        scaleY: 1,
        breathLiftPx: 0,
        nodOffsetPx: 0,
        overscanFactor: 0,
      };
    }

    const t = nowMs / 1000;

    // Automatic Close-Up stabilization (keeps zoomed-in mouth steady while retaining faint life)
    const clampedCloseUp = Math.max(0, Math.min(1, closeUpProgress));
    const swayCloseUpFactor = 1 - clampedCloseUp * 0.85;
    const breathCloseUpFactor = 1 - clampedCloseUp * 0.65;

    // 1. Asymmetric organic breathing (~0.18 Hz / ~5.55s cycle: smooth rise, gentler exhale pause)
    const breathPhase = t * 2 * Math.PI * 0.18;
    const breathWave = Math.pow((1 - Math.cos(breathPhase)) * 0.5, 1.35);
    const breathCentered = breathWave - 0.35; // gentle bias around relaxed exhale rest
    const breathAmp = this.currentGain * breathCloseUpFactor;

    const breathLiftPx = -breathWave * 3.2 * breathAmp;
    const scaleY = 1 + breathWave * 0.009 * breathAmp;
    const scaleX = 1 + breathWave * 0.004 * breathAmp;

    // 2. Non-repeating dual-frequency idle sway & shoulder-pivoted micro-tilt
    const swayAmp = this.currentGain * swayCloseUpFactor;
    const swayWaveX =
      0.62 * Math.sin(t * 2 * Math.PI * 0.11) +
      0.38 * Math.sin(t * 2 * Math.PI * 0.071 + 1.3);
    const tiltWave =
      0.6 * Math.sin(t * 2 * Math.PI * 0.095 + 0.45) +
      0.4 * Math.sin(t * 2 * Math.PI * 0.061 + 2.1);

    const idleOffsetX = swayWaveX * 3.4 * swayAmp;
    const idleTiltDeg = tiltWave * 1.1 * swayAmp;

    // 3. Speech-driven spring-damped micro-nods + attentive listening nods when mic is active
    const targetActivity = isPlaying ? 1 : 0;
    this.speechActivity += (targetActivity - this.speechActivity) * (1 - Math.exp(-dtSec * 5.0));

    const targetListen = isListening && !isPlaying ? 1 : 0;
    this.listeningActivity += (targetListen - this.listeningActivity) * (1 - Math.exp(-dtSec * 4.5));

    let vowelEnergy = 0;
    if (isPlaying) {
      for (const v of activeVisemes) {
        vowelEnergy += (VOWEL_ENERGY[v.id] ?? 0) * v.weight;
      }

      const cleanWord = currentWord.trim().toLowerCase();
      if (
        cleanWord &&
        cleanWord !== 'manual scrub' &&
        cleanWord !== this.lastWord &&
        nowMs - this.lastImpulseMs > 260
      ) {
        this.lastWord = cleanWord;
        this.wordCounter += 1;
        this.lastImpulseMs = nowMs;

        // Emphasize longer content words slightly more than short function words
        const wordEmphasis = cleanWord.length >= 5 ? 1.0 : 0.55;
        this.nodVel += (10.5 + vowelEnergy * 7.5) * wordEmphasis;

        // Alternate subtle conversational tilt shift on accented phrase beats
        const tiltDir = this.wordCounter % 2 === 0 ? 1 : -1;
        this.speechTiltVel += tiltDir * (1.8 + wordEmphasis * 1.4);
      }
    } else {
      this.lastWord = '';
      if (isListening) {
        if (this.nextListenNodMs === 0) {
          this.nextListenNodMs = nowMs + 650;
        }
        if (nowMs >= this.nextListenNodMs) {
          // Warm acknowledging double-beat or soft single nod while user speaks
          this.nodVel += 12.5;
          this.speechTiltVel += 1.4;
          this.nextListenNodMs = nowMs + 1450 + Math.random() * 900;
        }
      } else {
        this.nextListenNodMs = 0;
      }
    }

    // Gentle target dip proportional to sustained open-vowel speaking energy or attentive lean-in
    const nodTarget = isPlaying ? vowelEnergy * 1.65 : isListening ? 0.85 : 0;
    const nodStiffness = 34;
    const nodDamping = 10.5;
    const nodAccel = (nodTarget - this.nodPos) * nodStiffness - this.nodVel * nodDamping;
    this.nodVel += nodAccel * dtSec;
    this.nodPos += this.nodVel * dtSec;
    this.nodPos = Math.max(-2.5, Math.min(4.8, this.nodPos));

    const tiltTarget = isListening && !isPlaying ? 0.55 : 0;
    const tiltStiffness = 18;
    const tiltDamping = 7.8;
    const tiltAccel = (tiltTarget - this.speechTiltPos) * tiltStiffness - this.speechTiltVel * tiltDamping;
    this.speechTiltVel += tiltAccel * dtSec;
    this.speechTiltPos += this.speechTiltVel * dtSec;
    this.speechTiltPos = Math.max(-1.1, Math.min(1.25, this.speechTiltPos));

    const activeMotionWeight = Math.max(this.speechActivity, this.listeningActivity);
    const nodOffsetPx = this.nodPos * swayAmp * activeMotionWeight;
    const speechTiltDeg = this.speechTiltPos * swayAmp * activeMotionWeight;

    // Gentle secondary vertical drift from idle sway so movement feels 3D-arc-like
    const arcLiftY = breathCentered * 0.4 * breathAmp;

    return {
      offsetX: idleOffsetX,
      offsetY: breathLiftPx + nodOffsetPx + arcLiftY,
      rotationDeg: idleTiltDeg + speechTiltDeg,
      scaleX,
      scaleY,
      breathLiftPx,
      nodOffsetPx,
      overscanFactor: Math.min(1, this.currentGain / 0.55),
    };
  }
}
