import {
  FRAME_SLOT_IDS,
  FrameSlotAsset,
  FrameSlotId,
  LipLandmarks,
  PromptStyle,
  PronunciationDrill,
  SiteTutorCatalogItem,
  TUTOR_IDS,
  TutorBundle,
  TutorId,
  TutorPreset,
  TutorProfileMeta,
  VisemeId,
  VisemeSpec,
} from '../types/tutor';

export const STARTER_PORTRAIT_A = '/src/assets/images/tutor_a_starter_1796352114656.jpg';
export const STARTER_PORTRAIT_B = '/src/assets/images/tutor_b_starter_1796352115777.jpg';

const DEFAULT_LIP_LANDMARKS: LipLandmarks = {
  leftCorner: {x: 62, y: 72},
  rightCorner: {x: 138, y: 72},
  upperLip: {x: 100, y: 63},
  lowerLip: {x: 100, y: 82},
  philtrum: {x: 100, y: 42},
  chin: {x: 100, y: 120},
};

export const TUTOR_PRESETS: Record<TutorId, TutorPreset> = {
  tutorA: {
    id: 'tutorA',
    displayName: 'Claire',
    shortLabel: 'Tutor A · Female (32)',
    roleTitle: 'Warm, articulate 32-year-old English pronunciation tutor',
    age: 32,
    gender: 'female',
    starterPortraitUrl: STARTER_PORTRAIT_A,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 32-year-old female English tutor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, soft even studio key light, plain neutral dark-grey studio background, sharp focus on eyes and lips, authentic natural skin texture, dark chestnut hair neatly styled away from the face, wearing a dark slate knit sweater. No text, no watermarks.',
    defaultMouthRoi: {
      x: 156,
      y: 192,
      width: 200,
      height: 160,
      featherPx: 22,
    },
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 178,
    demoSkinTone: '#d5a88d',
    demoLipTone: '#b87470',
    demoLipShadow: '#7b4342',
  },
  tutorB: {
    id: 'tutorB',
    displayName: 'David',
    shortLabel: 'Tutor B · Male (34)',
    roleTitle: 'Encouraging, clear-spoken 34-year-old English pronunciation tutor',
    age: 34,
    gender: 'male',
    starterPortraitUrl: STARTER_PORTRAIT_B,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 34-year-old male English tutor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, clean-shaven jawline so lips are unobstructed, soft even studio key light, plain neutral dark-grey studio background, sharp focus on eyes and lips, authentic natural skin texture, neatly groomed short dark hair, wearing a charcoal collared overshirt. No text, no watermarks.',
    defaultMouthRoi: {
      x: 156,
      y: 162,
      width: 200,
      height: 160,
      featherPx: 22,
    },
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 158,
    demoSkinTone: '#cfa187',
    demoLipTone: '#b0726b',
    demoLipShadow: '#744340',
  },
  tutorC: {
    id: 'tutorC',
    displayName: 'Emma',
    shortLabel: 'Tutor C · Female (29)',
    roleTitle: 'Friendly 29-year-old conversational & IELTS speaking coach',
    age: 29,
    gender: 'female',
    starterPortraitUrl: STARTER_PORTRAIT_A,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 29-year-old female British English tutor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, soft even studio key light, plain neutral dark-grey studio background, sharp focus on eyes and lips, authentic natural skin texture. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 192, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 178,
    demoSkinTone: '#d9ae94',
    demoLipTone: '#ba7672',
    demoLipShadow: '#7c4544',
  },
  tutorD: {
    id: 'tutorD',
    displayName: 'James',
    shortLabel: 'Tutor D · Male (38)',
    roleTitle: 'Calm 38-year-old business English & presentation mentor',
    age: 38,
    gender: 'male',
    starterPortraitUrl: STARTER_PORTRAIT_B,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 38-year-old male business English mentor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, clean-shaven jawline, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 162, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 158,
    demoSkinTone: '#cca086',
    demoLipTone: '#ad706a',
    demoLipShadow: '#70413e',
  },
  tutorE: {
    id: 'tutorE',
    displayName: 'Sophia',
    shortLabel: 'Tutor E · Female (27)',
    roleTitle: 'Energetic 27-year-old daily dialogue & travel English tutor',
    age: 27,
    gender: 'female',
    starterPortraitUrl: STARTER_PORTRAIT_A,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 27-year-old female English tutor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 192, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 178,
    demoSkinTone: '#d6a98e',
    demoLipTone: '#b97470',
    demoLipShadow: '#7a4342',
  },
  tutorF: {
    id: 'tutorF',
    displayName: 'Liam',
    shortLabel: 'Tutor F · Male (31)',
    roleTitle: 'Patient 31-year-old academic & tech English instructor',
    age: 31,
    gender: 'male',
    starterPortraitUrl: STARTER_PORTRAIT_B,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 31-year-old male English instructor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, clean-shaven jawline, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 162, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 158,
    demoSkinTone: '#cfa187',
    demoLipTone: '#b0726b',
    demoLipShadow: '#744340',
  },
  tutorG: {
    id: 'tutorG',
    displayName: 'Olivia',
    shortLabel: 'Tutor G · Female (35)',
    roleTitle: 'Expressive 35-year-old American accent & shadowing coach',
    age: 35,
    gender: 'female',
    starterPortraitUrl: STARTER_PORTRAIT_A,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 35-year-old female American English coach, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 192, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 178,
    demoSkinTone: '#d4a78c',
    demoLipTone: '#b7726e',
    demoLipShadow: '#794240',
  },
  tutorH: {
    id: 'tutorH',
    displayName: 'Noah',
    shortLabel: 'Tutor H · Male (28)',
    roleTitle: 'Approachable 28-year-old casual conversation partner',
    age: 28,
    gender: 'male',
    starterPortraitUrl: STARTER_PORTRAIT_B,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 28-year-old male English conversation tutor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, clean-shaven jawline, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 162, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 158,
    demoSkinTone: '#d0a288',
    demoLipTone: '#b1736c',
    demoLipShadow: '#754441',
  },
  tutorI: {
    id: 'tutorI',
    displayName: 'Grace',
    shortLabel: 'Tutor I · Female (40)',
    roleTitle: 'Experienced 40-year-old interview & executive communication coach',
    age: 40,
    gender: 'female',
    starterPortraitUrl: STARTER_PORTRAIT_A,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 40-year-old female executive English coach, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 192, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 178,
    demoSkinTone: '#d5a88d',
    demoLipTone: '#b87470',
    demoLipShadow: '#7b4342',
  },
  tutorJ: {
    id: 'tutorJ',
    displayName: 'Ethan',
    shortLabel: 'Tutor J · Male (36)',
    roleTitle: 'Clear-voiced 36-year-old listening & news English tutor',
    age: 36,
    gender: 'male',
    starterPortraitUrl: STARTER_PORTRAIT_B,
    basePortraitPrompt:
      'Photorealistic studio headshot of a 36-year-old male English tutor, front-facing directly at eye level, centered head and shoulders in 1:1 square 512x512 composition, neutral relaxed expression, mouth gently closed, clean-shaven jawline, soft even studio key light, plain neutral dark-grey studio background. No text, no watermarks.',
    defaultMouthRoi: {x: 156, y: 162, width: 200, height: 160, featherPx: 22},
    defaultLipLandmarks: {...DEFAULT_LIP_LANDMARKS},
    demoEyeCenterY: 158,
    demoSkinTone: '#cfa187',
    demoLipTone: '#b0726b',
    demoLipShadow: '#744340',
  },
};

