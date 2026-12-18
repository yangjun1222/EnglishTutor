import {
  ActiveVisemeWeight,
  VISEME_IDS,
  VisemeId,
  VisemeSegment,
  VisemeWeightMap,
} from '../types/tutor';

/**
 * Phoneme tokens mapped to English teaching visemes (V00-V10).
 * Diphthongs (AY, EY, AW, OY, OW) expand automatically into two-viseme glides.
 */
type PhonemeToken =
  | 'SIL'
  | 'P'
  | 'B'
  | 'M'
  | 'AA'
  | 'AH'
  | 'AE'
  | 'IY'
  | 'IH'
  | 'EH'
  | 'UW'
  | 'UH'
  | 'AO'
  | 'F'
  | 'V'
  | 'TH'
  | 'DH'
  | 'AX'
  | 'ER'
  | 'K'
  | 'G'
  | 'NG'
  | 'S'
  | 'Z'
  | 'T'
  | 'D'
  | 'N'
  | 'L'
  | 'SH'
  | 'ZH'
  | 'CH'
  | 'JH'
  | 'R'
  | 'W'
  | 'Y'
  | 'HH'
  | 'AY' // diphthong /aɪ/ -> V02 -> V03
  | 'EY' // diphthong /eɪ/ -> V07 -> V03
  | 'AW' // diphthong /aʊ/ -> V02 -> V04
  | 'OY' // diphthong /ɔɪ/ -> V04 -> V03
  | 'OW'; // diphthong /oʊ/ -> V07 -> V04

interface PhonemeMapping {
  visemes: Array<{id: VisemeId; ratio: number; ipa: string}>;
  baseWeightMs: number;
}

const PHONEME_MAP: Record<PhonemeToken, PhonemeMapping> = {
  SIL: {visemes: [{id: 'V00', ratio: 1, ipa: '·'}], baseWeightMs: 95},
  P: {visemes: [{id: 'V01', ratio: 1, ipa: '/p/'}], baseWeightMs: 65},
  B: {visemes: [{id: 'V01', ratio: 1, ipa: '/b/'}], baseWeightMs: 65},
  M: {visemes: [{id: 'V01', ratio: 1, ipa: '/m/'}], baseWeightMs: 75},
  AA: {visemes: [{id: 'V02', ratio: 1, ipa: '/ɑː/'}], baseWeightMs: 125},
  AH: {visemes: [{id: 'V02', ratio: 1, ipa: '/ʌ/'}], baseWeightMs: 95},
  AE: {visemes: [{id: 'V02', ratio: 1, ipa: '/æ/'}], baseWeightMs: 115},
  IY: {visemes: [{id: 'V03', ratio: 1, ipa: '/iː/'}], baseWeightMs: 120},
  IH: {visemes: [{id: 'V03', ratio: 1, ipa: '/ɪ/'}], baseWeightMs: 85},
  EH: {visemes: [{id: 'V03', ratio: 1, ipa: '/e/'}], baseWeightMs: 95},
  Y: {visemes: [{id: 'V03', ratio: 1, ipa: '/j/'}], baseWeightMs: 65},
  UW: {visemes: [{id: 'V04', ratio: 1, ipa: '/uː/'}], baseWeightMs: 120},
  UH: {visemes: [{id: 'V04', ratio: 1, ipa: '/ʊ/'}], baseWeightMs: 90},
  AO: {visemes: [{id: 'V04', ratio: 1, ipa: '/ɔː/'}], baseWeightMs: 120},
  W: {visemes: [{id: 'V04', ratio: 1, ipa: '/w/'}], baseWeightMs: 70},
  F: {visemes: [{id: 'V05', ratio: 1, ipa: '/f/'}], baseWeightMs: 95},
  V: {visemes: [{id: 'V05', ratio: 1, ipa: '/v/'}], baseWeightMs: 90},
  TH: {visemes: [{id: 'V06', ratio: 1, ipa: '/θ/'}], baseWeightMs: 105},
  DH: {visemes: [{id: 'V06', ratio: 1, ipa: '/ð/'}], baseWeightMs: 90},
  AX: {visemes: [{id: 'V07', ratio: 1, ipa: '/ə/'}], baseWeightMs: 80},
  ER: {visemes: [{id: 'V07', ratio: 1, ipa: '/ɜː/'}], baseWeightMs: 110},
  HH: {visemes: [{id: 'V07', ratio: 1, ipa: '/h/'}], baseWeightMs: 60},
  K: {visemes: [{id: 'V08', ratio: 1, ipa: '/k/'}], baseWeightMs: 65},
  G: {visemes: [{id: 'V08', ratio: 1, ipa: '/g/'}], baseWeightMs: 65},
  NG: {visemes: [{id: 'V08', ratio: 1, ipa: '/ŋ/'}], baseWeightMs: 80},
  S: {visemes: [{id: 'V09', ratio: 1, ipa: '/s/'}], baseWeightMs: 90},
  Z: {visemes: [{id: 'V09', ratio: 1, ipa: '/z/'}], baseWeightMs: 85},
  T: {visemes: [{id: 'V09', ratio: 1, ipa: '/t/'}], baseWeightMs: 60},
  D: {visemes: [{id: 'V09', ratio: 1, ipa: '/d/'}], baseWeightMs: 60},
  N: {visemes: [{id: 'V09', ratio: 1, ipa: '/n/'}], baseWeightMs: 70},
  L: {visemes: [{id: 'V09', ratio: 1, ipa: '/l/'}], baseWeightMs: 75},
  SH: {visemes: [{id: 'V10', ratio: 1, ipa: '/ʃ/'}], baseWeightMs: 100},
  ZH: {visemes: [{id: 'V10', ratio: 1, ipa: '/ʒ/'}], baseWeightMs: 95},
  CH: {visemes: [{id: 'V10', ratio: 1, ipa: '/tʃ/'}], baseWeightMs: 95},
  JH: {visemes: [{id: 'V10', ratio: 1, ipa: '/dʒ/'}], baseWeightMs: 90},
  R: {visemes: [{id: 'V10', ratio: 1, ipa: '/r/'}], baseWeightMs: 80},

  // Diphthongs explicitly split into two-viseme glides
  AY: {
    visemes: [
      {id: 'V02', ratio: 0.55, ipa: '/aɪ/ (1/2)'},
      {id: 'V03', ratio: 0.45, ipa: '/aɪ/ (2/2)'},
    ],
    baseWeightMs: 160,
  },
  EY: {
    visemes: [
      {id: 'V07', ratio: 0.45, ipa: '/eɪ/ (1/2)'},
      {id: 'V03', ratio: 0.55, ipa: '/eɪ/ (2/2)'},
    ],
    baseWeightMs: 150,
  },
  AW: {
    visemes: [
      {id: 'V02', ratio: 0.55, ipa: '/aʊ/ (1/2)'},
      {id: 'V04', ratio: 0.45, ipa: '/aʊ/ (2/2)'},
    ],
    baseWeightMs: 160,
  },
  OY: {
    visemes: [
      {id: 'V04', ratio: 0.55, ipa: '/ɔɪ/ (1/2)'},
      {id: 'V03', ratio: 0.45, ipa: '/ɔɪ/ (2/2)'},
    ],
    baseWeightMs: 160,
  },
  OW: {
    visemes: [
      {id: 'V07', ratio: 0.45, ipa: '/oʊ/ (1/2)'},
      {id: 'V04', ratio: 0.55, ipa: '/oʊ/ (2/2)'},
    ],
    baseWeightMs: 150,
  },
};

