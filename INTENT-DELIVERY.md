# Claudio 0.2.53 意图中枢交付记录

## 验证结果

- 语法检查：165 个 JavaScript 文件通过。
- 回归：524/524 通过；包含真实 HTTP / WebSocket 五场景测试、候选竞态与记忆删除测试。
- 隐藏桌面小巧布局回归通过；安装包语音恢复回归通过。
- 安装包低延迟测试：实际 HTMLAudio playing 约 1007ms；分类15ms、Context 1ms、LLM TTFT 607ms、TTS TTFB 368ms、音乐解析2605ms。
- 上述耗时来自模拟外部服务，不代表真实 DeepSeek / Fish 网络实测；分类使用600ms截止、失败退回CHAT。
- 打包后99个程序/文档文件逐字节与源码一致；包内无 .env、用户档案、聊天历史、缓存或测试数据。

## 正式入口

- 程序：`C:/Users/Administrator/Downloads/claudio-deepseek-full/Claudio.exe`
- SHA256：`DA1D0F3A54A00C7EBB915F8E1279E1B35E208F5845D8D451C8043EDA9F722217`
- 源码：`C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio`

## 边界与兼容

- 不改插件布局、尺寸、吸附、时钟或3D舞台。
- iTunes 沿用此前明确要求，保持删除；使用现有本地/网易云等已启用音源。
- 旧“等TTS结束再切歌”的测试预期已更新为当前要求的命中即播放；模糊聊天不再允许回复模型越权发动音乐操作。
- 不新增外部依赖。

## 文件清单

### 意图识别与执行

- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/intent.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/intent-router.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/router.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/deepseek.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/perf.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/agent-protocol.js`

### 状态、上下文与音源过滤

- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/state.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/context.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/track-match.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/adapters/ncm.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/server/adapters/netease.js`

### 前端播控与测试支持

- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/pwa/radio-runtime.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/desktop/main.cjs`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/desktop/latency-smoke.cjs`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/scripts/test-desktop.mjs`

### 新增测试与夹具

- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/intent-hub.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/intent-races.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/helpers/intent-fixture.js`

### 更新原回归测试

- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/agent-routing.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/artist-curation.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/bundled-audio.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/http-music.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/latency.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/music-discovery.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/music-intent.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/radio-intro.test.js`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/tests/semantic-intent.test.js`

### 版本与说明

- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/package.json`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/package-lock.json`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/INTENT-ROUTING.md`
- `C:/Users/Administrator/Downloads/claudio-deepseek-full/claudio/INTENT-DELIVERY.md`

## 测试隔离维护

回归夹具曾因顶层导入过早加载配置，误写到源码中的默认口味模板；已从本会话先前的原始读取记录恢复，生成的测试状态文件已移至临时验证目录。夹具现改为在隔离环境设置后延迟导入。后续全量测试确认工作区 db 仅保留 schema.sql；没有用真实用户账号调用外部 API。
