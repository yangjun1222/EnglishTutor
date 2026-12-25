import React, {useEffect, useState} from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  Eye,
  Film,
  HardDrive,
  Headphones,
  HelpCircle,
  Image as ImageIcon,
  Users,
  Maximize2,
  MessageSquare,
  Mic,
  Play,
  Server,
  Sliders,
  Sparkles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {useLanguage} from '../i18n/LanguageContext';

interface HelpGuideViewProps {
  onOpenLiveTutor: () => void;
  onOpenAssetFactory: () => void;
}

interface ScreenshotItem {
  id: string;
  src: string;
  title: string;
  caption: string;
  tag: string;
}

function ScreenshotFrame({
  item,
  onZoom,
  zoomLabel,
}: {
  item: ScreenshotItem;
  onZoom: (item: ScreenshotItem) => void;
  zoomLabel: string;
}) {
  const [hasError, setHasError] = useState(false);

  return (
    <figure className="bg-[#0B0F17] border border-[#233045] rounded-xl overflow-hidden flex flex-col">
      <div className="relative aspect-[16/10] bg-[#080B11] border-b border-[#1B2536] overflow-hidden group">
        {hasError ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-[#6C7C94]">
            <ImageIcon className="w-8 h-8 mb-2 text-[#233045]" />
            <span className="text-xs font-medium text-[#98A8BF]">{item.title}</span>
            <span className="text-[11px] mt-1">{item.src}</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onZoom(item)}
            className="w-full h-full block text-left relative cursor-zoom-in focus:outline-none"
            aria-label={`${zoomLabel}: ${item.title}`}
          >
            <img
              src={item.src}
              alt={item.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setHasError(true)}
              className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.015]"
            />
            <span className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0B0F17]/90 border border-[#233045] text-[11px] font-medium text-[#E8EEF7] opacity-0 group-hover:opacity-100 transition-opacity">
              <Maximize2 className="w-3 h-3 text-[#38BDF8]" />
              {zoomLabel}
            </span>
          </button>
        )}
      </div>
      <figcaption className="p-3.5 space-y-1">
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#6C7C94]">
          <span className="text-[#38BDF8]">{item.tag}</span>
          <button
            type="button"
            onClick={() => onZoom(item)}
            className="text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap"
          >
            {zoomLabel}
          </button>
        </div>
        <div className="text-sm font-semibold text-[#E8EEF7]">{item.title}</div>
        <p className="text-xs text-[#98A8BF] leading-relaxed">{item.caption}</p>
      </figcaption>
    </figure>
  );
}