export function isValidTutorId(value: string): value is TutorId {
  return (TUTOR_IDS as readonly string[]).includes(value);
}

export interface ResolvedTutorMeta extends TutorPreset {
  accent: string;
  tags: string[];
  greeting: string;
  published: boolean;
}

export function getTutorDisplayMeta(
  tutorId: TutorId,
  bundle?: Partial<TutorBundle> | null,
  catalogItem?: Partial<SiteTutorCatalogItem> | null
): ResolvedTutorMeta {
  const preset = TUTOR_PRESETS[tutorId] || TUTOR_PRESETS.tutorA;
  const profile: Partial<TutorProfileMeta> = {
    ...(catalogItem || {}),
    ...(bundle?.profile || {}),
  };
  const displayName = (profile.displayName || '').trim() || preset.displayName;
  const gender = profile.gender === 'male' || profile.gender === 'female' ? profile.gender : preset.gender;
  const age = typeof profile.age === 'number' && Number.isFinite(profile.age) && profile.age > 0 ? profile.age : preset.age;
  const roleTitle = (profile.roleTitle || '').trim() || preset.roleTitle;
  const slotLetter = tutorId.replace(/^tutor/i, '').toUpperCase();
  const shortLabel =
    (profile.shortLabel || '').trim() ||
    `Tutor ${slotLetter} · ${gender === 'male' ? 'Male' : 'Female'} (${age})`;
  const accent = (profile.accent || '').trim() || 'General American';
  const tags =
    Array.isArray(profile.tags) && profile.tags.length > 0
      ? profile.tags.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim())
      : ['Pronunciation', 'Speaking'];
  const greeting =
    (profile.greeting || '').trim() ||
    `Hi there! I'm ${displayName}. Ready to practice natural English pronunciation together?`;
  const published = profile.published !== false;

  return {
    ...preset,
    displayName,
    shortLabel,
    roleTitle,
    gender,
    age,
    accent,
    tags,
    greeting,
    published,
  };
}

