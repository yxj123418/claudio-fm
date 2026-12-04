# 低延迟语音链路（0.2.38）

## 本次诊断

旧聊天路径按顺序等待：可选的歌手目录检索 → 天气/日历及文件 Context → 完整 AI JSON → 歌曲检索/音源验证 → 歌曲摘要 AI → 完整 TTS 音频下载与落盘 → WebSocket → 浏览器解码。普通回复也会等整段 TTS 才显示。桌面实测还发现：短 MP3 直接作为未知长度 HTTP 流交给 Chromium 时，可能等到 EOF 才触发 playing。

当前工作区配置的模型是官方 deepseek-flash。请求显式关闭该模型的 thinking；没有覆盖用户自定义渠道模型。所有性能测试使用本地隔离服务，不消耗用户的 AI/TTS 配额。

## 当前架构

- 每个聊天 HTTP 请求创建 traceId，通过 AsyncLocalStorage 贯穿模型、找歌、语音和浏览器回执。日志只打印耗时和模型名，不记录密钥或聊天原文。
- SSE 解析仅向界面暴露顶层 say，首个完整句子立即合成；动作必须等完整 JSON 校验后才能执行。剩余文本形成第二段，语音队列保持顺序。
- 歌手候选检索与模型并行。语音不等歌曲验证或后续歌曲摘要。错误/无权限不替换成别的歌；摘要仅根据已验证曲目生成。
- POST Fish /v1/tts 使用 mp3、latency: low、chunk_length: 100；GET /api/tts/stream?id=随机令牌直接转发有效音频块。令牌继承桌面请求认证与同源检查，不含文本/密钥。
- MP3 由 MediaSource SourceBuffer 逐块追加；不支持该能力或返回其他格式时降级为原生 Audio，同一令牌不重复向上游计费。
- 缓存写入发生在首批音频已送达之后。任务最多24个、单段20MiB、总缓冲64MiB、上游30秒超时、令牌2分钟过期；沿用原有缓存策略、固定目录、路径保护与清理入口。
- Context 只读取内存快照。天气、日历后台刷新；设置和建档保存立即刷新文件快照。聊天历史最多6条，裁剪的是提示词窗口，不删除历史/记忆。
- Node 内置 fetch 复用默认连接池，不创建每请求独立 agent。找歌有整体预算8–10秒，网络调用最多3.5秒且继承剩余预算；天气/日历单次4秒。登录等非找歌请求沿用原策略。
- 保留音乐/语音独立音量、ducking、话落切歌、历史语音重播。新用户消息中断旧播报；没有修改布局、歌词或相册。iTunes 未重新接入。

## 日志定义

- t_context：Context Window 组装，不包括后台刷新。
- t_llm_headers：AI HTTP 响应头；t_llm_ttft：第一个 content token；t_llm_total：主模型完整回复。不是把响应头当首 token。
- t_music_resolve：找歌/验证；t_radio_intro：独立歌曲摘要（非首声前置条件）。
- t_tts_headers、t_tts_ttfb、t_tts_total：第一段语音的响应头、上游首字节、完整下载和缓存尝试。命中缓存为0。
- t_audio_available：后端实际开始向播放器写音频字节。
- t_total_to_audio / t_frontend_received：浏览器 loadeddata 回执到达后端。
- t_frontend_playing：浏览器实际 playing 回执；包含很短的本地回执传输耗时。不能把生成 URL 当作首次发声。
- t_response：完整聊天 HTTP 响应。为保持旧调用接口，仍可等音乐结果，但 WebSocket 文本和语音不受其阻塞。

## 可复现的受控比较

同一个 scripts/measure-latency.mjs 夹具，LLM 首块约600ms、完整约2400ms，歌曲搜索约2200ms，TTS首字节约1000ms、完整约2400ms：

| 指标 | 原串行路径 | 优化后 |
| --- | ---: | ---: |
| Context | 16ms | 2ms |
| 主 LLM 完整响应 | 2414ms | 2424ms |
| 歌曲检索 | 2218ms | 2218ms |
| TTS 完整生成/下载 | 2426ms | 2429ms |
| 首句文字出现 | 9518ms | 约630ms |
| 首批音频字节到达客户端 | 9533ms | 1641ms |

旧非流式夹具日志中的 t_llm_ttft=2414 是旧观测方式的完整响应耗时，不能当作真实首token；优化后的 t_llm_ttft=609ms 来自 SSE content。

另外使用真实 Electron、可解码的本地合成 MP3 和故意延迟的上游，验证约1秒触发 playing，早于LLM结束、搜索完成及TTS全部下载。详细数值见测试报告。以上都是隔离测试，不是对真实 DeepSeek/Fish 网络、余额、限流或模型负载的1.5–3秒承诺。

## 验证命令

- npm run check
- npm test
- node scripts/measure-latency.mjs optimized
- PowerShell：$env:CLAUDIO_QA_SUITE='latency'; npm run test:desktop
- 完整桌面回归：$env:CLAUDIO_QA_SUITE=''; npm run test:desktop

新增测试覆盖 SSE UTF-8/转义/跨块 JSON、兼容非流式网关、错误 JSON不执行动作、首句不等尾部 JSON、音频首块不等 EOF、单令牌多客户端/断连、认证/无效音频/过期令牌、静音、上下文无网络无文件读取、逐句队列及旧任务取消。