function CopyCommandBlock({
  label,
  code,
  copyLabel,
  copiedLabel,
}: {
  label: string;
  code: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="bg-[#080B11] border border-[#1B2536] rounded-xl overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[#1B2536] flex items-center justify-between gap-2 bg-[#0B0F17]">
        <span className="text-[11px] font-mono text-[#98A8BF]">{label}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#131A26] hover:bg-[#192232] border border-[#233045] text-[11px] text-[#E8EEF7] transition-colors whitespace-nowrap shrink-0"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#34D399]" />
              <span className="text-[#34D399]">{copiedLabel}</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3 text-[#38BDF8]" />
              <span>{copyLabel}</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono leading-relaxed text-[#E2E8F0] overflow-x-auto">
        {code}
      </pre>
    </div>
  );
}

export function HelpGuideView({
  onOpenLiveTutor,
  onOpenAssetFactory,
}: HelpGuideViewProps) {
  const {bi} = useLanguage();
  const [zoomedItem, setZoomedItem] = useState<ScreenshotItem | null>(null);

  useEffect(() => {
    if (!zoomedItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomedItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedItem]);

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  };

  const screenshots: Record<string, ScreenshotItem> = {
    liveOverview: {
      id: 'live-overview',
      src: '/help/help-live-tutor.png',
      tag: bi('LIVE TUTOR · WORKSPACE', '实时外教 · 主界面'),
      title: bi(
        'Live Tutor Studio & Speaking Practice Uploader',
        '实时外教演播室与学习笔记上传区'
      ),
      caption: bi(
        'Left side shows the 30 FPS digital human canvas, close-up toggle, TTS selector, and talking speed presets. Right side defaults to .md study lesson preparation.',
        '左侧为 30 FPS 数字人画布、嘴部特写、语音引擎切换与 4 档语速调节；右侧默认进入 .md 学习资料口语练习工作区。'
      ),
    },
    debugPanel: {
      id: 'debug-panel',
      src: '/help/help-debug-panel.png',
      tag: bi('LEFT POP-OUT DRAWER', '左侧弹出调试面板'),
      title: bi(
        'Real-Time Telemetry & Manual Viseme Inspector',
        '实时参数面板与手动口型调试抽屉'
      ),
      caption: bi(
        'Click the left edge tab to slide open FPS/audio clock telemetry, 18-slot viseme weights, micro-motion presets, blend modes, and manual phoneme locking.',
        '点击左侧边缘竖条即可滑出调试面板，查看实时帧率、音频时钟、口型通道权重、头部微动作预设、融合模式，以及手动锁定任意 V00–V10 口型。'
      ),
    },
    drillsChat: {
      id: 'drills-chat',
      src: '/help/help-drills-chat.png',
      tag: bi('SUB-TAB · DRILLS & CHAT', '子标签 · 快速发音与自由对话'),
      title: bi(
        'Pronunciation Drills & Free AI Conversation',
        '重点音素发音训练与自由英文对话'
      ),
      caption: bi(
        'Click any phoneme drill card (/θ/, /f/, /v/, /l/, /uː/) to inspect mouth articulation in close-up, or chat freely with your tutor via voice or keyboard.',
        '点击任意重点音素训练卡（如 /θ/、/f/、/v/、/l/）即可触发精准口型示范，也可在下方直接用麦克风或键盘与外教自由对话。'
      ),
    },
    stage1: {
      id: 'stage-1',
      src: '/help/help-stage1-listening.png',
      tag: bi('STAGE 1 · BLIND LISTENING', '阶段 1 · 盲听输入'),
      title: bi(
        'Blind Listening with Optional Text Curtain & Highlighted Script',
        '盲听输入（默认遮罩隐藏文本 + 生词交互高亮）'
      ),
      caption: bi(
        'Listen first at 1.0× natural speed or 0.7× slow speed without text distractions, then reveal the ~150-word story and click highlighted words for chunk audio.',
        '先以 1.0× 自然语速或 0.7× 清晰慢速纯听微剧本，随后再揭开文本幕布；点击蓝色高亮目标词可查看释义并听取语块发音。'
      ),
    },
    stage2: {
      id: 'stage-2',
      src: '/help/help-stage2-shadowing.png',
      tag: bi('STAGE 2 · PROSODY SHADOWING', '阶段 2 · 语块领读与节奏打分'),
      title: bi(
        'Chunk Shadowing with Live Pitch & Rhythm Comparison',
        '语块逐条领读与动态节奏语调波形对比打分'
      ),
      caption: bi(
        'Focus on one phrase at a time with 3–5s pause countdowns. Turn on Auto Score to compare your pitch contour and rhythm beats against the teacher curve.',
        '一次只聚焦 1 条核心语块，配合 3/4/5 秒跟读停顿与自动录音测分；下方动态对比老师蓝色旋律线与你的绿色/橙色跟读轨迹并实时打分。'
      ),
    },
    stage3: {
      id: 'stage-3',
      src: '/help/help-stage3-freestyle.png',
      tag: bi('STAGE 3 · FREE PRACTICE', '阶段 3 · 自由对练与生词打卡'),
      title: bi(
        '5-Step Guided Speaking (3 Yes/No + 2 Open) & Live Vocab Check-In',
        '3 句是非热身 + 2 句陈述问答与实时生词打卡'
      ),
      caption: bi(
        'Turn on "Start Hands-Free Voice" once to talk across Q1–Q5 without clicking Send: the mic auto-mutes while your tutor speaks, resumes 0.4s after they finish, and auto-sends after a natural pause (1.2s/2.0s/3.0s) with one-click Retry. Keyboard & Yes/No buttons remain available.',
        '开启「自动语音对话」后，全程 Q1–Q5 无需反复点击发送键：老师讲话时自动静音防回声，讲完 0.4 秒自动倾听，说完停顿（支持快 1.2s / 标准 2.0s / 宽松 3.0s 倒计时与一键“重说”）即自动发送；也保留键盘与 Yes/No 快捷按钮。'
      ),
    },
  };

  const navSections = [
    {id: 'sec-overview', label: bi('Overview & Tabs', '核心作用与顶部导航')},
    {id: 'sec-live-stage', label: bi('Live Tutor & Drawers', '实时外教与双抽屉')},
    {id: 'sec-practice', label: bi('3-Stage .md Study', '资料口语训练 3 阶段')},
    {id: 'sec-tutors', label: bi('Choose Tutor', '选择与安装外教')},
    {id: 'sec-workflows', label: bi('Quick Workflows', '典型操作步骤')},
    {id: 'sec-local-tts', label: bi('Models, LLM & Kokoro TTS', '模型、LLM 与本地语音配置')},
    {id: 'sec-local-stt', label: bi('Local STT (SenseVoice / Whisper)', '本地语音识别（STT）')},
  ];

  return (
    <div className="max-w-[1380px] mx-auto px-6 py-8 space-y-10">
      {/* Hero Summary Banner */}
      <section className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="space-y-3 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#38BDF8]">
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span>{bi('USER GUIDE & ARCHITECTURE', '使用手册与功能总览')}</span>
              <span className="text-[#475569]" aria-hidden="true">
                ·
              </span>
              <span className="text-[#98A8BF]">
                {bi(
                  '30 FPS Browser Lip-Sync · User-Configured LLM & TTS · Local IndexedDB',
                  '本地 30 FPS 实时口型 · 自定义 LLM 与多引擎语音 · IndexedDB 离线存储'
                )}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#E8EEF7] font-display">
              {bi(
                'What This App Does & How to Use Every Tab',
                '数字人英语外教：程序作用、全 Tab 说明与操作指南'
              )}
            </h1>
            <p className="text-sm text-[#98A8BF] leading-relaxed">
              {bi(
                'Digital Human Tutor is a real-time 2.5D interactive English speaking studio. It combines responsive browser-side mouth animation (phoneme-to-viseme blending + head micro-motion or optional real-video breathing loop) with your own configured backend LLM (OpenAI-compatible, DeepSeek, Ollama, or Gemini) and dual voice engines (Browser Built-in TTS or Local TTS), 3-stage Markdown study review, and a Virtual Tutor Gallery where you can preview and save your favorite teachers locally.',
                '「数字人英语外教」是一个将本地实时口型驱动与 AI 口语教学闭环结合的交互式英语口语练习平台。前端实时将英文音素合成为自然嘴型动作（支持高清人像与 6–8 秒真人微动视频底片），后端对接由你自主配置的 LLM 大模型（OpenAI 兼容接口、DeepSeek、Ollama 或 Gemini）与双档语音引擎（浏览器自带 TTS / 本地 TTS），帮助你完成“盲听输入 → 语块跟读测分 → 自由对练打卡”的完整训练，并可在「选择外教」页面自由预览和安装喜欢的虚拟外教。'
              )}
            </p>
          </div>

          <div className="flex flex-wrap lg:flex-col items-stretch sm:items-center lg:items-end gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenLiveTutor}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {bi('Open Live Tutor', '进入实时外教')}
            </button>
            <button
              type="button"
              onClick={onOpenAssetFactory}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-[#E8EEF7] text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 text-[#0EA5E9]" />
              {bi('Choose Virtual Tutor', '选择虚拟外教')}
            </button>
          </div>
        </div>

        {/* Core Capabilities 3-Column Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#38BDF8]">
              <Volume2 className="w-4 h-4 shrink-0" />
              {bi('Zero-Jitter Audio-Locked Lip Sync', '音频能量锁定的实时口型')}
            </div>
            <p className="text-xs text-[#98A8BF] leading-relaxed">
              {bi(
                'Parses Network/Local TTS WAV energy envelopes so mouth movement aligns tightly to spoken syllables and closes cleanly during pauses.',
                '直接解析网络/本地 TTS 音频波形能量，确保开口与声音严格同步，停顿与句末自动闭口归位至 V00 静息态。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F59E0B]">
              <BookOpen className="w-4 h-4 shrink-0" />
              {bi('YouTube .md Note Speaking Loop', '学习笔记三阶段口语闭环')}
            </div>
            <p className="text-xs text-[#98A8BF] leading-relaxed">
              {bi(
                'Upload Markdown subtitles + vocabulary to run 1. Blind Listening, 2. Chunk Shadowing with live pitch/rhythm scoring, and 3. Free Practice with auto vocab check-in.',
                '拖入 YouTube 字幕与生词 .md 文件即可生成：盲听输入、语块领读与节奏语调波形测分、以及 5 步自由对练与生词自动打卡。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#34D399]">
              <Users className="w-4 h-4 shrink-0" />
              {bi('Virtual Tutor Gallery & Local Cache', '虚拟外教库与本地离线缓存')}
            </div>
            <p className="text-xs text-[#98A8BF] leading-relaxed">
              {bi(
                'Browse published virtual tutors, preview live lip-sync and voice before installing, and save your favorites to browser IndexedDB for instant offline-ready practice.',
                '在「选择外教」页浏览已发布的虚拟外教，先在线预览语音与实时口型效果，满意后一键保存到本地浏览器（IndexedDB），随时秒开切换。'
              )}
            </p>
          </div>
        </div>

        {/* Section Jump Navigation */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1B2536]">
          <span className="text-[11px] font-mono text-[#6C7C94] mr-1 inline-flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-[#0EA5E9]" />
            {bi('Jump to:', '快速跳转：')}
          </span>
          {navSections.map((sec) => (
            <button
              key={sec.id}
              type="button"
              onClick={() => scrollToSection(sec.id)}
              className="px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-xs text-[#98A8BF] hover:text-[#E8EEF7] transition-colors whitespace-nowrap"
            >
              {sec.label}
            </button>
          ))}
        </div>
      </section>

      {/* Section 1: Top Bar Navigation & Overview */}
      <section
        id="sec-overview"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-6 scroll-mt-24"
      >
        <div className="space-y-1.5">
          <div className="text-[11px] font-mono text-[#38BDF8]">
            {bi('01 · TOP NAVIGATION BAR', '01 · 顶部全局导航栏与外教切换')}
          </div>
          <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
            {bi(
              'Every Top-Bar Tab & Quick Action',
              '顶部导航栏每个 Tab 的作用说明'
            )}
          </h2>
          <p className="text-xs sm:text-sm text-[#98A8BF] leading-relaxed">
            {bi(
              'The sticky header stays visible everywhere in the app so you can switch between Live Tutor and the Tutor Gallery, toggle UI language, open Help, or test lip-sync at any moment.',
              '顶部导航栏在所有页面保持固定，随时在「实时外教」「选择外教」「帮助」和中英文界面之间切换，或一键测试数字人口型。'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-3">
            <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2.5 text-xs">
              <div>
                <div className="font-semibold text-[#E8EEF7]">
                  {bi('1. Live Tutor (实时外教)', '1. 实时外教（主训练台）')}
                </div>
                <p className="text-[#98A8BF] mt-0.5 leading-relaxed">
                  {bi(
                    'The core speaking classroom: digital human stage on the left, .md 3-stage study studio or free chat & phoneme drills on the right.',
                    '核心口语训练界面：左侧是数字人外教实时画面与语音控制，右侧可在「资料口语练习 (.md)」和「快速发音与自由对话」之间切换。'
                  )}
                </p>
              </div>

              <div className="border-t border-[#1B2536] pt-2.5">
                <div className="font-semibold text-[#E8EEF7]">
                  {bi('2. Choose Tutor (选择外教)', '2. 选择外教（外教库与本地安装）')}
                </div>
                <p className="text-[#98A8BF] mt-0.5 leading-relaxed">
                  {bi(
                    'Browse all published virtual teachers, preview their live lip-sync and voice in a modal, and install your favorites to browser local storage for instant switching.',
                    '浏览所有已发布的虚拟外教形象，支持弹窗实时预览口型与试听语音；满意后点击「存到本地」即可持久化保存在浏览器中随时切换。'
                  )}
                </p>
              </div>

              <div className="border-t border-[#1B2536] pt-2.5">
                <div className="font-semibold text-[#E8EEF7]">
                  {bi('3. Help & EN/中文 Toggle', '3. 帮助 & EN / 中文语言切换')}
                </div>
                <p className="text-[#98A8BF] mt-0.5 leading-relaxed">
                  {bi(
                    'Open this illustrated Help tab anytime, or switch the entire UI between Chinese and English without interrupting your lesson.',
                    '随时进入本「帮助」手册查阅图文说明，或一键在中/英文界面之间切换，不影响正在进行的课程进度。'
                  )}
                </p>
              </div>

              <div className="border-t border-[#1B2536] pt-2.5">
                <div className="font-semibold text-[#38BDF8]">
                  {bi('4. Test Lip-Sync (测试口型)', '4. 测试口型（右上角快捷按钮）')}
                </div>
                <p className="text-[#98A8BF] mt-0.5 leading-relaxed">
                  {bi(
                    'Immediately jumps to Live Tutor and speaks a calibration sentence packed with /θ/, /f/, /v/, and /aɪ/ so you can inspect mouth sync right away.',
                    '无论当前在哪个页面，点击后都会立刻回到实时外教并朗读一段包含 /θ/、/f/、/v/、/aɪ/ 音素的测试句，方便即时验收口型与贴合效果。'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <ScreenshotFrame
              item={screenshots.liveOverview}
              onZoom={setZoomedItem}
              zoomLabel={bi('Zoom', '放大查看')}
            />
          </div>
        </div>
      </section>

      {/* Section 2: Live Tutor Stage, Debug Drawer & Free Chat */}
      <section
        id="sec-live-stage"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-6 scroll-mt-24"
      >
        <div className="space-y-1.5">
          <div className="text-[11px] font-mono text-[#38BDF8]">
            {bi('02 · LIVE TUTOR & LEFT DEBUG DRAWER', '02 · 实时外教控制台、左侧调试抽屉与自由对话')}
          </div>
          <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
            {bi(
              'Digital Human Stage, Speech Controls & Drills / Free Chat',
              '数字人控制栏、左侧弹出参数面板与「快速发音与自由对话」'
            )}
          </h2>
        </div>

        {/* Controls breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-3.5 space-y-1">
            <div className="font-semibold text-[#E8EEF7]">
              {bi('Tutor Switcher & Living Video', '外教快捷切换与动态底片')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Switch between your locally installed virtual tutors right above the canvas, toggle Living Video ON/OFF, or click "+ More Tutors" to install new ones.',
                '画布上方可一键切换已安装到本地的虚拟外教、开关「动态底片」或演示模式，点击「+ 选择外教」可随时去外教库添加新老师。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-3.5 space-y-1">
            <div className="font-semibold text-[#E8EEF7]">
              {bi('Close-Up & Talking Speed', '发音嘴部特写 & 4 档语速')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Zoom into the lower face to inspect teeth/lip contact. Choosing 0.5× or 0.7× automatically requests clearer articulation for beginners.',
                '点击「发音嘴部特写」放大唇齿细节；语速提供 0.5× / 0.7× / 0.85× / 1.0×，选择 ≤0.7× 时会同步请求更清晰的慢速咬字。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-3.5 space-y-1">
            <div className="font-semibold text-[#E8EEF7]">
              {bi('2-Way Voice Engine Switch', '双档语音切换（浏览器 TTS / 本地 TTS）')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Switch freely between zero-setup Browser Built-in TTS (Web Speech API — instant start, no config needed, though lip-sync is less accurate) and Local TTS (e.g. Kokoro-82M WAV — accurate PCM energy-envelope lip-sync, with higher synthesis latency on long passages).',
                '可在「浏览器自带 TTS（免配置、即开即用，但口型同步精度一般，长句容易偏快）」与「本地 TTS（如 Kokoro-82M，口型同步精准，但长段落合成耗时更长）」之间一键切换。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-3.5 space-y-1">
            <div className="font-semibold text-[#E8EEF7]">
              {bi('Two Separate Left Drawers', '左侧双抽屉：口型调试 vs 模型配置')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Open "Debug & Visemes" for FPS, blend modes, and V00–V10 scrubbing, or open the separate "Models & Voice" drawer to configure Backend LLM (URL & model), Browser TTS, and Local TTS.',
                '左侧边缘提供两个独立抽屉：「实时参数与口型调试」负责帧率监控与手动固定 V00–V10 口型；「模型与语音配置」专门配置后台 LLM（URL 与模型名）、浏览器 TTS 与本地 TTS。'
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <ScreenshotFrame
            item={screenshots.debugPanel}
            onZoom={setZoomedItem}
            zoomLabel={bi('Zoom', '放大查看')}
          />
          <ScreenshotFrame
            item={screenshots.drillsChat}
            onZoom={setZoomedItem}
            zoomLabel={bi('Zoom', '放大查看')}
          />
        </div>

        <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <Sliders className="w-4 h-4 text-[#0EA5E9] shrink-0 mt-0.5" />
            <div className="text-[#98A8BF] leading-relaxed">
              <strong className="text-[#E8EEF7]">
                {bi('Right Workspace Switcher:', '右侧双模式切换：')}
              </strong>{' '}
              {bi(
                'Use "Study Practice (.md)" for structured review from your Markdown notes, or switch to "Drills & Free Chat" for instant phoneme articulation cards and open-ended English conversation via mic or keyboard.',
                '右侧顶部随时切换「资料口语练习 (.md)」（基于笔记三阶段精练）与「快速发音与自由对话」（内置 /θ/ /v/ /æ/ 等发音训练卡与实时自由对话，支持麦克风或文字输入）。'
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: 3-Stage Study Practice Studio */}
      <section
        id="sec-practice"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-6 scroll-mt-24"
      >
        <div className="space-y-1.5">
          <div className="text-[11px] font-mono text-[#38BDF8]">
            {bi('03 · STUDY PRACTICE (.MD) — 3 TEACHING STAGES', '03 · 资料口语练习 (.md) — 三阶段口语训练闭环')}
          </div>
          <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
            {bi(
              'Blind Listening → Chunk Shadowing & Prosody Scoring → Free Practice',
              '上传 YouTube 字幕与生词笔记后自动生成的 3 个核心训练阶段'
            )}
          </h2>
          <p className="text-xs sm:text-sm text-[#98A8BF] leading-relaxed">
            {bi(
              'Configure your Backend LLM first in the left "Models & Voice" drawer, then drag any .md / .txt study file (or click "Try Sample YouTube Notes") to generate 5–8 target vocabulary chunks, a ~150-word natural story, and 5 scaffolded speaking questions.',
              '先在左侧「模型与语音配置」抽屉填好后台 LLM 地址与模型名，再拖入包含字幕与生词的 .md / .txt 文件（或点击“加载示例 YouTube 笔记”试跑），你的 LLM 会先备课提炼核心语块、生成约 150 词的自然微剧本与 5 道阶梯对话题，并开放以下 3 个可自由切换的阶段：'
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Stage 1 */}
          <div className="space-y-3">
            <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#38BDF8]">
                <Headphones className="w-4 h-4 shrink-0" />
                {bi('Stage 1 · Blind Listening', '1. 盲听输入')}
              </div>
              <ul className="text-xs text-[#98A8BF] space-y-1.5 leading-relaxed list-disc pl-4">
                <li>
                  {bi(
                    'Micro-script text stays hidden behind a curtain by default to train pure ear comprehension.',
                    '默认以幕布遮罩隐藏文本，强制先通过耳朵抓取大意。'
                  )}
                </li>
                <li>
                  {bi(
                    'Switch between 1.0× Natural and 0.7× Slow playback at one click.',
                    '支持「1.0× 自然盲听」与「0.7× 慢速重听」一键切换。'
                  )}
                </li>
                <li>
                  {bi(
                    'Reveal text to view highlighted target words; click any blue word to hear its collocation.',
                    '点击「揭开/隐藏文本」后可查看中文释义，点按蓝色目标词可直接朗读对应语块。'
                  )}
                </li>
              </ul>
            </div>
            <ScreenshotFrame
              item={screenshots.stage1}
              onZoom={setZoomedItem}
              zoomLabel={bi('Zoom', '放大查看')}
            />
          </div>

          {/* Stage 2 */}
          <div className="space-y-3">
            <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F59E0B]">
                <Activity className="w-4 h-4 shrink-0" />
                {bi('Stage 2 · Chunk Shadowing', '2. 语块领读与节奏打分')}
              </div>
              <ul className="text-xs text-[#98A8BF] space-y-1.5 leading-relaxed list-disc pl-4">
                <li>
                  {bi(
                    'Spotlights one phrase at a time with 3s / 4s / 5s pause windows and Auto-Play All.',
                    '每次只聚光灯展示 1 条语块，支持 3s / 4s / 5s 停顿设置与「自动连读」。'
                  )}
                </li>
                <li>
                  {bi(
                    'Auto Score ON records your voice right after the teacher and plots your live green/amber/red melody against the blue teacher curve.',
                    '开启「自动测分」或点击「录音测分」，动态画布实时对比老师蓝线与你的语调起伏及重音节拍。'
                  )}
                </li>
                <li>
                  {bi(
                    'Gives separate Rhythm, Intonation, and Overall scores plus your recorded audio playback.',
                    '输出「综合 / 节奏 / 语调」三项分数与改进提示，并支持回听自己的录音。'
                  )}
                </li>
              </ul>
            </div>
            <ScreenshotFrame
              item={screenshots.stage2}
              onZoom={setZoomedItem}
              zoomLabel={bi('Zoom', '放大查看')}
            />
          </div>

          {/* Stage 3 */}
          <div className="space-y-3">
            <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#34D399]">
                <MessageSquare className="w-4 h-4 shrink-0" />
                {bi('Stage 3 · Free Practice', '3. 自由对练与生词打卡')}
              </div>
              <ul className="text-xs text-[#98A8BF] space-y-1.5 leading-relaxed list-disc pl-4">
                <li>
                  {bi(
                    'Q1–Q3 Yes/No warm-ups (speak "Yes"/"No", tap quick chips, or type) lead into Q4–Q5 open questions.',
                    'Q1–Q3 为是非热身题（可直接麦克风说 "Yes"/"No"、点选快捷按钮或键盘输入），随后过渡到 Q4–Q5 陈述问答。'
                  )}
                </li>
                <li>
                  {bi(
                    'Tutor provides gentle Natural Recasting boxes instead of harsh grammar lectures.',
                    '老师回复内嵌「地道复述建议（Natural Recast）」，用自然母语表达示范帮你升级句子。'
                  )}
                </li>
                <li>
                  {bi(
                    'Right-hand Target Word checklist auto-checks words as soon as you speak or type them.',
                    '右侧「生词打卡清单」会在你开口用出目标生词时自动勾选打卡，也可点击小喇叭重听语块。'
                  )}
                </li>
              </ul>
            </div>
            <ScreenshotFrame
              item={screenshots.stage3}
              onZoom={setZoomedItem}
              zoomLabel={bi('Zoom', '放大查看')}
            />
          </div>
        </div>
      </section>

      {/* Section 4: Choose Tutor (Virtual Tutor Gallery & Local Storage) */}
      <section
        id="sec-tutors"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-6 scroll-mt-24"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="text-[11px] font-mono text-[#38BDF8]">
              {bi('04 · CHOOSE TUTOR — VIRTUAL TUTOR GALLERY', '04 · 选择外教 — 虚拟外教浏览、预览与本地安装')}
            </div>
            <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
              {bi(
                'How to Preview, Install & Manage Virtual English Tutors',
                '如何挑选、预览并保存你喜欢的虚拟外教到本地浏览器'
              )}
            </h2>
            <p className="text-xs sm:text-sm text-[#98A8BF] leading-relaxed">
              {bi(
                'No complex asset authoring required. Open the "Choose Tutor" page to browse curated virtual teachers, test their live voice and lip-sync in a preview modal, and save your favorites into your browser’s IndexedDB for instant offline-ready use.',
                '无需繁琐的素材制作操作。进入顶部「选择外教」页面即可浏览已发布的虚拟外教，先在线预览语音与实时口型动画，满意后再一键安装保存到当前浏览器的本地存储（IndexedDB）中。'
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenAssetFactory}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-[#0B0F17] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {bi('Open Choose Tutor', '前往选择外教')}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[#38BDF8]">
              <Users className="w-4 h-4 shrink-0" />
              {bi('01. Browse & Filter Gallery', '01. 浏览与筛选外教库')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'View each tutor’s portrait, gender & age, accent style, short bio, tags, and whether a Living Video breathing loop is included. Filter between "All" and "Saved Locally".',
                '每张外教卡片清晰展示头像、性别与年龄、口音风格、简介标签以及是否带「动态底片」，顶部支持在「全部外教」与「本地已保存」之间筛选。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[#F59E0B]">
              <Eye className="w-4 h-4 shrink-0" />
              {bi('02. Live Voice & Lip-Sync Preview', '02. 在线实时预览与试听')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Click "Preview" on any card to open the interactive preview modal. Watch natural blinking and tap "Play Voice & Lip-Sync Preview" to audition the tutor before saving.',
                '点击卡片上的「预览效果」打开实时演播弹窗，点击「试听语音与口型动画」即可现场听声音、看口型，先验货再决定是否安装。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[#34D399]">
              <Download className="w-4 h-4 shrink-0" />
              {bi('03. Save to Local Browser Storage', '03. 一键保存到本地浏览器')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Click "Install" (or "Save to Local Browser & Use" in the preview modal) to download the portrait, viseme frames, and video into IndexedDB with a live progress bar.',
                '满意后点击「存到本地」或弹窗里的「满意，保存到本地浏览器并使用」，系统会带进度条将底图、口型帧和动态视频完整缓存到本地 IndexedDB。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-[#E8EEF7]">
              <HardDrive className="w-4 h-4 shrink-0 text-[#0EA5E9]" />
              {bi('04. Switch & Manage Cache', '04. 随时切换与清理缓存')}
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Installed tutors appear in the Live Tutor quick-switcher bar for one-click switching. You can also check total browser usage or click "Remove Local Copy" anytime.',
                '安装后的外教会自动出现在「实时外教」顶部的快捷切换栏中随时切换；页面右上角显示本地占用空间，也可随时点击「移除本地缓存」释放容量。'
              )}
            </p>
          </div>
        </div>
      </section>

      {/* Section 5: Typical Step-by-Step Workflows */}
      <section
        id="sec-workflows"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-5 scroll-mt-24"
      >
        <div className="space-y-1.5">
          <div className="text-[11px] font-mono text-[#38BDF8]">
            {bi('05 · RECOMMENDED OPERATION WORKFLOWS', '05 · 大概操作流程（三条典型使用路径）')}
          </div>
          <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
            {bi(
              'How to Get Started in Minutes',
              '不同需求下的标准操作流程'
            )}
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          {/* Workflow A */}
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#38BDF8]">
                <Mic className="w-4 h-4 shrink-0" />
                {bi('Path A · Instant Speaking (No Setup)', '路径 A · 零素材直接练口语')}
              </div>
              <ol className="space-y-2 text-[#98A8BF] leading-relaxed list-decimal pl-4">
                <li>
                  {bi(
                    'Stay on Live Tutor (Demo Rig is active out of the box) and choose Claire or David.',
                    '打开「实时外教」（默认已开启演示模式），选择 Claire（女）或 David（男）。'
                  )}
                </li>
                <li>
                  {bi(
                    'Click "Test Lip-Sync" in the header or switch right tab to "Drills & Free Chat".',
                    '点击右上角「测试口型」试听，或将右侧切到「快速发音与自由对话」。'
                  )}
                </li>
                <li>
                  {bi(
                    'Tap any phoneme drill card (e.g. /θ/, /v/) with Pronunciation Close-Up on, or speak/type freely.',
                    '点击音素卡练咬字（可开启「发音嘴部特写」），或直接用麦克风/键盘自由对话。'
                  )}
                </li>
              </ol>
            </div>
            <button
              type="button"
              onClick={onOpenLiveTutor}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#38BDF8] hover:text-[#7DD3FC] transition-colors"
            >
              {bi('Go to Live Tutor', '前往实时外教')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Workflow B */}
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#34D399]">
                <Upload className="w-4 h-4 shrink-0" />
                {bi('Path B · .md Note 3-Stage Review', '路径 B · 上传 .md 笔记三阶段精练')}
              </div>
              <ol className="space-y-2 text-[#98A8BF] leading-relaxed list-decimal pl-4">
                <li>
                  {bi(
                    'In Study Practice (.md), drag your YouTube subtitle + vocab .md file (or load the sample file).',
                    '在右侧「资料口语练习 (.md)」拖入你的视频字幕与生词笔记（或点击“加载示例”）。'
                  )}
                </li>
                <li>
                  {bi(
                    'Run Stage 1 Blind Listening (1.0× then 0.7×) before revealing highlighted text.',
                    '先在「1. 盲听输入」用 1.0×/0.7× 盲听故事，再揭开文本点击生词。'
                  )}
                </li>
                <li>
                  {bi(
                    'Practice Stage 2 Chunk Shadowing with live pitch/rhythm scoring, then finish Q1–Q5 in Stage 3 to check off every word.',
                    '切到「2. 语块领读」对比波形测分，最后在「3. 自由对练」语音回答 Q1–Q5 完成生词打卡。'
                  )}
                </li>
              </ol>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#6C7C94]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
              {bi(
                'Lesson progress auto-saves locally in your browser.',
                '课程进度自动保存在本地浏览器中。'
              )}
            </div>
          </div>

          {/* Workflow C */}
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F59E0B]">
                <Users className="w-4 h-4 shrink-0" />
                {bi('Path C · Preview & Install Tutors', '路径 C · 挑选并安装喜欢的虚拟外教')}
              </div>
              <ol className="space-y-2 text-[#98A8BF] leading-relaxed list-decimal pl-4">
                <li>
                  {bi(
                    'Open the "Choose Tutor" tab to browse all published virtual English teachers.',
                    '点击顶部「选择外教」页面，浏览所有已发布的虚拟英语外教。'
                  )}
                </li>
                <li>
                  {bi(
                    'Tap "Preview" on any tutor card to test their real-time lip-sync and voice greeting.',
                    '点击任意外教卡片的「预览效果」，现场试听语音并观察口型同步表现。'
                  )}
                </li>
                <li>
                  {bi(
                    'Click "Save to Local Browser & Use" to cache the tutor in IndexedDB and jump straight into Live Tutor.',
                    '满意后点击「保存到本地浏览器并使用」，即可永久缓存并直接进入「实时外教」开练。'
                  )}
                </li>
              </ol>
            </div>
            <button
              type="button"
              onClick={onOpenAssetFactory}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F59E0B] hover:text-[#FBBF24] transition-colors"
            >
              {bi('Go to Choose Tutor', '前往选择外教')}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Section 6: Local Kokoro-82M (Kokoro-FastAPI) TTS Deployment Guide */}
      <section
        id="sec-local-tts"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-6 scroll-mt-24"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="text-[11px] font-mono text-[#34D399]">
              {bi(
                '06 · LOCAL KOKORO-82M (KOKORO-FASTAPI) DEPLOYMENT',
                '06 · 本地部署 Kokoro-82M（Kokoro-FastAPI）高清语音指南'
              )}
            </div>
            <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
              {bi(
                'Zero-Quota Local English Voice Service (Accurate Lip-Sync)',
                '零限流、高精口型同步的本地英语 TTS 部署与接入说明'
              )}
            </h2>
            <p className="text-xs sm:text-sm text-[#98A8BF] leading-relaxed">
              {bi(
                'Kokoro-82M is a lightweight 82M-parameter Apache 2.0 English neural TTS engine. Paired with Kokoro-FastAPI, it exposes an OpenAI-compatible /v1/audio/speech endpoint generating crisp WAV audio with zero cloud rate limits and accurate PCM energy-envelope lip-sync. Actual latency scales with text length: short sentences respond quickly, while long passages (e.g. 150-word blind listening) take noticeably longer even on GPU—this app automatically splits long passages by sentence, plays the first chunk immediately, and pre-fetches the rest in the background. By contrast, Browser Built-in TTS needs zero configuration and starts instantly, but cannot expose raw waveforms so its lip-sync is noticeably less accurate.',
                'Kokoro-82M 是一款仅 82M 参数的 Apache 2.0 开源英语语音模型；通过 Kokoro-FastAPI 容器化后即可提供标准的 OpenAI 兼容 /v1/audio/speech 接口，摆脱云端 429 限流并完整支持基于真实 WAV 波形包络的高精度口型同步。实际耗时与文本长度成正比：短句响应较快，但大段文本（如约 150 词的盲听短文）即便在 GPU 上也会有明显延时，文本越长等待越久（程序已支持按句分段、首段先播并在后台顺序预合成以改善体感）。相比之下，浏览器自带 TTS 无需任何配置、即开即用，但无法获取真实音频波形，口型同步精度不佳。'
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenLiveTutor}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981] hover:bg-[#34D399] text-[#0B0F17] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
          >
            <Server className="w-3.5 h-3.5" />
            {bi('Configure in Live Tutor', '前往实时外教配置')}
          </button>
        </div>

        {/* Step 1 & 2: Docker Deployment Commands */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <CopyCommandBlock
            label={bi(
              'Option A · CPU Docker (Works on macOS / Windows / Linux without GPU)',
              '方案 A · 纯 CPU 一键 Docker 启动（无独立显卡推荐，大段文本耗时较长）'
            )}
            code={`docker run -d --name kokoro-tts \\
  -p 8880:8880 \\
  -e CORS_ORIGINS="*" \\
  ghcr.io/remsky/kokoro-fastapi-cpu:latest`}
            copyLabel={bi('Copy', '复制')}
            copiedLabel={bi('Copied', '已复制')}
          />

          <CopyCommandBlock
            label={bi(
              'Option B · NVIDIA GPU Docker (Faster than CPU; long passages still have noticeable latency)',
              '方案 B · NVIDIA GPU 加速版（比 CPU 更快，但大段语音仍有明显延时）'
            )}
            code={`docker run --gpus all -d --name kokoro-tts \\
  -p 8880:8880 \\
  -e CORS_ORIGINS="*" \\
  ghcr.io/remsky/kokoro-fastapi-gpu:latest`}
            copyLabel={bi('Copy', '复制')}
            copiedLabel={bi('Copied', '已复制')}
          />
        </div>

        {/* Step 3: Verification & Local Python Alternative */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-4">
            <CopyCommandBlock
              label={bi(
                'Verify Local Service via curl (List Voices & Synthesize WAV)',
                '命令行快速验证（查看可用音色 & 测试合成 WAV）'
              )}
              code={`# 1. List available voices
curl http://127.0.0.1:8880/v1/audio/voices

# 2. Synthesize a sample WAV file
curl -X POST http://127.0.0.1:8880/v1/audio/speech \\
  -H "Content-Type: application/json" \\
  -d '{"model":"kokoro","input":"Think thoroughly about five fine violins.","voice":"af_heart","response_format":"wav"}' \\
  --output kokoro_test.wav`}
              copyLabel={bi('Copy', '复制')}
              copiedLabel={bi('Copied', '已复制')}
            />

            <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2 text-xs">
              <div className="font-semibold text-[#E8EEF7]">
                {bi(
                  'Recommended Kokoro Voice IDs for Claire & David',
                  '推荐音色映射（对应 Claire 与 David）'
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[#98A8BF]">
                <div className="bg-[#131A26] border border-[#233045] rounded-lg p-3 space-y-1">
                  <div className="text-[#38BDF8] font-semibold">
                    {bi('Tutor A · Claire (Female)', '外教 A · Claire（女声）')}
                  </div>
                  <div className="font-mono text-[11px] text-[#E8EEF7]">
                    af_heart <span className="text-[#6C7C94]">({bi('Default · Warm US', '默认 · 自然美音')})</span>
                  </div>
                  <div className="font-mono text-[11px] text-[#98A8BF]">
                    af_bella · af_nicole · af_sky · bf_emma
                  </div>
                </div>
                <div className="bg-[#131A26] border border-[#233045] rounded-lg p-3 space-y-1">
                  <div className="text-[#F59E0B] font-semibold">
                    {bi('Tutor B · David (Male)', '外教 B · David（男声）')}
                  </div>
                  <div className="font-mono text-[11px] text-[#E8EEF7]">
                    am_michael <span className="text-[#6C7C94]">({bi('Default · Clear US', '默认 · 清晰美音')})</span>
                  </div>
                  <div className="font-mono text-[11px] text-[#98A8BF]">
                    am_adam · am_echo · bm_george · bm_lewis
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right column: App configuration + Routing troubleshooting */}
          <div className="lg:col-span-5 bg-[#0B0F17] border border-[#1B2536] rounded-xl p-5 space-y-3.5 text-xs">
            <div className="font-semibold text-[#34D399] text-sm">
              {bi(
                'How to Connect in Digital Human Tutor',
                '在本应用中接入与联调步骤'
              )}
            </div>
            <ol className="space-y-2.5 text-[#98A8BF] leading-relaxed list-decimal pl-4">
              <li>
                {bi(
                  'Open Live Tutor and expand the dedicated left "Models & Voice" drawer (second handle on the left edge, or click the "Models" button next to the voice switch).',
                  '进入「实时外教」，展开左侧独立的「模型与语音配置」抽屉（左边缘第二个竖条，或点击语音切换栏旁的「模型配置」按钮）。'
                )}
              </li>
              <li>
                {bi(
                  'Inside this drawer, configure your Backend LLM (Model URL, Model Name, API Key), pick Browser TTS system voices, or configure your Local TTS endpoint.',
                  '在该抽屉中可分别设置：后台调用的 LLM 大模型（模型 URL、模型名称、API Key，无默认锁死模型）、浏览器自带 TTS 音色以及本地 TTS 服务。'
                )}
              </li>
              <li>
                {bi(
                  'Switch to the Local TTS section in the same drawer (default matches Kokoro-FastAPI: http://127.0.0.1:8880, /v1/audio/speech, model: kokoro, format: wav) and click "Test Connection & Speak".',
                  '切换到抽屉内的「本地 TTS」卡片（默认已填好 Kokoro-FastAPI 参数：http://127.0.0.1:8880、/v1/audio/speech、model: kokoro、wav 格式），点击「测试接口连通并试听」即可自动探测音色与耗时。'
                )}
              </li>
              <li>
                {bi(
                  'Select "Browser TTS" or "Local TTS" in the voice selector below the avatar. All drills, .md stages, and conversations follow your selection.',
                  '在数字人下方的语音切换中选中「浏览器 TTS」或「本地 TTS」，此后盲听、领读和自由对话都会走对应的语音引擎。'
                )}
              </li>
            </ol>

            <div className="pt-3 border-t border-[#1B2536] space-y-1.5 text-[11px] text-[#98A8BF] leading-relaxed">
              <div className="font-semibold text-[#E8EEF7]">
                {bi(
                  'Network Routing & CORS Notes',
                  '关于直连 vs 后端代理的链路说明'
                )}
              </div>
              <p>
                {bi(
                  '• Local app (localhost:3000): "Auto" routes through Express (/api/tutor/local-tts) so no CORS setup is required.',
                  '• 本机运行本程序（localhost:3000）：「自动」模式会优先经由 Express 后端代理（/api/tutor/local-tts），无需担心浏览器跨域。'
                )}
              </p>
              <p>
                {bi(
                  '• Cloud preview URL + Kokoro on your laptop: "Auto" detects http://127.0.0.1:8880 and fetches directly from your browser—make sure Docker includes -e CORS_ORIGINS="*", or switch to an HTTPS tunnel.',
                  '• 云端预览地址 + 本机运行 Kokoro：「自动」模式会让浏览器直接访问你本机的 127.0.0.1:8880，因此启动 Docker 时请保留 -e CORS_ORIGINS="*"。'
                )}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 7: Local STT (SenseVoiceSmall / faster-whisper) & Hands-Free Voice Guide */}
      <section
        id="sec-local-stt"
        className="bg-[#131A26] border border-[#233045] rounded-2xl p-6 space-y-6 scroll-mt-24"
      >
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="text-[11px] font-mono text-[#A78BFA]">
              {bi(
                '07 · SPEECH RECOGNITION (STT) & HANDS-FREE FREE PRACTICE',
                '07 · 本地语音识别（STT）配置与自由对练免点击对话'
              )}
            </div>
            <h2 className="text-xl font-bold text-[#E8EEF7] font-display">
              {bi(
                'SenseVoiceSmall (Preferred CPU) & faster-whisper (Optional GPU) via OpenAI /v1/audio/transcriptions',
                '统一 OpenAI /v1/audio/transcriptions 协议：首选 SenseVoiceSmall，独显可选 faster-whisper'
              )}
            </h2>
            <p className="text-xs sm:text-sm text-[#98A8BF] leading-relaxed">
              {bi(
                'All local STT requests in this app follow the standard OpenAI /v1/audio/transcriptions (multipart/form-data) protocol. Only local STT models support mixed-language (Chinese + English) recognition; Browser built-in STT can only recognize a single language at a time (English). For modest or CPU-only computers, SenseVoiceSmall (ONNX) is the preferred default; if you have a discrete NVIDIA GPU, you can also configure faster-whisper (e.g. faster-whisper-large-v3-turbo).',
                '本应用的本地 STT 语音识别接口统一按标准 OpenAI /v1/audio/transcriptions（multipart/form-data）协议发送请求。请注意：只有本地 STT 模型支持中英混合语种识别，浏览器自带 STT 一次只能识别一种语言（英文）。对于普通配置或纯 CPU 电脑，首选轻量快速的 SenseVoiceSmall；如果你有独立显卡，也可以在「模型与语音配置 → 语音识别」中切换配置 faster-whisper 模型。'
              )}
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenLiveTutor}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#A78BFA] hover:bg-[#C4B5FD] text-[#0B0F17] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto"
          >
            <Mic className="w-3.5 h-3.5" />
            {bi('Configure STT in Live Tutor', '前往配置语音识别')}
          </button>
        </div>

        {/* Comparison Cards: Browser STT vs SenseVoiceSmall vs faster-whisper */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#38BDF8]">
                {bi('Browser Built-in STT', '浏览器自带 STT')}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#0EA5E9]/15 text-[#38BDF8] font-mono text-[10px]">
                {bi('Single Language', '仅单语种')}
              </span>
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Zero installation with live interim captions in Chrome/Edge. Limited to one language (en-US) at a time—not suitable for Chinese + English code-switching.',
                '免安装、打开即用且带实时字幕，但受限于 Web Speech API，一次只能识别单一语言（英文），无法准确识别中英夹杂对话。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#A78BFA]/45 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#C4B5FD]">
                {bi('SenseVoiceSmall (Preferred)', 'SenseVoiceSmall（首选默认）')}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#A78BFA]/15 text-[#C4B5FD] font-mono text-[10px]">
                {bi('Mixed CN+EN · CPU', '中英混合 · 纯CPU')}
              </span>
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'Lightweight ONNX non-autoregressive model (~200–300MB RAM). Very fast on CPU-only laptops and naturally handles Chinese + English mixed speaking.',
                '阿里 FunASR 开源轻量非自回归模型，ONNX 量化版内存占用低、纯 CPU 也能毫秒级出字，原生擅长中英混合语种识别，是普通电脑的首选。'
              )}
            </p>
          </div>

          <div className="bg-[#0B0F17] border border-[#1B2536] rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F59E0B]">
                {bi('faster-whisper (Optional)', 'faster-whisper（独显可选）')}
              </span>
              <span className="px-2 py-0.5 rounded bg-[#F59E0B]/15 text-[#FBBF24] font-mono text-[10px]">
                {bi('Mixed CN+EN · GPU', '中英混合 · 独显推荐')}
              </span>
            </div>
            <p className="text-[#98A8BF] leading-relaxed">
              {bi(
                'If your PC has a discrete NVIDIA GPU, run Speaches / faster-whisper-server (e.g. faster-whisper-large-v3-turbo) on the same /v1/audio/transcriptions endpoint.',
                '如果电脑配备独立显卡，可通过 Speaches / faster-whisper-server 部署 faster-whisper-large-v3-turbo，直接复用同一套 OpenAI 接口与配置项。'
              )}
            </p>
          </div>
        </div>

        {/* Standard OpenAI Protocol Verification & Hands-Free Tips */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-4">
            <CopyCommandBlock
              label={bi(
                'Standard OpenAI /v1/audio/transcriptions Test (SenseVoiceSmall or faster-whisper)',
                '标准 OpenAI /v1/audio/transcriptions 接口测试命令（SenseVoiceSmall / faster-whisper 通用）'
              )}
              code={`# Verify your local OpenAI-compatible STT service (default port 8000)
curl -X POST http://127.0.0.1:8000/v1/audio/transcriptions \
  -F "file=@test.wav" \
  -F "model=SenseVoiceSmall" \
  -F "response_format=json"

# Note: Leave language unset ("auto" in UI) to enable Chinese + English mixed recognition.
# For GPU users with Speaches / faster-whisper-server, change model to e.g.:
#   -F "model=Systran/faster-whisper-large-v3-turbo"`}
              copyLabel={bi('Copy', '复制')}
              copiedLabel={bi('Copied', '已复制')}
            />
          </div>

          <div className="lg:col-span-5 bg-[#0B0F17] border border-[#1B2536] rounded-xl p-5 space-y-3 text-xs">
            <div className="font-semibold text-[#34D399] text-sm">
              {bi(
                'Hands-Free Mode in Stage 3 (Free Practice)',
                '阶段 3「自由对练」免点击自动语音对话说明'
              )}
            </div>
            <ol className="space-y-2 text-[#98A8BF] leading-relaxed list-decimal pl-4">
              <li>
                {bi(
                  'Click "Start Hands-Free Voice" once in Stage 3 to authorize the microphone. No need to click Send between Q1–Q5.',
                  '进入阶段 3 后点击一次「开启自动语音对话」完成麦克风授权，随后 Q1–Q5 全程无需再点发送键。'
                )}
              </li>
              <li>
                {bi(
                  'While the tutor speaks, your microphone stays muted to prevent speaker echo. 0.4s after the tutor finishes, listening starts automatically.',
                  '外教讲话期间麦克风自动静音防回声，讲完停顿 0.4 秒后自动开启倾听。'
                )}
              </li>
              <li>
                {bi(
                  'Pause naturally after speaking (1.2s for Q1–Q3 Yes/No, or your chosen 1.2s / 2.0s / 3.0s preset for Q4–Q5) to auto-send. Keep speaking to cancel the countdown, or click "Retry" to start over.',
                  '说完后自然停顿即触发倒计时自动发送（是非题自动采用 1.2s 敏捷停顿，陈述题按你选择的 1.2s / 2.0s / 3.0s 预设）；继续说话可打断倒计时，说岔了可一键点「重说」。'
                )}
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* Full-Screen Screenshot Lightbox Modal */}
      {zoomedItem && (
        <div
          className="fixed inset-0 z-50 bg-[#04060A]/90 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8"
          role="dialog"
          aria-modal="true"
          aria-label={zoomedItem.title}
          onClick={() => setZoomedItem(null)}
        >
          <div
            className="max-w-6xl w-full bg-[#131A26] border border-[#233045] rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#1B2536] flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-[#38BDF8]">{zoomedItem.tag}</div>
                <div className="text-sm font-semibold text-[#E8EEF7] truncate">
                  {zoomedItem.title}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setZoomedItem(null)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0B0F17] hover:bg-[#192232] border border-[#233045] text-xs font-medium text-[#E8EEF7] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                {bi('Close (Esc)', '关闭 (Esc)')}
              </button>
            </div>
            <div className="bg-[#080B11] max-h-[75vh] overflow-auto flex items-center justify-center p-2">
              <img
                src={zoomedItem.src}
                alt={zoomedItem.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[72vh] object-contain rounded-lg"
              />
            </div>
            <div className="px-5 py-3 border-t border-[#1B2536] text-xs text-[#98A8BF]">
              {zoomedItem.caption}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}