export function getTutorGender(
  tutorId: TutorId,
  bundle?: Partial<TutorBundle> | null
): 'female' | 'male' {
  return getTutorDisplayMeta(tutorId, bundle).gender;
}

const STRICT_IDENTITY_LOCK_SUFFIX =
  'Keep the exact same person, head pose, camera framing, eyes, eyebrows, nose, hair, clothing, soft even studio lighting, skin texture, and plain neutral studio background 100% pixel-aligned and unchanged from the reference portrait. Modify ONLY the mouth, lips, jaw, teeth, and tongue.';

const NATURAL_CONVERSATION_LOCK_SUFFIX =
  'Subtle, understated everyday conversational speech—like a calm studio newsreader on a real video call. Keep jaw movement small, cheeks relaxed, and facial muscles soft; strictly avoid exaggerated expressions, wide yawning jaws, forced grins, or theatrical pouting. Keep the exact same person, head pose, camera framing, eyes, eyebrows, nose, hair, clothing, soft even studio lighting, skin texture, and plain neutral studio background 100% pixel-aligned and unchanged from the reference portrait. Modify ONLY the mouth, lips, and slight lower jaw area.';

export const VISEME_SPECS: VisemeSpec[] = [
  {
    id: 'V00',
    name: 'Rest / Silence',
    ipa: 'Silence',
    examples: 'Pause, breath',
    articulation: 'Mouth gently closed, relaxed neutral lips and jaw.',
    flowEditInstruction: `Edit the reference portrait so the mouth is completely closed and relaxed in a natural resting neutral expression (viseme V00). ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait so the mouth is softly closed in a completely relaxed resting neutral pose (viseme V00) with zero lip tension. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
  },
  {
    id: 'V01',
    name: 'Bilabial',
    ipa: '/p/ /b/ /m/',
    examples: 'paper, boy, morning',
    articulation: 'Upper and lower lips touching lightly together in a soft closed line.',
    flowEditInstruction: `Edit the reference portrait into English viseme V01 (bilabial /p/ /b/ /m/): press the upper and lower lips firmly together with subtle inward tension, no teeth visible, jaw lightly closed. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V01 (bilabial /p/ /b/ /m/): bring the upper and lower lips gently together in a soft, relaxed closed contact—barely firmer than neutral rest, no puckering or pursed tension, no teeth visible. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
  },
  {
    id: 'V02',
    name: 'Open Jaw',
    ipa: '/ɑː/ /ʌ/ /æ/',
    examples: 'father, cup, cat',
    articulation: 'Modest relaxed jaw drop (about 8–12 mm), calm conversational open vowel.',
    flowEditInstruction: `Edit the reference portrait into English viseme V02 (open jaw /ɑː/ /ʌ/ /æ/): lower the jaw generously so the mouth is wide open in a natural vertical oval, clearly showing realistic upper front teeth, dark natural oral cavity, and flat lower tongue inside. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V02 (relaxed open vowel /ɑː/ /ʌ/ /æ/): drop the lower jaw only modestly (roughly 8 to 12 mm open, as in quiet everyday speech—NOT wide open, yelling, or yawning), showing a natural relaxed soft oval opening, a subtle glimpse of upper teeth, and soft dark interior shading with calm cheeks. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    exaggerationProne: true,
    naturalReplacementTip: 'Reduce wide yawning jaw drop to a calm ~10 mm conversational opening.',
  },
  {
    id: 'V03',
    name: 'Spread / Smile',
    ipa: '/iː/ /ɪ/ /e/',
    examples: 'see, sit, bed',
    articulation: 'Lips gently parted horizontally with relaxed corners, no forced grin.',
    flowEditInstruction: `Edit the reference portrait into English viseme V03 (spread smile /iː/ /ɪ/ /e/): stretch the mouth corners outward horizontally with lips parted slightly, showing realistic upper teeth and a hint of lower teeth with natural inner mouth shading. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V03 (relaxed spread vowel /iː/ /ɪ/ /e/): part the lips slightly with only a very gentle horizontal widening of the mouth corners—calm neutral cheeks, NOT a big smile or wide grin—revealing a modest edge of realistic upper teeth and soft narrow opening. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    exaggerationProne: true,
    naturalReplacementTip: 'Replace wide toothy grin with soft, gently parted lips.',
  },
  {
    id: 'V04',
    name: 'Rounded',
    ipa: '/uː/ /ʊ/ /ɔː/',
    examples: 'blue, book, thought',
    articulation: 'Lips softly rounded into a small relaxed oval without heavy pouting.',
    flowEditInstruction: `Edit the reference portrait into English viseme V04 (rounded /uː/ /ʊ/ /ɔː/): purse and protrude the lips forward into a compact, tight circular O-shaped opening with natural lip creases and dark interior cavity. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V04 (soft rounded vowel /uː/ /ʊ/ /ɔː/): bring the mouth corners gently inward and softly round the lips into a small, relaxed natural oval opening—minimal forward protrusion, NOT an exaggerated kiss or extreme duck-face pout. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    exaggerationProne: true,
    naturalReplacementTip: 'Replace heavy pouting/kiss shape with a relaxed small oval.',
  },
  {
    id: 'V05',
    name: 'Labiodental',
    ipa: '/f/ /v/',
    examples: 'five, very, voice',
    articulation: 'Upper front teeth lightly grazing the inner edge of the relaxed lower lip.',
    flowEditInstruction: `Edit the reference portrait into English viseme V05 (labiodental /f/ /v/): tuck the lower lip gently inward while resting the realistic white upper front teeth clearly on top of the lower lip so an English learner can easily see the teeth-to-lip contact. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V05 (subtle labiodental /f/ /v/): lightly touch the inner rim of the lower lip up to the edge of the upper front teeth with minimal effort—only a tiny subtle sliver of upper teeth visible, NOT biting down hard or pulling the lower lip far inward. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    exaggerationProne: true,
    naturalReplacementTip: 'Soften dramatic lower-lip bite into a light, effortless teeth-to-lip touch.',
  },
  {
    id: 'V06',
    name: 'Dental',
    ipa: '/θ/ /ð/',
    examples: 'think, three, this',
    articulation: 'Lips slightly parted with only a subtle peek of tongue tip behind front teeth.',
    flowEditInstruction: `Edit the reference portrait into English viseme V06 (dental /θ/ /ð/): open the lips slightly and place the realistic pink tip of the tongue clearly visible resting gently between the upper and lower front teeth for English TH pronunciation teaching. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V06 (restrained dental /θ/ /ð/): part the lips narrowly in a calm neutral shape with just a very subtle, barely-peeking hint of the tongue tip resting gently at the edge of the upper front teeth—NOT sticking the tongue out prominently. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    exaggerationProne: true,
    naturalReplacementTip: 'Keep tongue tip barely peeking between teeth instead of protruding outward.',
  },
  {
    id: 'V07',
    name: 'Half-Open Mid',
    ipa: '/ə/ /ɜː/',
    examples: 'about, bird, learn',
    articulation: 'Relaxed, lightly parted neutral mouth (primary conversational anchor).',
    flowEditInstruction: `Edit the reference portrait into English viseme V07 (half-open mid /ə/ /ɜː/): relax the jaw slightly open with gently parted neutral lips, subtle glimpse of upper teeth and soft natural oral shadow. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V07 (relaxed schwa /ə/ /ɜː/): part the lips softly by about 5 to 7 mm with a completely relaxed neutral jaw and lips, subtle natural inner shadow and faint edge of upper teeth. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
  },
  {
    id: 'V08',
    name: 'Velar',
    ipa: '/k/ /g/ /ŋ/',
    examples: 'cake, go, sing',
    articulation: 'Lips softly parted in a calm narrow neutral opening.',
    flowEditInstruction: `Edit the reference portrait into English viseme V08 (velar /k/ /g/ /ŋ/): part the lips moderately in a relaxed neutral oval with upper teeth softly visible and slightly raised mid-back tongue inside a shaded oral cavity. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V08 (relaxed velar /k/ /g/ /ŋ/): part the lips gently about 6 to 8 mm in a calm, understated neutral opening with soft natural oral shadow and relaxed jaw. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
  },
  {
    id: 'V09',
    name: 'Alveolar',
    ipa: '/s/ /z/ /t/ /d/ /n/ /l/',
    examples: 'sun, zoo, time, light',
    articulation: 'Lips lightly parted over closely aligned teeth, calm neutral expression.',
    flowEditInstruction: `Edit the reference portrait into English viseme V09 (alveolar /s/ /z/ /t/ /d/ /n/ /l/): bring the upper and lower front teeth very close together with lips parted cleanly so both rows of teeth are clearly visible along a crisp narrow opening. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V09 (relaxed alveolar /s/ /z/ /t/ /d/ /n/ /l/): part the lips gently by just 4 to 6 mm with teeth close behind them—soft relaxed lip corners, subtle glimpse of upper teeth, NOT clenching or baring both rows of teeth aggressively. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
  },
  {
    id: 'V10',
    name: 'Post-Alveolar',
    ipa: '/ʃ/ /ʒ/ /tʃ/ /dʒ/ /r/',
    examples: 'she, church, read',
    articulation: 'Very slight soft forward lip cushion with a small calm opening.',
    flowEditInstruction: `Edit the reference portrait into English viseme V10 (post-alveolar /ʃ/ /ʒ/ /tʃ/ /dʒ/ /r/): flare and protrude the lips forward into a soft rounded-rectangular funnel shape with teeth slightly parted behind the lips. ${STRICT_IDENTITY_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V10 (subtle post-alveolar /ʃ/ /ʒ/ /tʃ/ /dʒ/ /r/): cushion the lips forward only very slightly with a small, relaxed softly squared opening—calm cheeks and minimal lip flare, NOT an exaggerated trumpet funnel. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    exaggerationProne: true,
    naturalReplacementTip: 'Tone down flared funnel lips to a subtle soft forward cushion.',
  },
  {
    id: 'BLINK',
    name: 'Eye Blink Frame',
    ipa: 'Blink (150ms)',
    examples: 'Natural eye closure',
    articulation: 'Same neutral closed-mouth face with both eyelids gently and naturally closed.',
    flowEditInstruction:
      'Edit the reference portrait so both eyes are gently, naturally closed in a relaxed mid-blink pose while keeping the mouth completely closed and neutral. Keep the exact same person, head pose, camera framing, eyebrows, nose, mouth, hair, clothing, lighting, and plain neutral studio background 100% pixel-aligned and unchanged.',
    naturalFlowEditInstruction:
      'Edit the reference portrait so both eyes are gently, naturally closed in a relaxed mid-blink pose while keeping the mouth completely closed and neutral. Keep the exact same person, head pose, camera framing, eyebrows, nose, mouth, hair, clothing, lighting, and plain neutral studio background 100% pixel-aligned and unchanged.',
  },
  // 6 dedicated Natural Key Frames to tone down exaggeration (files 13–18)
  {
    id: 'V02_natural',
    name: 'Open Jaw (Natural)',
    ipa: '/ɑː/ /ʌ/ /æ/',
    examples: 'father, cup, cat',
    articulation: 'Calm ~8–12 mm conversational jaw drop instead of a wide open yawn.',
    flowEditInstruction: `Edit the reference portrait into natural conversational English viseme V02 (relaxed open vowel /ɑː/ /ʌ/ /æ/): drop the lower jaw only modestly (roughly 8 to 12 mm open, as in quiet everyday speech—NOT wide open, yelling, or yawning), showing a natural relaxed soft oval opening, a subtle glimpse of upper teeth, and soft dark interior shading with calm cheeks. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V02 (relaxed open vowel /ɑː/ /ʌ/ /æ/): drop the lower jaw only modestly (roughly 8 to 12 mm open, as in quiet everyday speech—NOT wide open, yelling, or yawning), showing a natural relaxed soft oval opening, a subtle glimpse of upper teeth, and soft dark interior shading with calm cheeks. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    isNaturalKeyVariant: true,
    baseVisemeId: 'V02',
    naturalReplacementTip: 'Calm ~10 mm conversational opening used automatically in Calm/Natural modes.',
  },
  {
    id: 'V03_natural',
    name: 'Spread / Smile (Natural)',
    ipa: '/iː/ /ɪ/ /e/',
    examples: 'see, sit, bed',
    articulation: 'Softly parted horizontal lips with calm cheeks and no wide grin.',
    flowEditInstruction: `Edit the reference portrait into natural conversational English viseme V03 (relaxed spread vowel /iː/ /ɪ/ /e/): part the lips slightly with only a very gentle horizontal widening of the mouth corners—calm neutral cheeks, NOT a big smile or wide grin—revealing a modest edge of realistic upper teeth and soft narrow opening. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V03 (relaxed spread vowel /iː/ /ɪ/ /e/): part the lips slightly with only a very gentle horizontal widening of the mouth corners—calm neutral cheeks, NOT a big smile or wide grin—revealing a modest edge of realistic upper teeth and soft narrow opening. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    isNaturalKeyVariant: true,
    baseVisemeId: 'V03',
    naturalReplacementTip: 'Softly parted lips used automatically in Calm/Natural modes.',
  },
  {
    id: 'V04_natural',
    name: 'Rounded (Natural)',
    ipa: '/uː/ /ʊ/ /ɔː/',
    examples: 'blue, book, thought',
    articulation: 'Relaxed small oval lip rounding without heavy forward pouting.',
    flowEditInstruction: `Edit the reference portrait into natural conversational English viseme V04 (soft rounded vowel /uː/ /ʊ/ /ɔː/): bring the mouth corners gently inward and softly round the lips into a small, relaxed natural oval opening—minimal forward protrusion, NOT an exaggerated kiss or extreme duck-face pout. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V04 (soft rounded vowel /uː/ /ʊ/ /ɔː/): bring the mouth corners gently inward and softly round the lips into a small, relaxed natural oval opening—minimal forward protrusion, NOT an exaggerated kiss or extreme duck-face pout. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    isNaturalKeyVariant: true,
    baseVisemeId: 'V04',
    naturalReplacementTip: 'Subtle small oval rounding used automatically in Calm/Natural modes.',
  },
  {
    id: 'V05_natural',
    name: 'Labiodental (Natural)',
    ipa: '/f/ /v/',
    examples: 'five, very, voice',
    articulation: 'Effortless light touch of upper teeth on inner lower lip without biting down.',
    flowEditInstruction: `Edit the reference portrait into natural conversational English viseme V05 (subtle labiodental /f/ /v/): lightly touch the inner rim of the lower lip up to the edge of the upper front teeth with minimal effort—only a tiny subtle sliver of upper teeth visible, NOT biting down hard or pulling the lower lip far inward. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V05 (subtle labiodental /f/ /v/): lightly touch the inner rim of the lower lip up to the edge of the upper front teeth with minimal effort—only a tiny subtle sliver of upper teeth visible, NOT biting down hard or pulling the lower lip far inward. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    isNaturalKeyVariant: true,
    baseVisemeId: 'V05',
    naturalReplacementTip: 'Gentle teeth-to-lip contact used automatically in Calm/Natural modes.',
  },
  {
    id: 'V06_natural',
    name: 'Dental (Natural)',
    ipa: '/θ/ /ð/',
    examples: 'think, three, this',
    articulation: 'Barely-peeking tongue tip behind lightly parted lips, never stuck far out.',
    flowEditInstruction: `Edit the reference portrait into natural conversational English viseme V06 (restrained dental /θ/ /ð/): part the lips narrowly in a calm neutral shape with just a very subtle, barely-peeking hint of the tongue tip resting gently at the edge of the upper front teeth—NOT sticking the tongue out prominently. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V06 (restrained dental /θ/ /ð/): part the lips narrowly in a calm neutral shape with just a very subtle, barely-peeking hint of the tongue tip resting gently at the edge of the upper front teeth—NOT sticking the tongue out prominently. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    isNaturalKeyVariant: true,
    baseVisemeId: 'V06',
    naturalReplacementTip: 'Restrained TH articulation used automatically in Calm/Natural modes.',
  },
  {
    id: 'V10_natural',
    name: 'Post-Alveolar (Natural)',
    ipa: '/ʃ/ /ʒ/ /tʃ/ /dʒ/ /r/',
    examples: 'she, church, read',
    articulation: 'Very subtle soft forward lip cushion with a small calm opening.',
    flowEditInstruction: `Edit the reference portrait into natural conversational English viseme V10 (subtle post-alveolar /ʃ/ /ʒ/ /tʃ/ /dʒ/ /r/): cushion the lips forward only very slightly with a small, relaxed softly squared opening—calm cheeks and minimal lip flare, NOT an exaggerated trumpet funnel. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    naturalFlowEditInstruction: `Edit the reference portrait into natural conversational English viseme V10 (subtle post-alveolar /ʃ/ /ʒ/ /tʃ/ /dʒ/ /r/): cushion the lips forward only very slightly with a small, relaxed softly squared opening—calm cheeks and minimal lip flare, NOT an exaggerated trumpet funnel. ${NATURAL_CONVERSATION_LOCK_SUFFIX}`,
    isNaturalKeyVariant: true,
    baseVisemeId: 'V10',
    naturalReplacementTip: 'Subtle forward cushion used automatically in Calm/Natural modes.',
  },
];

export const CORE_VISEME_SPECS: VisemeSpec[] = VISEME_SPECS.filter(
  (s) => !s.isNaturalKeyVariant
);

export const NATURAL_KEY_VISEME_SPECS: VisemeSpec[] = VISEME_SPECS.filter(
  (s) => Boolean(s.isNaturalKeyVariant)
);

export function getVisemePrompt(spec: VisemeSpec, style: PromptStyle): string {
  if (spec.isNaturalKeyVariant) return spec.naturalFlowEditInstruction;
  return style === 'natural' ? spec.naturalFlowEditInstruction : spec.flowEditInstruction;
}

export const VISEME_SPEC_MAP: Record<FrameSlotId, VisemeSpec> = VISEME_SPECS.reduce(
  (acc, spec) => {
    acc[spec.id] = spec;
    return acc;
  },
  {} as Record<FrameSlotId, VisemeSpec>
);

/**
 * Relative landmark offsets from the neutral LipLandmarks used by the
 * Piecewise-Affine Warp-Then-Blend mesh so active visemes warp to a
 * shared intermediate lip contour before alpha compositing.
 */
export const VISEME_LANDMARK_DELTAS: Record<
  VisemeId,
  {
    cornerDx: number;
    cornerDy: number;
    upperDy: number;
    lowerDy: number;
    chinDy: number;
  }
> = {
  V00: {cornerDx: 0, cornerDy: 0, upperDy: 0, lowerDy: 0, chinDy: 0},
  V01: {cornerDx: -4, cornerDy: 1, upperDy: 3, lowerDy: -4, chinDy: -2},
  V02: {cornerDx: -3, cornerDy: 4, upperDy: -4, lowerDy: 18, chinDy: 14},
  V03: {cornerDx: 10, cornerDy: -3, upperDy: -3, lowerDy: 4, chinDy: 2},
  V04: {cornerDx: -15, cornerDy: 2, upperDy: -2, lowerDy: 8, chinDy: 5},
  V05: {cornerDx: -2, cornerDy: 0, upperDy: -3, lowerDy: -2, chinDy: 1},
  V06: {cornerDx: 2, cornerDy: 1, upperDy: -2, lowerDy: 6, chinDy: 4},
  V07: {cornerDx: -1, cornerDy: 2, upperDy: -2, lowerDy: 9, chinDy: 6},
  V08: {cornerDx: 1, cornerDy: 1, upperDy: -2, lowerDy: 8, chinDy: 5},
  V09: {cornerDx: 6, cornerDy: -1, upperDy: -2, lowerDy: 3, chinDy: 1},
  V10: {cornerDx: -10, cornerDy: 1, upperDy: -3, lowerDy: 6, chinDy: 4},
};

export const PRONUNCIATION_DRILLS: PronunciationDrill[] = [
  {
    id: 'drill-dental',
    title: 'Dental TH Contrast',
    targetIpa: '/θ/ vs /ð/',
    targetVisemes: ['V06', 'V03'],
    phrase: 'Think thoroughly through thirty-three thriving things together.',
    tip: 'Rest your tongue tip lightly between upper and lower teeth on every TH.',
  },
  {
    id: 'drill-labiodental',
    title: 'Labiodental F & V',
    targetIpa: '/f/ vs /v/',
    targetVisemes: ['V05', 'V02'],
    phrase: 'Five very fine violins played vivid folk melodies.',
    tip: 'Touch your upper front teeth gently onto your lower lip without biting down.',
  },
  {
    id: 'drill-diphthongs',
    title: 'Diphthong Glides',
    targetIpa: '/aɪ/ /aʊ/ /ɔɪ/ /eɪ/',
    targetVisemes: ['V02', 'V03', 'V04'],
    phrase: 'My bright house choice stays loud around the bay.',
    tip: 'Watch the smooth two-part lip glide from open jaw to spread or rounded.',
  },
  {
    id: 'drill-bilabial',
    title: 'Crisp Bilabials',
    targetIpa: '/p/ /b/ /m/',
    targetVisemes: ['V01', 'V02', 'V04'],
    phrase: 'People bring warm maple bread most mornings.',
    tip: 'Close both lips cleanly together before releasing each P, B, and M.',
  },
  {
    id: 'drill-sibilants',
    title: 'Alveolar & Post-Alveolar',
    targetIpa: '/s/ /z/ vs /ʃ/ /r/',
    targetVisemes: ['V09', 'V10'],
    phrase: 'She sells shiny sea shells right near the shore.',
    tip: 'Keep teeth close for S, then flare lips forward into a soft funnel for SH.',
  },
];

export function createEmptyTutorBundle(tutorId: TutorId): TutorBundle {
  const preset = TUTOR_PRESETS[tutorId];
  const frames = FRAME_SLOT_IDS.reduce((acc, slotId) => {
    acc[slotId] = {
      id: slotId,
      imageDataUrl: null,
      uploadedAt: null,
    };
    return acc;
  }, {} as Record<FrameSlotId, FrameSlotAsset>);

  return {
    id: tutorId,
    version: 1,
    updatedAt: Date.now(),
    basePlateDataUrl: null,
    baseLocked: false,
    mouthRoi: {...preset.defaultMouthRoi},
    lipLandmarks: {
      leftCorner: {...preset.defaultLipLandmarks.leftCorner},
      rightCorner: {...preset.defaultLipLandmarks.rightCorner},
      upperLip: {...preset.defaultLipLandmarks.upperLip},
      lowerLip: {...preset.defaultLipLandmarks.lowerLip},
      philtrum: {...preset.defaultLipLandmarks.philtrum},
      chin: {...preset.defaultLipLandmarks.chin},
    },
    frames,
  };
}

export function buildGoogleFlowPromptSheet(
  tutorId: TutorId,
  customBasePrompt?: string,
  options?: {
    promptStyle?: PromptStyle;
    onlyKeyFrames?: boolean;
  }
): string {
  const preset = TUTOR_PRESETS[tutorId];
  const basePrompt = (customBasePrompt || preset.basePortraitPrompt).trim();
  const promptStyle: PromptStyle = options?.promptStyle ?? 'natural';
  const onlyKeyFrames = options?.onlyKeyFrames ?? false;
  const styleLabel =
    promptStyle === 'natural'
      ? 'NATURAL CONVERSATION ONLY (12 NON-DUPLICATE CORE FRAMES)'
      : 'DUAL-TRACK: 12 CLEAR TEACHING CORE + 6 NATURAL KEY (18 FRAMES)';
  const specsToInclude = onlyKeyFrames
    ? NATURAL_KEY_VISEME_SPECS
    : promptStyle === 'natural'
      ? CORE_VISEME_SPECS
      : VISEME_SPECS;

  const lines: string[] = [
    `====================================================================`,
    `GOOGLE FLOW PROMPT PACK — ${preset.displayName.toUpperCase()} (${preset.shortLabel})`,
    `Style: ${styleLabel}`,
    `Real-Time Digital Human English Tutor`,
    `====================================================================`,
    ``,
    promptStyle === 'natural' && !onlyKeyFrames
      ? `HOW TO USE IN GOOGLE FLOW (12 NATURAL CORE FILES — NO DUPLICATE *_natural NEEDED):`
      : `HOW TO USE IN GOOGLE FLOW (18 DUAL-TRACK FILES: 12 TEACHING CORE + 6 NATURAL KEY):`,
    `1. Keep your locked base portrait (base.png) attached as the reference image for every edit.`,
    `2. Save the 12 core frames as: V00.png, V01.png, V02.png, V03.png, V04.png, V05.png, V06.png, V07.png, V08.png, V09.png, V10.png, BLINK.png`,
    ...(promptStyle === 'teaching' || onlyKeyFrames
      ? [
          `3. Save the 6 calm conversational variants as: V02_natural.png, V03_natural.png, V04_natural.png, V05_natural.png, V06_natural.png, V10_natural.png`,
          `4. Drop all files into Bulk Multi-File Upload in Asset Factory Mode for instant auto-mapping.`,
        ]
      : [
          `3. (Tip: If using a Living Video Base loop, you can skip V00.png and BLINK.png — only V01–V10 are needed!)`,
          `4. Drop all files into Bulk Multi-File Upload in Asset Factory Mode for instant auto-mapping.`,
        ]),
    ``,
  ];

  if (!onlyKeyFrames) {
    lines.push(
      `--------------------------------------------------------------------`,
      `STEP 1 — CANONICAL BASE PORTRAIT (1:1 Square, Save as: base.png)`,
      `--------------------------------------------------------------------`,
      basePrompt,
      ``
    );
  }

  lines.push(
    `--------------------------------------------------------------------`,
    onlyKeyFrames
      ? `6 NATURAL KEY FRAMES TO TONE DOWN (Save as V02_natural.png ... V10_natural.png)`
      : promptStyle === 'natural'
        ? `STEP 2 — 12 NATURAL CONVERSATION FRAMES (V00–V10 + BLINK, No Duplicates)`
        : `STEP 2 — 18 DUAL-TRACK FRAMES (12 Clear Teaching Core + 6 Natural Key)`,
    `--------------------------------------------------------------------`,
    ``
  );

  for (const spec of specsToInclude) {
    lines.push(`[${spec.id}] ${spec.name} (${spec.ipa}) — Save as: ${spec.id}.png`);
    lines.push(`Articulation: ${spec.articulation}`);
    if (spec.naturalReplacementTip && (spec.isNaturalKeyVariant || promptStyle === 'natural')) {
      lines.push(`Note: ${spec.naturalReplacementTip}`);
    }
    lines.push(`Prompt:`);
    lines.push(getVisemePrompt(spec, promptStyle));
    lines.push(``);
  }

  return lines.join('\n');
}
