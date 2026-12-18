import {TutorId, VideoSlotId} from '../types/tutor';
import {TUTOR_PRESETS} from './tutorPresets';

/**
 * Phonetically engineered 11-word calibration sentence designed for a single
 * 8-second slow-spoken Google Flow video clip (~0.8s opening silent pause with
 * one natural blink + ~6.4s unhurried speech + ~0.8s closing silent pause).
 *
 * Covers every one of the 12 core slots (V00–V10, BLINK) AND distinct relaxed
 * secondary occurrences for all 6 Natural Key slots (V02_natural–V10_natural).
 */
export const DEFAULT_VIDEO_CALIBRATION_SCRIPT =
  'Please think: five fresh blue shoes, very smooth, calm and light.';

export interface VideoPhoneticTarget {
  slotId: VideoSlotId;
  label: string;
  targetWord: string;
  targetIpa: string;
  category: 'base' | 'core' | 'natural';
  note: string;
}

export const VIDEO_PHONETIC_COVERAGE: VideoPhoneticTarget[] = [
  {
    slotId: 'BASE',
    label: 'Base Portrait',
    targetWord: 'Opening silence (0.0–0.8s)',
    targetIpa: 'silence',
    category: 'base',
    note: 'Relaxed closed lips, eyes open, steady head',
  },
  {
    slotId: 'V00',
    label: 'Rest / Silence',
    targetWord: 'Opening or closing pause',
    targetIpa: 'silence',
    category: 'core',
    note: 'Calm neutral closed mouth',
  },
  {
    slotId: 'BLINK',
    label: 'Natural Blink',
    targetWord: 'Opening pause blink',
    targetIpa: 'blink',
    category: 'core',
    note: 'Eyelids fully closed during silent pause',
  },
  {
    slotId: 'V01',
    label: 'Bilabial',
    targetWord: 'Please / blue / smooth / calm',
    targetIpa: '/p, b, m/',
    category: 'core',
    note: 'Lips cleanly pressed together',
  },
  {
    slotId: 'V02',
    label: 'Open Jaw',
    targetWord: 'five / light',
    targetIpa: '/aɪ/',
    category: 'core',
    note: 'Clear stressed open vowel peak',
  },
  {
    slotId: 'V03',
    label: 'Spread Smile',
    targetWord: 'Please',
    targetIpa: '/iː/',
    category: 'core',
    note: 'Clear stretched smile vowel',
  },
  {
    slotId: 'V04',
    label: 'Rounded',
    targetWord: 'blue / shoes',
    targetIpa: '/uː/',
    category: 'core',
    note: 'Clear rounded vowel lips',
  },
  {
    slotId: 'V05',
    label: 'Labiodental',
    targetWord: 'five / fresh',
    targetIpa: '/f/',
    category: 'core',
    note: 'Clear upper teeth touching lower lip',
  },
  {
    slotId: 'V06',
    label: 'Dental',
    targetWord: 'think',
    targetIpa: '/θ/',
    category: 'core',
    note: 'Clear tongue tip between front teeth',
  },
  {
    slotId: 'V07',
    label: 'Half-Open Schwa',
    targetWord: 'fresh / very / and',
    targetIpa: '/ɛ, ə/',
    category: 'core',
    note: 'Relaxed mid-open neutral vowel',
  },
  {
    slotId: 'V08',
    label: 'Velar / Back',
    targetWord: 'think / calm',
    targetIpa: '/ŋ, k/',
    category: 'core',
    note: 'Moderate open back-tongue release',
  },
  {
    slotId: 'V09',
    label: 'Alveolar',
    targetWord: 'smooth / and / light',
    targetIpa: '/s, n, l, t/',
    category: 'core',
    note: 'Small crisp opening, teeth near together',
  },
  {
    slotId: 'V10',
    label: 'Post-Alveolar',
    targetWord: 'shoes',
    targetIpa: '/ʃ/',
    category: 'core',
    note: 'Clear word-initial flared rounding',
  },
  {
    slotId: 'V02_natural',
    label: 'Open Jaw (Natural)',
    targetWord: 'calm',
    targetIpa: '/ɑː/ relaxed',
    category: 'natural',
    note: 'Softer mid-open jaw for everyday speech',
  },
  {
    slotId: 'V03_natural',
    label: 'Spread (Natural)',
    targetWord: 'think / very',
    targetIpa: '/ɪ, i/ relaxed',
    category: 'natural',
    note: 'Gentle relaxed lip spread without wide grin',
  },
  {
    slotId: 'V04_natural',
    label: 'Rounded (Natural)',
    targetWord: 'smooth',
    targetIpa: '/uː/ relaxed',
    category: 'natural',
    note: 'Subtle relaxed lip rounding without tight pucker',
  },
  {
    slotId: 'V05_natural',
    label: 'Labiodental (Natural)',
    targetWord: 'very / five (-v)',
    targetIpa: '/v/ relaxed',
    category: 'natural',
    note: 'Light grazing teeth-to-lip contact',
  },
  {
    slotId: 'V06_natural',
    label: 'Dental (Natural)',
    targetWord: 'smooth (-th)',
    targetIpa: '/ð/ relaxed',
    category: 'natural',
    note: 'Subtle soft dental contact',
  },
  {
    slotId: 'V10_natural',
    label: 'Post-Alveolar (Natural)',
    targetWord: 'fresh (-sh)',
    targetIpa: '/ʃ/ relaxed',
    category: 'natural',
    note: 'Soft relaxed lip flare at word ending',
  },
];