/** High-frequency English & pronunciation-drill lexicon */
const LEXICON: Record<string, PhonemeToken[]> = {
  a: ['AX'],
  about: ['AX', 'B', 'AW', 'T'],
  after: ['AE', 'F', 'T', 'ER'],
  again: ['AX', 'G', 'EH', 'N'],
  all: ['AO', 'L'],
  almost: ['AO', 'L', 'M', 'OW', 'S', 'T'],
  also: ['AO', 'L', 'S', 'OW'],
  always: ['AO', 'L', 'W', 'EY', 'Z'],
  am: ['AE', 'M'],
  an: ['AE', 'N'],
  and: ['AE', 'N', 'D'],
  any: ['EH', 'N', 'IY'],
  are: ['AA', 'R'],
  around: ['AX', 'R', 'AW', 'N', 'D'],
  as: ['AE', 'Z'],
  ask: ['AE', 'S', 'K'],
  at: ['AE', 'T'],
  awesome: ['AO', 'S', 'AX', 'M'],
  back: ['B', 'AE', 'K'],
  bay: ['B', 'EY'],
  be: ['B', 'IY'],
  because: ['B', 'IH', 'K', 'AO', 'Z'],
  been: ['B', 'IH', 'N'],
  before: ['B', 'IH', 'F', 'AO', 'R'],
  begin: ['B', 'IH', 'G', 'IH', 'N'],
  best: ['B', 'EH', 'S', 'T'],
  better: ['B', 'EH', 'T', 'ER'],
  between: ['B', 'IH', 'T', 'W', 'IY', 'N'],
  big: ['B', 'IH', 'G'],
  blue: ['B', 'L', 'UW'],
  book: ['B', 'UH', 'K'],
  both: ['B', 'OW', 'TH'],
  boy: ['B', 'OY'],
  bread: ['B', 'R', 'EH', 'D'],
  breath: ['B', 'R', 'EH', 'TH'],
  breathe: ['B', 'R', 'IY', 'DH'],
  bright: ['B', 'R', 'AY', 'T'],
  bring: ['B', 'R', 'IH', 'NG'],
  but: ['B', 'AH', 'T'],
  by: ['B', 'AY'],
  can: ['K', 'AE', 'N'],
  cant: ['K', 'AE', 'N', 'T'],
  careful: ['K', 'EH', 'R', 'F', 'AX', 'L'],
  cat: ['K', 'AE', 'T'],
  choice: ['CH', 'OY', 'S'],
  clear: ['K', 'L', 'IH', 'R'],
  close: ['K', 'L', 'OW', 'Z'],
  coffee: ['K', 'AO', 'F', 'IY'],
  come: ['K', 'AH', 'M'],
  conversation: ['K', 'AA', 'N', 'V', 'ER', 'S', 'EY', 'SH', 'AX', 'N'],
  could: ['K', 'UH', 'D'],
  day: ['D', 'EY'],
  did: ['D', 'IH', 'D'],
  do: ['D', 'UW'],
  does: ['D', 'AH', 'Z'],
  doing: ['D', 'UW', 'IH', 'NG'],
  dont: ['D', 'OW', 'N', 'T'],
  down: ['D', 'AW', 'N'],
  each: ['IY', 'CH'],
  easy: ['IY', 'Z', 'IY'],
  english: ['IH', 'NG', 'G', 'L', 'IH', 'SH'],
  enjoy: ['EH', 'N', 'JH', 'OY'],
  enough: ['IH', 'N', 'AH', 'F'],
  even: ['IY', 'V', 'AX', 'N'],
  every: ['EH', 'V', 'R', 'IY'],
  excellent: ['EH', 'K', 'S', 'AX', 'L', 'AX', 'N', 'T'],
  face: ['F', 'EY', 'S'],
  fantastic: ['F', 'AE', 'N', 'T', 'AE', 'S', 'T', 'IH', 'K'],
  father: ['F', 'AA', 'DH', 'ER'],
  favorite: ['F', 'EY', 'V', 'ER', 'IH', 'T'],
  feel: ['F', 'IY', 'L'],
  few: ['F', 'Y', 'UW'],
  find: ['F', 'AY', 'N', 'D'],
  fine: ['F', 'AY', 'N'],
  first: ['F', 'ER', 'S', 'T'],
  five: ['F', 'AY', 'V'],
  focus: ['F', 'OW', 'K', 'AX', 'S'],
  folk: ['F', 'OW', 'K'],
  for: ['F', 'AO', 'R'],
  found: ['F', 'AW', 'N', 'D'],
  four: ['F', 'AO', 'R'],
  friend: ['F', 'R', 'EH', 'N', 'D'],
  from: ['F', 'R', 'AH', 'M'],
  front: ['F', 'R', 'AH', 'N', 'T'],
  fun: ['F', 'AH', 'N'],
  gentle: ['JH', 'EH', 'N', 'T', 'AX', 'L'],
  gently: ['JH', 'EH', 'N', 'T', 'L', 'IY'],
  get: ['G', 'EH', 'T'],
  give: ['G', 'IH', 'V'],
  go: ['G', 'OW'],
  going: ['G', 'OW', 'IH', 'NG'],
  good: ['G', 'UH', 'D'],
  great: ['G', 'R', 'EY', 'T'],
  had: ['HH', 'AE', 'D'],
  has: ['HH', 'AE', 'Z'],
  have: ['HH', 'AE', 'V'],
  he: ['HH', 'IY'],
  hear: ['HH', 'IH', 'R'],
  hello: ['HH', 'AX', 'L', 'OW'],
  help: ['HH', 'EH', 'L', 'P'],
  her: ['HH', 'ER'],
  here: ['HH', 'IH', 'R'],
  hey: ['HH', 'EY'],
  hi: ['HH', 'AY'],
  him: ['HH', 'IH', 'M'],
  his: ['HH', 'IH', 'Z'],
  house: ['HH', 'AW', 'S'],
  how: ['HH', 'AW'],
  i: ['AY'],
  id: ['AY', 'D'],
  if: ['IH', 'F'],
  ill: ['AY', 'L'],
  im: ['AY', 'M'],
  in: ['IH', 'N'],
  into: ['IH', 'N', 'T', 'UW'],
  is: ['IH', 'Z'],
  it: ['IH', 'T'],
  its: ['IH', 'T', 'S'],
  ive: ['AY', 'V'],
  job: ['JH', 'AA', 'B'],
  just: ['JH', 'AH', 'S', 'T'],
  keep: ['K', 'IY', 'P'],
  know: ['N', 'OW'],
  language: ['L', 'AE', 'NG', 'G', 'W', 'IH', 'JH'],
  laugh: ['L', 'AE', 'F'],
  learn: ['L', 'ER', 'N'],
  learning: ['L', 'ER', 'N', 'IH', 'NG'],
  let: ['L', 'EH', 'T'],
  lets: ['L', 'EH', 'T', 'S'],
  light: ['L', 'AY', 'T'],
  like: ['L', 'AY', 'K'],
  lip: ['L', 'IH', 'P'],
  lips: ['L', 'IH', 'P', 'S'],
  listen: ['L', 'IH', 'S', 'AX', 'N'],
  little: ['L', 'IH', 'T', 'AX', 'L'],
  look: ['L', 'UH', 'K'],
  loud: ['L', 'AW', 'D'],
  love: ['L', 'AH', 'V'],
  lower: ['L', 'OW', 'ER'],
  make: ['M', 'EY', 'K'],
  maple: ['M', 'EY', 'P', 'AX', 'L'],
  me: ['M', 'IY'],
  melodies: ['M', 'EH', 'L', 'AX', 'D', 'IY', 'Z'],
  more: ['M', 'AO', 'R'],
  morning: ['M', 'AO', 'R', 'N', 'IH', 'NG'],
  mornings: ['M', 'AO', 'R', 'N', 'IH', 'NG', 'Z'],
  most: ['M', 'OW', 'S', 'T'],
  mother: ['M', 'AH', 'DH', 'ER'],
  mouth: ['M', 'AW', 'TH'],
  move: ['M', 'UW', 'V'],
  much: ['M', 'AH', 'CH'],
  my: ['M', 'AY'],
  name: ['N', 'EY', 'M'],
  natural: ['N', 'AE', 'CH', 'ER', 'AX', 'L'],
  near: ['N', 'IH', 'R'],
  need: ['N', 'IY', 'D'],
  new: ['N', 'UW'],
  next: ['N', 'EH', 'K', 'S', 'T'],
  nice: ['N', 'AY', 'S'],
  no: ['N', 'OW'],
  not: ['N', 'AA', 'T'],
  notice: ['N', 'OW', 'T', 'IH', 'S'],
  now: ['N', 'AW'],
  of: ['AH', 'V'],
  off: ['AO', 'F'],
  often: ['AO', 'F', 'AX', 'N'],
  oh: ['OW'],
  okay: ['OW', 'K', 'EY'],
  on: ['AA', 'N'],
  one: ['W', 'AH', 'N'],
  only: ['OW', 'N', 'L', 'IY'],
  open: ['OW', 'P', 'AX', 'N'],
  or: ['AO', 'R'],
  other: ['AH', 'DH', 'ER'],
  our: ['AW', 'ER'],
  out: ['AW', 'T'],
  over: ['OW', 'V', 'ER'],
  people: ['P', 'IY', 'P', 'AX', 'L'],
  perfect: ['P', 'ER', 'F', 'IH', 'K', 'T'],
  phone: ['F', 'OW', 'N'],
  phrase: ['F', 'R', 'EY', 'Z'],
  place: ['P', 'L', 'EY', 'S'],
  play: ['P', 'L', 'EY'],
  played: ['P', 'L', 'EY', 'D'],
  please: ['P', 'L', 'IY', 'Z'],
  practice: ['P', 'R', 'AE', 'K', 'T', 'IH', 'S'],
  pronounce: ['P', 'R', 'AX', 'N', 'AW', 'N', 'S'],
  pronunciation: ['P', 'R', 'AX', 'N', 'AH', 'N', 'S', 'IY', 'EY', 'SH', 'AX', 'N'],
  put: ['P', 'UH', 'T'],
  question: ['K', 'W', 'EH', 'S', 'CH', 'AX', 'N'],
  quick: ['K', 'W', 'IH', 'K'],
  read: ['R', 'IY', 'D'],
  ready: ['R', 'EH', 'D', 'IY'],
  really: ['R', 'IY', 'L', 'IY'],
  remember: ['R', 'IH', 'M', 'EH', 'M', 'B', 'ER'],
  repeat: ['R', 'IH', 'P', 'IY', 'T'],
  rhythm: ['R', 'IH', 'DH', 'AX', 'M'],
  right: ['R', 'AY', 'T'],
  round: ['R', 'AW', 'N', 'D'],
  said: ['S', 'EH', 'D'],
  same: ['S', 'EY', 'M'],
  say: ['S', 'EY'],
  saying: ['S', 'EY', 'IH', 'NG'],
  sea: ['S', 'IY'],
  see: ['S', 'IY'],
  sells: ['S', 'EH', 'L', 'Z'],
  sentence: ['S', 'EH', 'N', 'T', 'AX', 'N', 'S'],
  she: ['SH', 'IY'],
  shells: ['SH', 'EH', 'L', 'Z'],
  shiny: ['SH', 'AY', 'N', 'IY'],
  shore: ['SH', 'AO', 'R'],
  short: ['SH', 'AO', 'R', 'T'],
  should: ['SH', 'UH', 'D'],
  show: ['SH', 'OW'],
  slow: ['S', 'L', 'OW'],
  slowly: ['S', 'L', 'OW', 'L', 'IY'],
  smile: ['S', 'M', 'AY', 'L'],
  smooth: ['S', 'M', 'UW', 'DH'],
  so: ['S', 'OW'],
  soft: ['S', 'AO', 'F', 'T'],
  some: ['S', 'AH', 'M'],
  something: ['S', 'AH', 'M', 'TH', 'IH', 'NG'],
  sound: ['S', 'AW', 'N', 'D'],
  sounds: ['S', 'AW', 'N', 'D', 'Z'],
  speak: ['S', 'P', 'IY', 'K'],
  speaking: ['S', 'P', 'IY', 'K', 'IH', 'NG'],
  start: ['S', 'T', 'AA', 'R', 'T'],
  stays: ['S', 'T', 'EY', 'Z'],
  still: ['S', 'T', 'IH', 'L'],
  sure: ['SH', 'UH', 'R'],
  take: ['T', 'EY', 'K'],
  talk: ['T', 'AO', 'K'],
  talking: ['T', 'AO', 'K', 'IH', 'NG'],
  teeth: ['T', 'IY', 'TH'],
  tell: ['T', 'EH', 'L'],
  than: ['DH', 'AE', 'N'],
  thank: ['TH', 'AE', 'NG', 'K'],
  thanks: ['TH', 'AE', 'NG', 'K', 'S'],
  that: ['DH', 'AE', 'T'],
  thats: ['DH', 'AE', 'T', 'S'],
  the: ['DH', 'AX'],
  their: ['DH', 'EH', 'R'],
  them: ['DH', 'EH', 'M'],
  then: ['DH', 'EH', 'N'],
  there: ['DH', 'EH', 'R'],
  these: ['DH', 'IY', 'Z'],
  they: ['DH', 'EY'],
  thing: ['TH', 'IH', 'NG'],
  things: ['TH', 'IH', 'NG', 'Z'],
  think: ['TH', 'IH', 'NG', 'K'],
  thirty: ['TH', 'ER', 'T', 'IY'],
  this: ['DH', 'IH', 'S'],
  thoroughly: ['TH', 'ER', 'OW', 'L', 'IY'],
  those: ['DH', 'OW', 'Z'],
  thought: ['TH', 'AO', 'T'],
  three: ['TH', 'R', 'IY'],
  thriving: ['TH', 'R', 'AY', 'V', 'IH', 'NG'],
  through: ['TH', 'R', 'UW'],
  time: ['T', 'AY', 'M'],
  tip: ['T', 'IH', 'P'],
  to: ['T', 'UW'],
  today: ['T', 'AX', 'D', 'EY'],
  together: ['T', 'AX', 'G', 'EH', 'DH', 'ER'],
  tongue: ['T', 'AH', 'NG'],
  too: ['T', 'UW'],
  top: ['T', 'AA', 'P'],
  touch: ['T', 'AH', 'CH'],
  try: ['T', 'R', 'AY'],
  tutor: ['T', 'UW', 'T', 'ER'],
  two: ['T', 'UW'],
  up: ['AH', 'P'],
  upper: ['AH', 'P', 'ER'],
  us: ['AH', 'S'],
  use: ['Y', 'UW', 'Z'],
  very: ['V', 'EH', 'R', 'IY'],
  violins: ['V', 'AY', 'AX', 'L', 'IH', 'N', 'Z'],
  vivid: ['V', 'IH', 'V', 'IH', 'D'],
  voice: ['V', 'OY', 'S'],
  vowel: ['V', 'AW', 'AX', 'L'],
  want: ['W', 'AA', 'N', 'T'],
  warm: ['W', 'AO', 'R', 'M'],
  was: ['W', 'AH', 'Z'],
  watch: ['W', 'AA', 'CH'],
  water: ['W', 'AO', 'T', 'ER'],
  way: ['W', 'EY'],
  we: ['W', 'IY'],
  weather: ['W', 'EH', 'DH', 'ER'],
  welcome: ['W', 'EH', 'L', 'K', 'AX', 'M'],
  well: ['W', 'EH', 'L'],
  were: ['W', 'ER'],
  what: ['W', 'AH', 'T'],
  whats: ['W', 'AH', 'T', 'S'],
  when: ['W', 'EH', 'N'],
  where: ['W', 'EH', 'R'],
  which: ['W', 'IH', 'CH'],
  while: ['W', 'AY', 'L'],
  who: ['HH', 'UW'],
  why: ['W', 'AY'],
  will: ['W', 'IH', 'L'],
  with: ['W', 'IH', 'TH'],
  wonderful: ['W', 'AH', 'N', 'D', 'ER', 'F', 'AX', 'L'],
  word: ['W', 'ER', 'D'],
  words: ['W', 'ER', 'D', 'Z'],
  work: ['W', 'ER', 'K'],
  world: ['W', 'ER', 'L', 'D'],
  would: ['W', 'UH', 'D'],
  yes: ['Y', 'EH', 'S'],
  you: ['Y', 'UW'],
  your: ['Y', 'AO', 'R'],
  youre: ['Y', 'AO', 'R'],
  zoo: ['Z', 'UW'],
};

