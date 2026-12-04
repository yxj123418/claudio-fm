# 对话式用户建档与时区定制歌单（0.2.37）

## 用户入口

第一次保存非空 AI 密钥后，后台异步调用当前渠道主动问候；无须先发消息。自定义 OpenAI 兼容地址、模型和独立渠道密钥沿用现有设置。无密钥的本地渠道可以手动开始建档。档案不自动设置人格。建档完成后按当前时区与偏好生成首份歌单并自动开播；等待期间若用户操作播放器，不抢回播放。

设置 → 人格与音乐偏好 → 我的听歌档案：只读显示当前时区、称呼、习惯、兴趣、音乐喜好、语种/氛围、雷区与陪伴方式，可重新建档，也可跳过。2–4 轮内自然采集；信息一次说全可提前结束，“差不多了/先这样”会收口，“先跳过/以后再说”切回正常 DJ。

## 状态与 API

`state.onboarding` 持久化 `status`（pending/in_progress/completed/skipped）、`timezone`、`utcOffsetMinutes`、`playlistStatus`、`collectedTurns`、`turnCount`、`profileUpdatedAt`，另有并发隔离用的 `sessionId` 和友好失败原因 `lastError`。

- `GET /api/onboarding/status` → `{ok,status,timezone,playlistStatus,turnCount,profileUpdatedAt,profile,configured,autoEligible,needsGreeting,lastError}`；不返回采集对话。
- `POST /api/onboarding/start` → `{ok,...status,onboardingTriggered}`；幂等。`{force:true,timezone,utcOffsetMinutes}` 重开会话，保留旧档案直至新档案生成成功。前端自动恢复使用 `{automatic:true}`，不会在错误后无限重试。
- `POST /api/onboarding/skip` → `{ok,status,message,speech,...}`。
- `POST /api/config` 额外返回 `onboardingTriggered`。该标志代表任务已经调度；密钥是否真实有效，以异步调用结果为准。
- `GET /api/now` 带公开建档状态，前端连接/重连时恢复。已完成/跳过不重复打招呼；服务在问候落地前重启可补发一次。已落地的旧消息仅展示，不重复自动播报。
- WebSocket `onboarding_message` 复用 DJ 消息结构，包含 `phase`/`sessionId`；先展示文字，TTS 完成后相同 ID 更新音频。`dj_speech` 沿用原独立播报通道，前端按 ID 去重。`onboarding_completed` 携带 profile 摘要、更新时间、歌单标题/理由/可播放曲目及不可播放列表；跳过发 `onboarding_skipped`。

## 生成、落盘和上下文

只使用当前配置的 AI 服务。完整采集对话会发送给该服务，用 JSON Mode 整理；Markdown code fence 可解析，但纯文本或不完整结构不会作为档案保存。拒绝 JSON Mode 的兼容渠道可回退一次；每个请求最多两次尝试，401/403 不重试，超时受总预算限制。

`profile.json` 保存结构化 profile、四份生成 Markdown、closing_say、可选 first_song_query、完成状态、更新时间与会话 ID。语种/氛围为扩展字段。保留旧版可选推荐词的兼容字段；首份歌单由独立 JSON 推荐阶段生成，不靠这个字段切歌。

先备份全部现有 `user/*.md` 、profile.json 与 playlists.json 到 `.backup/<时间戳-随机ID>/`，再用固定文件名、独占临时文件、fsync 和 rename 更新 profile.md、taste.md、routines.md、mood-rules.md 及 profile.json。目录链接/共享目标文件被拒绝。普通写入或状态提交失败会回滚已经替换的文件；诊断暂存保留在备份中，不强制删除。每个文件原子替换，跨文件并非文件系统级事务，外部断电时仍应检查备份。

并发回复串行采集；跳过、重开后旧请求不能写入新会话。生成成功后清空采集状态但保留正常聊天历史。用户未提供的信息明确标注“待后续了解”。原自定义人格、长期记忆、收藏和相册保持不变。

`context.js` 每轮读取四份 Markdown，无缓存要刷新；电台串场也读新档案并按档案更新时间失效旧串场缓存。建档备份属于用户资料，不是缓存，缓存清理不会删除这些文件。

## 时区与首份歌单

前端配置保存、开始建档和聊天都携带 timezone 与 utcOffsetMinutes（使用 getTimezoneOffset 符号）。后端验证 IANA 时区，无效值不覆盖已知时区；统一辅助函数按时区规则处理 DST、跨日、星期和七个时间段，缺失时兜底系统时区。历史档案里的时区只作记录，后续对话与日程使用当前上报时区。

完整档案保存后，模型根据偏好、雷区、当前本地时间和已配置天气推荐 4–6 首候选。程序并发检索本地音乐与网易云完整音轨，保留顺序，过滤不可播放歌曲；不提供任何试听/商店兜底。生成的歌单原子更新 playlists.json 中固定 id onboarding-initial，保留其他 collections 与顶层数据。

首曲以实际解析成功的歌曲为准，自动入队开播并播报昵称、歌手、歌名和选曲理由；后续曲目复用现有队列及串场逻辑。历史消息保存歌单卡片，重连只恢复显示，不重复生成。浏览器 NotAllowedError 显示“点击开始播放”，不当成音源故障。部分失败跳过；全失败仍保留档案与歌单记录并友好说明。

会话 id 与播放修订/操作/队列护栏防止过期请求：force 或 skip 丢弃旧结果，手动切歌/暂停或改队列不会被自动推荐覆盖。旧提供方的播放项不再从持久化队列恢复，历史记录不删除。

## 开发验证

```powershell
npm run check
node --test tests/onboarding*.test.js
npm test
$env:CLAUDIO_QA_SUITE='onboarding'; npm run test:desktop
$env:CLAUDIO_QA_SUITE=''; npm run test:desktop
```

所有自动化使用临时数据目录和本机 AI/TTS HTTP fixture，不访问真实密钥、不重置真实 profile.json，也不调用付费服务。HTTP/WS 集成检查首次保存、收口、备份、上下文、重启、force、跳过、401、超时、非 JSON、兼容回退；故障注入检查写入回滚及会话隔离；桌面测试验证真实气泡、TTS 解码、摘要、重载与按钮。