export const ALL_VIDEO_SLOT_IDS: VideoSlotId[] = VIDEO_PHONETIC_COVERAGE.map(
  (item) => item.slotId
);

/**
 * Generates a studio-locked 8-second Google Flow (Veo) video prompt tailored
 * to the selected tutor and spoken calibration sentence.
 */
export function buildGoogleFlowVideoPrompt(
  tutorId: TutorId,
  spokenSentence: string = DEFAULT_VIDEO_CALIBRATION_SCRIPT
): string {
  const preset = TUTOR_PRESETS[tutorId];
  const cleanSentence = spokenSentence.trim() || DEFAULT_VIDEO_CALIBRATION_SCRIPT;
  const subjectDescription =
    preset.gender === 'female'
      ? '32-year-old warm, friendly female English teacher with shoulder-length dark brown hair tucked neatly behind her ears, natural fair-medium skin, wearing a simple navy crewneck knit sweater'
      : '34-year-old warm, approachable male English teacher with neatly styled short brown hair and subtle stubble, natural olive-medium skin, wearing a simple charcoal crewneck sweater';

  const voiceTone =
    preset.gender === 'female'
      ? 'warm, clear, calm female General American English studio voice'
      : 'warm, clear, calm male General American English studio voice';

  return [
    `8-second static phonetic calibration studio portrait video of a ${subjectDescription}, centered straight-on chest-up facing directly into the lens against a plain matte cool-slate studio backdrop with completely constant, even diffused studio lighting.`,
    `STRICT IMMOBILIZED HEAD & CAMERA LOCK (CRITICAL): Strictly locked-off tripod camera (85mm portrait lens, zero pan, zero tilt, zero zoom, zero autofocus breathing, zero exposure or lighting flicker). The speaker's head, skull, forehead, ears, nose bridge, hair, neck, and shoulders MUST stay statue-still and frozen in the EXACT same pixel position from 0.0s to 8.0s, as if resting invisibly against a hidden rear headrest. ZERO head nodding, ZERO head tilting, ZERO turning left or right, ZERO leaning forward or back, ZERO shoulder swaying, ZERO torso movement, ZERO eyebrow bobbing, and ZERO hand gestures. ONLY the lips, lower jaw, tongue, and eyelids move.`,
    `TIMING & PERFORMANCE (8.0 SECONDS TOTAL):`,
    `- 0.0s to 0.8s: Completely motionless silent resting pose looking straight into the lens with relaxed closed lips; perform one single smooth, gentle eye blink without moving the head, brows, or chin.`,
    `- 0.8s to 7.2s: Speaking slowly, evenly, and calmly in a ${voiceTone} with relaxed everyday conversational lip and jaw movement (never exaggerated or theatrical, zero emphatic head bobs on stressed words), clearly enunciating the exact sentence: "${cleanSentence}"`,
    `- 7.2s to 8.0s: Return smoothly to the exact same motionless silent resting pose with relaxed closed lips looking directly into the lens.`,
    `AUDIO: Crisp dry studio microphone voice recording with zero background music, zero room echo, and zero ambient noise.`,
  ].join('\n\n');
}

/**
 * Generates a dedicated Google Flow (Veo) prompt for a 6–8 second SILENT, CLOSED-MOUTH
 * natural breathing, blinking, and gentle listening micro-sway "Living Video Base" loop.
 * Pair with `base.png` as the Start Frame in Google Flow for 100% lighting & identity match.
 */
export function buildGoogleFlowLivingLoopPrompt(tutorId: TutorId): string {
  const preset = TUTOR_PRESETS[tutorId];
  const subjectDescription =
    preset.gender === 'female'
      ? '32-year-old warm, friendly female English teacher with shoulder-length dark brown hair tucked neatly behind her ears, natural fair-medium skin, wearing a simple navy crewneck knit sweater'
      : '34-year-old warm, approachable male English teacher with neatly styled short brown hair and subtle stubble, natural olive-medium skin, wearing a simple charcoal crewneck sweater';

  return [
    `6-to-8 second photorealistic studio portrait video loop of a ${subjectDescription}, centered straight-on chest-up facing directly into the camera against a plain matte cool-slate studio backdrop with steady, even softbox lighting.`,
    `SILENT ATTENTIVE LISTENING PERFORMANCE (CRITICAL):`,
    `- MOUTH MUST REMAIN GENTLY CLOSED THE ENTIRE CLIP: Keep relaxed, natural softly closed lips with a very subtle warm attentive expression from 0.0s to the end. NEVER speak, NEVER open the mouth, NEVER show teeth, NEVER yawn or laugh widely.`,
    `- NATURAL LIFELIKE MICRO-MOTION: Gentle, realistic chest and shoulder breathing, 1 or 2 natural unhurried eye blinks, soft micro-expressions around the eyes, and very gentle subtle head breathing/listening sway (keep head rotation strictly under 4 degrees and stay front-facing toward the lens — NO big head turns, NO looking away, NO hand gestures crossing the face).`,
    `- LOCKED CAMERA & LIGHTING: Locked-off tripod camera (85mm portrait lens, zero zoom, zero pan, zero exposure flicker, zero background shift).`,
    `AUDIO: Complete silence (no speech, no music, no sound effects).`,
  ].join('\n\n');
}