/** Rule-based English Grapheme-to-Phoneme (G2P) fallback */
function wordToPhonemes(rawWord: string): PhonemeToken[] {
  const clean = rawWord.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return [];
  if (LEXICON[clean]) {
    return LEXICON[clean];
  }

  const out: PhonemeToken[] = [];
  const len = clean.length;
  let i = 0;

  while (i < len) {
    const ch = clean[i];
    const next = clean[i + 1] ?? '';
    const next2 = clean[i + 2] ?? '';
    const pair = ch + next;
    const tri = pair + next2;

    // Trigraphs
    if (tri === 'igh') {
      out.push('AY');
      i += 3;
      continue;
    }
    if (tri === 'tch') {
      out.push('CH');
      i += 3;
      continue;
    }
    if (tri === 'tion' || (tri === 'tio' && clean[i + 3] === 'n')) {
      out.push('SH', 'AX', 'N');
      i += 4;
      continue;
    }
    if (tri === 'ing' && i + 3 === len) {
      out.push('IH', 'NG');
      i += 3;
      continue;
    }

    // Consonant digraphs
    if (pair === 'th') {
      out.push(i === 0 && (clean.startsWith('th') && ['e', 'a', 'i', 'o'].includes(next2)) ? 'DH' : 'TH');
      i += 2;
      continue;
    }
    if (pair === 'sh') {
      out.push('SH');
      i += 2;
      continue;
    }
    if (pair === 'ch') {
      out.push('CH');
      i += 2;
      continue;
    }
    if (pair === 'ph') {
      out.push('F');
      i += 2;
      continue;
    }
    if (pair === 'wh') {
      out.push('W');
      i += 2;
      continue;
    }
    if (pair === 'ng') {
      out.push('NG');
      i += 2;
      continue;
    }
    if (pair === 'ck') {
      out.push('K');
      i += 2;
      continue;
    }
    if (pair === 'qu') {
      out.push('K', 'W');
      i += 2;
      continue;
    }
    if (pair === 'kn' && i === 0) {
      out.push('N');
      i += 2;
      continue;
    }
    if (pair === 'wr' && i === 0) {
      out.push('R');
      i += 2;
      continue;
    }

    // Vowel digraphs & diphthongs
    if (pair === 'ai' || pair === 'ay') {
      out.push('EY');
      i += 2;
      continue;
    }
    if (pair === 'ou' || pair === 'ow') {
      out.push(pair === 'ow' && i + 2 === len ? 'OW' : 'AW');
      i += 2;
      continue;
    }
    if (pair === 'oi' || pair === 'oy') {
      out.push('OY');
      i += 2;
      continue;
    }
    if (pair === 'ee' || pair === 'ea') {
      out.push('IY');
      i += 2;
      continue;
    }
    if (pair === 'oo') {
      out.push('UW');
      i += 2;
      continue;
    }
    if (pair === 'oa') {
      out.push('OW');
      i += 2;
      continue;
    }
    if (pair === 'au' || pair === 'aw') {
      out.push('AO');
      i += 2;
      continue;
    }
    if (pair === 'ie' || pair === 'ei') {
      out.push('IY');
      i += 2;
      continue;
    }
    if (pair === 'er' || pair === 'ir' || pair === 'ur') {
      out.push('ER');
      i += 2;
      continue;
    }
    if (pair === 'ar') {
      out.push('AA', 'R');
      i += 2;
      continue;
    }
    if (pair === 'or') {
      out.push('AO', 'R');
      i += 2;
      continue;
    }

    // Silent trailing 'e'
    if (ch === 'e' && i === len - 1 && len > 2) {
      i += 1;
      continue;
    }

    // Magic-e long vowel check (e.g., "time", "make", "home")
    const hasMagicE =
      i + 2 === len - 1 &&
      !'aeiou'.includes(next) &&
      clean[len - 1] === 'e';

    if (ch === 'a') {
      out.push(hasMagicE ? 'EY' : 'AE');
    } else if (ch === 'e') {
      out.push(hasMagicE ? 'IY' : 'EH');
    } else if (ch === 'i') {
      out.push(hasMagicE ? 'AY' : 'IH');
    } else if (ch === 'o') {
      out.push(hasMagicE ? 'OW' : 'AA');
    } else if (ch === 'u') {
      out.push(hasMagicE ? 'UW' : 'AH');
    } else if (ch === 'y') {
      out.push(i === 0 ? 'Y' : i === len - 1 && len <= 3 ? 'AY' : 'IY');
    } else if (ch === 'p') {
      out.push('P');
    } else if (ch === 'b') {
      out.push('B');
    } else if (ch === 'm') {
      out.push('M');
    } else if (ch === 'f') {
      out.push('F');
    } else if (ch === 'v') {
      out.push('V');
    } else if (ch === 't') {
      out.push('T');
    } else if (ch === 'd') {
      out.push('D');
    } else if (ch === 'n') {
      out.push('N');
    } else if (ch === 'l') {
      out.push('L');
    } else if (ch === 's') {
      out.push('S');
    } else if (ch === 'z') {
      out.push('Z');
    } else if (ch === 'c') {
      out.push('eiy'.includes(next) ? 'S' : 'K');
    } else if (ch === 'k') {
      out.push('K');
    } else if (ch === 'g') {
      out.push('eiy'.includes(next) ? 'JH' : 'G');
    } else if (ch === 'j') {
      out.push('JH');
    } else if (ch === 'r') {
      out.push('R');
    } else if (ch === 'w') {
      out.push('W');
    } else if (ch === 'h') {
      out.push('HH');
    } else if (ch === 'x') {
      out.push('K', 'S');
    }

    // Collapse double identical consonants (e.g. "tt", "ss", "ll")
    if (next === ch && !'aeiou'.includes(ch)) {
      i += 2;
    } else {
      i += 1;
    }
  }

  return out;
}

