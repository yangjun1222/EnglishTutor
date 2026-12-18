# Real-Time Digital Human English Tutor (数字人英语外教)

本程序是一个基于 **React + Vite + Express (Node.js + TypeScript)** 的前后端一体工程，内置 30 FPS 本地口型动画引擎、三阶段学习笔记陪练（盲听 / 跟读评分 / 自由对练）以及素材工坊（支持静态照片包与 6–8 秒短视频抽帧、口型包 ZIP 导入/导出）。

> **重要说明**：本程序**不内置任何默认的外部 LLM / 外部 STT / 外部 TTS 密钥**。麦克风语音识别（STT）统一使用**浏览器自带的 Web Speech API**（无需配置任何外部 STT）；朗读支持**浏览器自带 TTS** 或**本地 TTS**；对话、教案生成与视频音画分析功能请先在页面左侧 **「模型与语音配置 (Models & Voice)」** 抽屉中填写您自己的 **LLM** 接口参数后使用。

---

## 1. 环境准备 (Prerequisites)

运行下载后的项目压缩包前，请确认本机已安装：

- **Node.js**：推荐 **18.x / 20.x / 22.x LTS**（自带 `npm`）
  可在终端运行以下命令检查版本：
  ```bash
  node -v
  npm -v
  ```

---

## 2. 从下载的项目包运行 (Quick Start)

### 第一步：解压并进入项目根目录

将下载的软件包解压后，在终端进入包含 `package.json` 的目录：

```bash
cd <解压后的项目文件夹路径>
```

### 第二步：安装依赖

```bash
npm install
```

> 无需强制创建 `.env` 文件，也无需填写任何默认 Google Key；如需自定义端口（默认 `3000`），可参考 `.env.example` 创建 `.env` 并设置 `PORT=3000`。

### 第三步：启动程序

#### 方式 A：开发 / 本机直接运行（最简单，推荐）

```bash
npm run dev
```

看到服务监听在 `3000` 端口后，在浏览器打开：

```text
http://localhost:3000
```

#### 方式 B：构建生产静态资源后运行

1. 先构建前端静态包（输出到 `dist/`）：
   ```bash
   npm run build
   ```
2. 启动后端与静态托管服务（端口默认 `3000`）：
   - **macOS / Linux**：
     ```bash
     NODE_ENV=production npx tsx server.ts
     ```
   - **Windows PowerShell**：
     ```powershell
     $env:NODE_ENV="production"; npx tsx server.ts
     ```
   - *(若您的 Node.js 为 v22.18+ / v24+ 且原生支持执行 TypeScript，也可直接运行 `NODE_ENV=production npm start`。)*

---

## 3. 首次使用配置说明 (First-Time Setup in UI)

1. **配置 LLM 与语音模型（必需）**：
   - 打开页面进入 **Live Tutor**，点击头像下方或左侧边缘的 **「模型配置 / Models」** 抽屉。
   - **LLM 大模型**：填写您的兼容接口（如 OpenAI、DeepSeek、Ollama 或手动填入 Gemini 与您自己的 API Key），点击测试确认连通。
   - **语音合成（TTS）**：
     - **网络 TTS**：填写兼容 `/audio/speech` 的云端语音接口地址、模型名与 API Key；或
     - **本地 TTS**：若在本机通过 Docker 启动了 `Kokoro-FastAPI`（默认 `http://127.0.0.1:8880`），切换至 **Local TTS** 并测试连通即可。
2. **自定义数字人形象（可选）**：
   - 点击顶部 **「素材工坊 (Asset Factory)」**，上传基础人像与 18 张口型图（或导入导出的 ZIP 素材包），系统会自动持久化保存到当前浏览器的 `IndexedDB`。
   - 如需为网站预设静态默认形象，可将素材包解压放入 `public/tutors/tutorA/` 或 `public/tutors/tutorB/`。

---

## 4. 完全离线运行说明 (Offline Mode)

完成一次 `npm install` 安装好依赖后，本程序**不包含任何外部字体 CDN（如 Google Fonts）或外部脚本引用**，页面资源、图标与口型引擎均完全在本地运行：

- **本地 LLM**：在「模型与语音配置」抽屉中选择 **Ollama** 预设（`http://127.0.0.1:11434/v1`）或填写本机 LM Studio / vLLM 地址（无需 API Key）。
- **本地 TTS**：在「模型与语音配置」抽屉中选择 **Local TTS**（默认 `http://127.0.0.1:8880`，适配 `Kokoro-FastAPI` 等兼容 OpenAI `/v1/audio/speech` 的本地服务）。
- **本地存储**：自定义人像与口型包均存储在浏览器本地 `IndexedDB`，无需联网即可正常加载与练口语。

---

## 5. 常用命令一览

| 命令 | 说明 |
| --- | --- |
| `npm install` | 安装全部前后端依赖 |
| `npm run dev` | 启动 Express + Vite 一体化服务（默认端口 `3000`） |
| `npm run build` | 打包前端生产版本至 `dist/` |
| `npm run lint` | 运行 TypeScript 类型检查 (`tsc --noEmit`) |
