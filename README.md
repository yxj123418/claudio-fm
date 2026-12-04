<div align="center">

# Claudio FM

**有记忆、低延迟的个人情感 AI 电台 · Windows 桌面悬浮插件 & 本地 PWA**

[[https://img.shields.io/badge/release-v0.2.66-2563eb?style=flat-square]](https://github.com/yxj123418/claudio-fm/releases)
[[https://img.shields.io/badge/Electron-45.5.0-47848f?style=flat-square]](https://www.electronjs.org/)
[[https://img.shields.io/badge/Node.js-%3E%3D22.12.0-339933?style=flat-square]](https://nodejs.org/)
[[https://img.shields.io/badge/platform-Windows%20x64%20%7C%20PWA-0ea5e9?style=flat-square]](#快速开始)
[[https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-64748b?style=flat-square]](#许可证与第三方声明)

[核心特性](#核心特性) · [低延迟链路](#低延迟流式架构v0266) · [快速开始](#快速开始) · [服务配置](#可视化配置中心) · [目录与文档](#项目结构与架构文档) · [更新日志](#近期更新)

</div>

---

**Claudio FM** 是一款基于 DeepSeek 与 Fish Audio 构建的个人情感 AI 电台。它以轻量的 **Edge HUD 桌面悬浮胶囊** 贴边常驻在你的 Windows 桌面上（亦支持浏览器 / PWA 模式），能记住你的听歌品味与作息，自然点歌、实时报幕、展示独立桌面歌词与真实音频频谱，并在 `v0.2.66` 中实现了全链路流式语音逐句派发与客户端预取。

> **核心原则**：仅连接真实服务（真实大模型、真实语音合成、真实音源与天气/日历），不伪造播放结果，不在无权限或出错时静默偷换歌曲。

---

## 核心特性

### 1. Edge HUD 桌面悬浮与沉浸视觉
- **贴边吸附胶囊**：默认 `76×306` 透明悬浮宿主与五色胶囊，靠近屏幕边缘 `32px` 内自动吸附（左右竖向、上下横向），原生支持多屏与负坐标副屏。
- **零打扰交互**：透明区域鼠标穿透、不占任务栏、始终置顶、系统托盘控制；支持 `Esc` 一键退出全屏沉浸模式并恢复吸附位置。
- **独立歌词与真实视效**：可独立开关与自定义样式的透明桌面歌词窗口，搭配基于 Web Audio 的真实频谱可视化与星尘着色器动效。

### 2. 低延迟流式交互与语音播报（`v0.2.66` 重构重点）
- **LLM 边生成、TTS 边开口**：DeepSeek SSE 流式解析仅向前端暴露顶层 `say` 播报文本（动作指令等待完整 JSON 校验后执行）；`server/live-reply.js` 在草稿增长时即时成句派发，**首句控制在 34 字以内**，大幅压缩首音等待。
- **客户端预取窗口**：`pwa/speech-queue.js` 内置预取窗口（默认 `2`），播放当前段的同时通过 `warmSpeech` 提前预热下一段流地址并触发服务端合成，消除段间静音间隙。
- **端到端音频流式透传**：服务端向 Fish Audio 请求 `mp3`（`latency: low`、`chunk_length: 100`），通过 `GET /api/tts/stream?id=<token>` 直接边收边转；前端优先使用 `MediaSource SourceBuffer` 逐块追加播放，不支持时自动降级原生 `Audio` 且不重复计费。
- **并行检索与全链路追踪**：歌手候选检索与大模型推理并行，找歌设有 `8–10 秒` 总预算（单次调用上限 `3.5 秒`）；每个请求携带 `traceId` 贯穿模型、找歌、语音与前端回执。

### 3. 有记忆的个人电台 DJ
- **首次建档与长期记忆**：首次配置 AI 密钥后，DJ 会主动发起 2–4 轮自然问候，自动整理你的昵称、作息、兴趣、音乐偏好与雷区；支持随时在设置页查看摘要或备份后重新建档。
- **真实曲库与自然点歌**：桌面包已内置音乐接口与运行依赖，支持网易云音乐扫码登录、自然语言点歌、时区定制歌单、相册记忆，以及对话逐条删除（保留长期记忆与收藏）。

### 4. 安全升级与脱敏诊断
- **载荷清单安全升级**：桌面安装器基于 SHA256 载荷清单与 Windows 原生回收接口清理旧版程序文件，完整保留用户配置、API Key、Cookie、歌单、聊天记录与照片；遇到文件占用或未知修改立即安全中止。
- **一键用户诊断**：安装目录 `support/` 内置一键诊断工具，生成的诊断报告自动脱敏，不包含密钥、Cookie 或聊天内容。

---

## 低延迟流式架构（`v0.2.66`）

```mermaid
flowchart LR
    U["用户文字 / 语音点歌"] --> S["Node 服务端 (server/index.js)"]
    S -->|"并行推理 (SSE)"| L["DeepSeek API"]
    S -->|"并行候选检索 (8-10s 预算)"| M["音乐源接口"]
    L -->|"顶层 say 增量流"| D["逐句派发 (live-reply.js, 首句 <= 34字)"]
    D -->|"latency: low / chunk_length: 100"| F["Fish Audio /v1/tts"]
    F -->|"chunked 音频块透传"| T["/api/tts/stream?id=token"]
    T -->|"预取窗口 = 2 (speech-queue.js)"| P["MediaSource 逐块播放 / Audio 降级"]
```

> 更多并发预算、内存快照、令牌过期（2 分钟）与缓冲上限（单段 20MiB / 总计 64MiB）设计细节，见 [`LATENCY.md`](./LATENCY.md)。

---

## 快速开始

### 方式一：直接使用 Windows 桌面便携版（推荐终端用户）

桌面成品已内置 Node 运行时与音乐依赖，无需配置开发环境：

1. 前往 [Releases](https://github.com/yxj123418/claudio-fm/releases) 下载最新版 `Claudio 0.2.66 桌面悬浮版`（便携包或安装器）。
2. 启动 `Claudio.exe`，悬浮胶囊会自动吸附到屏幕边缘。
3. 打开悬浮界面中的 **「设置」**，填入 DeepSeek 与 Fish Audio 密钥，按提示扫码登录音乐源即可开播。

### 方式二：源码运行与二次开发

环境要求：**Node.js `>= 22.12.0`**（Windows 桌面打包使用 Electron `45.5.0`）。

```bash
git clone [https://github.com/yxj123418/claudio-fm.git](https://github.com/yxj123418/claudio-fm.git)
cd claudio-fm
npm install
```

| 场景 | 命令 | 说明 |
| --- | --- | --- |
| 启动本地服务（浏览器 / PWA） | `npm start` 或 `bash start.sh` / `start.bat` | 启动后访问 `http://127.0.0.1:8080` |
| 开发热重载模式 | `npm run dev` | 使用 `node --watch server/index.js` |
| 启动 Electron 桌面悬浮版 | `npm run desktop` | 以本地桌面悬浮插件窗口运行 |
| 打包桌面目录 | `npm run desktop:pack` | 生成 `win-x64` 未打包目录 |
| 构建发布便携包 | `npm run desktop:build` | 执行隐私边界检查与回归测试后输出 `发布/Claudio.exe` |
| 运行检查与测试 | `npm run check` / `npm test` | 运行代码检查与自动化测试（另含 `test:desktop`、`test:music-bundled`） |

---

## 可视化配置中心

所有服务均在界面 **「设置」** 中可视化配置，无需手动编辑配置文件：

| 模块 | 默认服务 / 能力 | 说明 |
| --- | --- | --- |
| **AI 大脑** | DeepSeek API | 必填，支持在设置中配置密钥与渠道 |
| **语音合成（TTS）** | Fish Audio | 配置 API Key 与专属音色，支持低延迟流式合成 |
| **音乐源** | NeteaseCloudMusicApi | 已内置进桌面包，支持扫码登录与歌单播放 |
| **扩展集成** | OpenWeather / 飞书开放平台 / UPnP | 可选，用于后台天气日历感知与客厅功放投送 |
| **个性化** | 人设品味 / 歌词外观 / 安静模式 | 支持首次建档、重新建档与桌面外观定制 |

---

## 项目结构与架构文档

```text
claudio-fm/
├── desktop/        # Electron 主进程 (main.cjs)、托盘与升级清单 (upgrade-manifests)
├── server/         # Node 服务端核心 (index.js)、流式逐句派发 (live-reply.js) 与 TTS 代理
├── pwa/            # 前端界面、语音预取队列 (speech-queue.js)、电台运行时与星尘/频谱着色器
├── prompts/        # 个人情感电台 DJ 提示词模板
├── scripts/        # 构建、发布、桌面验证与音源校验脚本
├── support/        # Windows 用户端一键脱敏诊断工具 (Run-Claudio-Diagnostics.cmd)
└── tests/          # 界面、升级清理与流式预取自动化测试
```

项目配套了完整的工程设计文档，按主题查阅：

- **性能与链路**：[`LATENCY.md`](./LATENCY.md)（流式语音、预取与并行预算）
- **桌面与交互**：[`DESKTOP.md`](./DESKTOP.md)、[`HOVER-STABILITY.md`](./HOVER-STABILITY.md)、[`UI-DESIGN.md`](./UI-DESIGN.md)
- **Agent 与电台**：[`AGENT-BEHAVIOR.md`](./AGENT-BEHAVIOR.md)、[`INTENT-ROUTING.md`](./INTENT-ROUTING.md)、[`INTENT-DELIVERY.md`](./INTENT-DELIVERY.md)、[`TOOLS.md`](./TOOLS.md)
- **播放、记忆与引导**：[`MUSIC-SOURCES.md`](./MUSIC-SOURCES.md)、[`RADIO-PLAYBACK.md`](./RADIO-PLAYBACK.md)、[`RADIO-PRESENTATION.md`](./RADIO-PRESENTATION.md)、[`MEMORY-ALBUM-STORAGE.md`](./MEMORY-ALBUM-STORAGE.md)、[`ONBOARDING.md`](./ONBOARDING.md)
- **诊断工具**：[`support/README.md`](./support/README.md)

---

## 近期更新

- **`v0.2.66`（2026-12-04）**：上线 `live-reply.js` 语音逐句派发（首句 ≤ 34 字）与 `speech-queue.js` 客户端预取窗口（默认 `2`），显著缩短首音延迟与段间静音；同步更新 `upgrade-manifests` 升级清单。
- **`v0.2.65`（2026-12-04）**：发布完整 Electron 桌面悬浮插件版源码与全套架构文档。

<details>
<summary>查看更早版本演进（v0.2.10 – v0.2.63）</summary>

- **`v0.2.63`**：上线基于载荷清单与 SHA256 的安全升级清理器，新增 `support/` 一键脱敏诊断工具。
- **`v0.2.55`**：完善内置音源与真实服务校验机制。
- **`v0.2.36 – v0.2.37`**：确立 `发布/Claudio.exe` 单一便携交付入口；上线首次问候建档、独立桌面歌词开关与逐条对话清理。
- **`v0.2.10 – v0.2.20`**：推出 `76×306` Edge HUD 边缘吸附悬浮胶囊、真实频谱与星尘动效、长期记忆与相册功能。

</details>

---

## 许可证与第三方声明

- 本项目源码采用 **PolyForm Noncommercial 1.0.0** 协议，**仅限非商业用途**。
- 第三方视觉参考与合规声明请参阅 [`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md)。