/**
 * Build a timed viseme timeline from spoken English text.
 * Diphthongs are split into two consecutive viseme glide segments.
 */
export function buildVisemeTimeline(text: string, targetDurationMs?: number): {
  segments: VisemeSegment[];
  totalDurationMs: number;
} {
  const segments: VisemeSegment[] = [];
  let cursorMs = 30; // Short initial lead-in

  // Initial rest
  segments.push({
    startMs: 0,
    endMs: cursorMs,
    visemeId: 'V00',
    phoneme: '·',
    word: '',
    charIndex: 0,
  });

  const tokenRegex = /([A-Za-z']+)|([.,!?;:—-]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    const wordToken = match[1];
    const punctToken = match[2];
    const charIndex = match.index;

    if (wordToken) {
      const phonemes = wordToPhonemes(wordToken);
      for (const ph of phonemes) {
        const spec = PHONEME_MAP[ph];
        for (const sub of spec.visemes) {
          const segDur = Math.max(28, spec.baseWeightMs * sub.ratio);
          segments.push({
            startMs: cursorMs,
            endMs: cursorMs + segDur,
            visemeId: sub.id,
            phoneme: sub.ipa,
            word: wordToken,
            charIndex,
          });
          cursorMs += segDur;
        }
      }
      // Micro inter-word relaxation gap
      const gap = 22;
      segments.push({
        startMs: cursorMs,
        endMs: cursorMs + gap,
        visemeId: 'V00',
        phoneme: '·',
        word: wordToken,
        charIndex,
      });
      cursorMs += gap;
    } else if (punctToken) {
      const pauseMs = /[.!?]/.test(punctToken) ? 260 : 140;
      segments.push({
        startMs: cursorMs,
        endMs: cursorMs + pauseMs,
        visemeId: 'V00',
        phoneme: '·',
        word: '',
        charIndex,
      });
      cursorMs += pauseMs;
    }
  }

  // Trailing rest
  const tailMs = 90;
  segments.push({
    startMs: cursorMs,
    endMs: cursorMs + tailMs,
    visemeId: 'V00',
    phoneme: '·',
    word: '',
    charIndex: text.length,
  });
  cursorMs += tailMs;

  if (targetDurationMs && targetDurationMs > 120 && cursorMs > 0) {
    return rescaleTimeline(segments, targetDurationMs);
  }

  return {segments, totalDurationMs: cursorMs};
}

export function rescaleTimeline(
  segments: VisemeSegment[],
  targetDurationMs: number
): {segments: VisemeSegment[]; totalDurationMs: number} {
  if (segments.length === 0 || targetDurationMs <= 0) {
    return {segments, totalDurationMs: Math.max(0, targetDurationMs)};
  }
  const currentTotal = segments[segments.length - 1].endMs || 1;
  const scale = targetDurationMs / currentTotal;
  const scaled = segments.map((s) => ({
    ...s,
    startMs: s.startMs * scale,
    endMs: s.endMs * scale,
  }));
  return {segments: scaled, totalDurationMs: targetDurationMs};
}

/**
 * Maps spoken viseme segments strictly onto the actual audible speech window
 * [speechStartMs, speechEndMs] of a decoded TTS audio file, with real interior
 * pause awareness (non-linear cumulative speech-activity warping) so:
 * 1) Leading & trailing WAV silence become pure V00 rest (mouth NEVER moves after sound stops),
 * 2) Mid-sentence breaths & pauses in long scripts stay tightly aligned to the real voice.
 */
export function alignTimelineToAudioEnvelope(
  segments: VisemeSegment[],
  envelope: Float32Array,
  binMs: number,
  totalDurationMs: number,
  speechStartMs: number,
  speechEndMs: number
): {segments: VisemeSegment[]; totalDurationMs: number} {
  if (segments.length === 0 || totalDurationMs <= 0) {
    return {segments, totalDurationMs: Math.max(0, totalDurationMs)};
  }

  // Strip synthetic leading & trailing V00 padding so we map strictly the spoken content
  let firstSpokenIdx = 0;
  while (firstSpokenIdx < segments.length && segments[firstSpokenIdx].visemeId === 'V00') {
    firstSpokenIdx++;
  }
  let lastSpokenIdx = segments.length - 1;
  while (lastSpokenIdx >= firstSpokenIdx && segments[lastSpokenIdx].visemeId === 'V00') {
    lastSpokenIdx--;
  }

  if (firstSpokenIdx > lastSpokenIdx || speechEndMs <= speechStartMs + 40) {
    return rescaleTimeline(segments, totalDurationMs);
  }

  const core = segments.slice(firstSpokenIdx, lastSpokenIdx + 1);
  const coreOrigin = core[0].startMs;
  const coreSpan = Math.max(1, core[core.length - 1].endMs - coreOrigin);

  // Build cumulative active-speech weight across [speechStartMs, speechEndMs]
  // Spoken bins (above silence floor) advance timeline rapidly; interior silent pauses advance minimally.
  const startBin = Math.max(0, Math.floor(speechStartMs / binMs));
  const endBin = Math.min(envelope.length - 1, Math.ceil(speechEndMs / binMs));
  const binCount = Math.max(1, endBin - startBin + 1);

  const cumWeight = new Float32Array(binCount + 1);
  let totalWeight = 0;
  for (let i = 0; i < binCount; i++) {
    const e = envelope[startBin + i] ?? 0;
    // Active speech gets weight proportional to presence; silent gaps get tiny floor weight
    const w = e >= 0.06 ? 0.65 + Math.min(1, e) * 0.35 : 0.06;
    totalWeight += w;
    cumWeight[i + 1] = totalWeight;
  }

  // Map normalized phonetic progress u in [0, 1] -> exact audio millisecond via binary search
  const mapProgressToAudioMs = (u: number): number => {
    const clampedU = Math.max(0, Math.min(1, u));
    if (totalWeight <= 1e-6) {
      return speechStartMs + clampedU * (speechEndMs - speechStartMs);
    }
    const targetW = clampedU * totalWeight;
    let lo = 0;
    let hi = binCount;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumWeight[mid] < targetW) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const idx = Math.max(1, Math.min(binCount, lo));
    const w0 = cumWeight[idx - 1];
    const w1 = cumWeight[idx];
    const frac = w1 > w0 ? (targetW - w0) / (w1 - w0) : 0;
    const ms = (startBin + (idx - 1) + frac) * binMs;
    return Math.max(speechStartMs, Math.min(speechEndMs, ms));
  };

  const aligned: VisemeSegment[] = [];

  if (speechStartMs > 1) {
    aligned.push({
      startMs: 0,
      endMs: speechStartMs,
      visemeId: 'V00',
      phoneme: '·',
      word: '',
      charIndex: 0,
    });
  }

  for (const seg of core) {
    const u0 = (seg.startMs - coreOrigin) / coreSpan;
    const u1 = (seg.endMs - coreOrigin) / coreSpan;
    const mappedStart = mapProgressToAudioMs(u0);
    const mappedEnd = Math.max(mappedStart + 1, mapProgressToAudioMs(u1));
    aligned.push({
      ...seg,
      startMs: mappedStart,
      endMs: mappedEnd,
    });
  }

  const finalTextIndex = segments[segments.length - 1]?.charIndex ?? 0;
  if (totalDurationMs > speechEndMs + 1) {
    aligned.push({
      startMs: speechEndMs,
      endMs: totalDurationMs,
      visemeId: 'V00',
      phoneme: '·',
      word: '',
      charIndex: finalTextIndex,
    });
  }

  return {segments: aligned, totalDurationMs};
}