## 修改文件清单

- `LATENCY.md`
- `desktop/latency-smoke.cjs`
- `package-lock.json`
- `package.json`
- `pwa/radio-runtime.js`
- `pwa/speech-queue.js`
- `pwa/streaming-audio.js`
- `scripts/measure-latency.mjs`
- `scripts/release-desktop.mjs`
- `scripts/test-desktop.mjs`
- `server/adapters/audius.js`
- `server/adapters/feishu.js`
- `server/adapters/ncm.js`
- `server/adapters/netease.js`
- `server/adapters/weather.js`
- `server/context.js`
- `server/deepseek.js`
- `server/index.js`
- `server/live-reply.js`
- `server/llm-stream.js`
- `server/music-budget.js`
- `server/onboarding.js`
- `server/perf.js`
- `server/router.js`
- `server/state.js`
- `server/time-context.js`
- `server/tts-stream.js`
- `server/tts.js`
- `tests/agent-routing.test.js`
- `tests/artist-curation.test.js`
- `tests/fixtures/README.md`
- `tests/fixtures/tts-tone.mp3`
- `tests/latency.test.js`
- `tests/onboarding-http.test.js`
- `tests/playback.test.js`

旧源码与旧版成品在修改前已复制到临时备份目录，没有清理用户历史、偏好、记忆或相册。

## 语音可靠性回归（0.2.43）

曾复现的漏播条件：预取介绍TTS失败但文本存在；两分钟内超过24段已完成语音；流式解码错误后队列直接丢弃。修复分别落在 `server/router.js`、`server/tts-stream.js`、`pwa/speech-playback.js`。普通静音模式仍不播报，取消旧请求仍停止旧音频。

`node --test tests/latency.test.js tests/radio-intro.test.js tests/speech-playback.test.js tests/playback.test.js` 覆盖任务名额回收、服务故障重试、取消、预生成补播、原生降级和队列隔离。`CLAUDIO_QA_SUITE=speech-recovery node scripts/test-desktop.mjs` 在隔离桌面里检查连续28段真实播放、故障注入后恢复和音量回归；同一脚本可带便携EXE路径验证实际发布包。测试不访问用户密钥和历史。


## 0.2.64：普通对话首句与审核并行恢复（2026-11-30）

定位：0.2.60 之后的统一 Agent 只允许有执行证据的最终工具回合流式输出；普通对话会缓存主模型全文，再串行进行语义审核。因此旧的音乐工具延迟夹具通过，并不证明“下午好”这样的聊天首句没有退化。0.2.63 的安装器更新没有修改这条运行时代码。

当前实现：
- 主模型输出第一条完整句子时，后台并行预审。工具调用回合始终不公开草稿；主模型结束、确认无工具调用后，才允许发送已审核的句子。
- 多句回复的首句可以在剩余全文审核时显示、合成及播放；未经审核的尾段仍缓冲。若尾段需要纠偏，保留已审核的普通问候，不公开虚假执行承诺。
- 每回合至多首句一次、全文一次审核；单句或非流式回复只审核一次。快速全文审核不等慢首句，失效/取消/工具调用会丢弃预审；不加关键词分类器，不跳过执行证据校验。
- 保持音乐工具“先执行再说话”，保留中断、历史、音量、ducking、缓存及安装回收行为。
- 新增 t_first_text、t_first_speech、t_speech_audit_start、t_speech_audit_prefix_ready、t_speech_audit_ready；审核模型的耗时使用独立 t_speech_audit_llm_*，不再污染主模型 t_llm_*。

证据：
- tests/conversation-latency.test.js 包含真实 HTTP/WS：首句 text/TTS 先于尾段审核，工具草稿私有、纠偏、取消、失败回退、无重复首句、单句仅一次审核。
- 同条件隔离夹具（主模型600ms，审核500ms），旧版首句1130–1136ms，修复后612–624ms；完整回复依旧约1130ms。是首句提前，不是将完整回复耗时伪装成降低。
- 桌面 latency 验收新增独立的普通问候阶段，验证真实 audio playing 早于全文审核。源码隔离运行：约411ms开始播放、约1478ms完成审核。
- 上述均为合成数据和本地服务，不访问用户密钥或真实聊天，不代表线上 DeepSeek/Fish 延迟保证。

复现：node --test tests/conversation-latency.test.js；PowerShell 设置 CLAUDIO_QA_SUITE=latency 后执行 node scripts/test-desktop.mjs。发布流程也在实际打包 EXE 上执行此验收。


## 0.2.65 工具回合补充

正常对话仍只需一轮主模型，0.2.64 的首句审核并行不变。复杂推荐改为最多6个工作回合+1个预留最终答复，不代表每次请求都会运行7轮；单轮8工具、累计24工具和90秒时限继续限制开销。最终模型违反工具禁用约束时，直接用本轮已核实回执收尾，不额外调用模型。新增 t_agent_model_turns、t_agent_tool_calls 和 stopReason，区分内部工作限制与网络/余额问题。详情及限制见 REACT-REFACTOR.md 的0.2.65说明。