export function createNeutralWeightMap(): VisemeWeightMap {
  return {
    V00: 1,
    V01: 0,
    V02: 0,
    V03: 0,
    V04: 0,
    V05: 0,
    V06: 0,
    V07: 0,
    V08: 0,
    V09: 0,
    V10: 0,
  };
}

export function querySegmentAtTime(
  segments: VisemeSegment[],
  timeMs: number
): VisemeSegment | null {
  if (segments.length === 0 || timeMs < 0) return null;
  // Binary search for O(log n) lookup at 30 FPS
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (timeMs < seg.startMs) {
      hi = mid - 1;
    } else if (timeMs >= seg.endMs) {
      lo = mid + 1;
    } else {
      return seg;
    }
  }
  return null;
}

export const ANTICIPATION_OFFSET_MS = 22;
export const TWO_TAP_DELTA_MS = 28;
export const DEFAULT_CRISPNESS = 0.74;
export const DEFAULT_ARTICULATION_INTENSITY = 0.75;

/**
 * Blur-free conversational phonetic reduction:
 * Real human speech reduces rapid/unstressed extreme mouth shapes toward calm mid-open shapes
 * (V07/V08/V09) rather than hitting theatrical peaks on every syllable.
 * Operates at the viseme-selection stage so every rendered frame stays 100% opaque and crisp.
 */
const EXTREME_VISEME_RELAXATION: Partial<
  Record<
    VisemeId,
    {
      relaxedTarget: VisemeId;
      baseMinMs: number;
      calmScaleMs: number;
    }
  >
> = {
  V02: {relaxedTarget: 'V07', baseMinMs: 55, calmScaleMs: 120},
  V03: {relaxedTarget: 'V09', baseMinMs: 50, calmScaleMs: 105},
  V04: {relaxedTarget: 'V07', baseMinMs: 50, calmScaleMs: 110},
  V05: {relaxedTarget: 'V09', baseMinMs: 42, calmScaleMs: 75},
  V06: {relaxedTarget: 'V07', baseMinMs: 55, calmScaleMs: 95},
  V10: {relaxedTarget: 'V08', baseMinMs: 55, calmScaleMs: 100},
};

function resolveConversationalViseme(
  seg: VisemeSegment | null,
  sampleMs: number,
  articulationIntensity: number
): VisemeId {
  if (!seg) return 'V00';
  const clamped = Math.max(0.4, Math.min(1.0, articulationIntensity));
  if (clamped >= 0.96) return seg.visemeId;

  const rule = EXTREME_VISEME_RELAXATION[seg.visemeId];
  if (!rule) return seg.visemeId;

  // calmness: 0.0 at 100% Enunciated -> ~0.42 at 75% Natural -> 1.0 at 40% Calm
  const calmness = (1 - clamped) / 0.6;
  const segDur = Math.max(0, seg.endMs - seg.startMs);
  const durationThreshold = rule.baseMinMs + calmness * rule.calmScaleMs;

  if (segDur < durationThreshold) {
    return rule.relaxedTarget;
  }

  // In calm conversational ranges (< 68%), trim the entry/exit shoulders of extreme poses
  // so big shapes only peak briefly at the center of stressed syllables
  if (calmness > 0.52 && segDur > 0) {
    const progress = (sampleMs - seg.startMs) / segDur;
    const shoulder = 0.16 + (calmness - 0.52) * 0.25; // up to ~28% on each side
    if (progress < shoulder || progress > 1 - shoulder) {
      return rule.relaxedTarget;
    }
  }

  return seg.visemeId;
}

/**
 * Evaluates current coarticulated viseme weights using:
 * - 55ms anticipation offset
 * - Blur-free conversational phonetic reduction driven by articulationIntensity (0.40–1.00)
 * - Two-tap coarticulation (t + 40ms)
 * - Forward exponential low-pass smoothing: crispness * raw + (1 - crispness) * prev
 * - In 'crisp' mode: keeps top 2 visemes and snaps cleanly to 100% single frame when top >= 0.85
 * - In 'snap' mode: outputs pure 100% dominant keyframe (zero cross-fade)
 * - In 'warp' mode: keeps top 2-3 visemes (weight > 0.02) renormalized to 1.0
 */
export function evaluateCoarticulatedVisemes(params: {
  segments: VisemeSegment[];
  audioClockMs: number;
  isPlaying: boolean;
  prevSmoothed: VisemeWeightMap;
  manualOverride: VisemeId | null;
  blendMode?: 'crisp' | 'warp' | 'snap';
  crispness?: number;
  articulationIntensity?: number;
  audioEnergy?: number | null; // Optional real-time 0..1 loudness at audioClockMs for hard silence gating
}): {
  smoothed: VisemeWeightMap;
  active: ActiveVisemeWeight[];
  currentWord: string;
  currentPhoneme: string;
} {
  const {
    segments,
    audioClockMs,
    isPlaying,
    prevSmoothed,
    manualOverride,
    blendMode = 'crisp',
    crispness = DEFAULT_CRISPNESS,
    articulationIntensity = DEFAULT_ARTICULATION_INTENSITY,
    audioEnergy = null,
  } = params;

  const raw: VisemeWeightMap = {
    V00: 0,
    V01: 0,
    V02: 0,
    V03: 0,
    V04: 0,
    V05: 0,
    V06: 0,
    V07: 0,
    V08: 0,
    V09: 0,
    V10: 0,
  };

  let currentWord = '';
  let currentPhoneme = '·';

  // Hard real-time silence gate: if real WAV audio energy is silent right now, close mouth to V00 immediately
  const isAudioSilentNow =
    audioEnergy !== null && audioEnergy !== undefined && audioEnergy < 0.045;

  if (manualOverride) {
    raw[manualOverride] = 1;
    currentPhoneme = manualOverride;
    currentWord = 'Manual scrub';
  } else if (isPlaying && segments.length > 0 && !isAudioSilentNow) {
    const t0 = audioClockMs + ANTICIPATION_OFFSET_MS;
    const t1 = t0 + TWO_TAP_DELTA_MS;

    const seg0 = querySegmentAtTime(segments, t0);
    const seg1 = querySegmentAtTime(segments, t1);

    const v0: VisemeId = resolveConversationalViseme(seg0, t0, articulationIntensity);
    const v1: VisemeId = resolveConversationalViseme(seg1, t1, articulationIntensity);

    if (blendMode === 'snap') {
      raw[v0] = 1;
    } else {
      // Slightly favor current tap (0.72 / 0.28) in crisp mode so target phonemes hit clean peaks
      const tap0 = blendMode === 'crisp' ? 0.72 : 0.6;
      raw[v0] += tap0;
      raw[v1] += 1 - tap0;
    }

    if (seg0) {
      currentWord = seg0.word;
      currentPhoneme = seg0.phoneme;
    }
  } else {
    // Clean, rapid return to V00 during silence or after audio finishes
    raw.V00 = 1;
  }

  // Forward exponential low-pass filter: snap shut quickly on silence so mouth never lingers after voice stops
  const clampedCrisp = Math.max(0.35, Math.min(0.98, crispness));
  const isClosingToSilence = !manualOverride && (!isPlaying || isAudioSilentNow);
  const responseAlpha = manualOverride
    ? 0.92
    : isClosingToSilence
      ? 0.88
      : blendMode === 'snap'
        ? 0.96
        : clampedCrisp;

  const smoothed = {} as VisemeWeightMap;
  for (const id of VISEME_IDS) {
    const val = responseAlpha * raw[id] + (1 - responseAlpha) * (prevSmoothed[id] ?? 0);
    // Cleanly zero out tiny residual weights during silence so mouth returns 100% to V00 rest
    smoothed[id] = isClosingToSilence && id !== 'V00' && val < 0.08 ? 0 : val;
  }
  if (isClosingToSilence && smoothed.V00 > 0.92) {
    smoothed.V00 = 1;
  }

  const maxActive = blendMode === 'snap' ? 1 : blendMode === 'crisp' ? 2 : 3;
  const minWeight = blendMode === 'crisp' ? 0.04 : 0.02;

  const candidates: ActiveVisemeWeight[] = VISEME_IDS.map((id) => ({
    id,
    weight: smoothed[id],
  }))
    .filter((entry) => entry.weight > minWeight)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxActive);

  if (candidates.length === 0) {
    candidates.push({id: 'V00', weight: 1});
  } else {
    const total = candidates.reduce((sum, item) => sum + item.weight, 0);
    if (total > 0) {
      for (const item of candidates) {
        item.weight = item.weight / total;
      }
    }
    // Snap to pure unblended photographic frame when one viseme clearly dominates
    if (blendMode === 'crisp' && candidates.length > 1 && candidates[0].weight >= 0.85) {
      candidates.splice(1);
      candidates[0].weight = 1;
    }
  }

  return {
    smoothed,
    active: candidates,
    currentWord,
    currentPhoneme,
  };
}
