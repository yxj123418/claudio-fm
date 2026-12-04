# Claudio 0.2.39 · 悬浮入口抖动修复

## 问题与证据

用户录屏：`屏幕录制 2026-11-28 051132.mp4`。异常为整个入口条瞬移或被裁切，区别于保留的圆环与粒子反馈。

旧版 `hover-stability` 每次移动后等待 20ms 再取最终 DOM，能通过却遗漏了原生窗口与渲染器之间的短暂不同步。本次先补充回归，再修改实现：

1. 真实 Electron 中悬停入口，随后移出；连续记录 requestAnimationFrame 的屏幕坐标及原生 move/resize 事件，覆盖面板关闭和粒子 800ms 到期。
2. 旧实现测试失败：底部吸附路径出现 **684 DIP** 瞬时位移；顶部路径依次把宿主由 **480×760** 缩成 **430×760**、**352×76**。
3. 原因：先 `BrowserWindow.setBounds` 移动/裁切原生窗口，随后异步 IPC 更新前端 `--rail-left/top`。即使最终屏幕坐标正确，中间帧仍会错位。

## 修复

- 当前停靠位置使用一个固定透明绘制区域，预留浮卡与粒子范围。悬停、切换六个控制面板、移出、粒子结束均不改变原生 bounds。
- 相同 bounds 不重复调用原生 setBounds；粒子结束仅清除反馈状态，不触发布局。
- 真实拖拽开始后才允许原生移动事件改写锚点。屏幕变更、主动拖拽和全屏切换仍正常工作；入口待机模式已于0.2.50移除。
- CSS 以卡片几何定位，不以额外透明边距作为卡片大小。保留小窗口响应式布局。
- 面板关闭与布局后重新计算指针命中，透明空白区域鼠标穿透；指针不移动也可点击下面的桌面。用窗口原点加 client 坐标保存位置，不依赖可能缺省为零的合成事件 screen 坐标。

没有更改相册、音频律动、歌词、曲库、TTS、人格、历史、记忆或布局样式。未重新接入 iTunes。无新增运行时依赖；所有自动测试使用隔离的临时用户数据和本地模拟服务，不使用真实密钥。

## 回归命令

```powershell
npm run check
npm test
$env:CLAUDIO_QA_SUITE='hover-stability'
npm run test:desktop
$env:CLAUDIO_QA_SUITE='hover-input'
npm run test:desktop
$env:CLAUDIO_QA_SUITE='hover-stability'
$env:CLAUDIO_QA_DEVICE_SCALE='1.25'
npm run test:desktop
$env:CLAUDIO_QA_DEVICE_SCALE='1.5'
npm run test:desktop
Remove-Item Env:CLAUDIO_QA_DEVICE_SCALE
$env:CLAUDIO_QA_SUITE=''
npm run test:desktop
```

专项覆盖：左/右/上/下/自由悬浮；未接触、边框空白、真实悬停、移出后逐帧坐标、延迟粒子结束、静止指针关闭面板后的穿透。完整桌面回归额外覆盖拖拽吸附、全屏、歌词、聊天、播放与语音链路。发布构建还测试实际便携 EXE 和上一版本首声延迟专项，验证源码/归档一致及私有数据隔离。

结果与证据见 `desktop-build/hover-0.2.39-evidence/` 及发布构建的 `release-verification.json`。唯一用户交付入口仍是 `发布/Claudio.exe`；升级时需先从系统托盘正常退出旧版，避免单实例机制唤回旧进程。

## 修改文件

运行实现：`desktop/widget.cjs`、`pwa/edge-hud.js`、`pwa/edge-hud.css`。

测试：`desktop/hover-stability-smoke.cjs`、`desktop/ui-polish-smoke.cjs`、`desktop/smoke.cjs`、`tests/desktop-widget.test.js`、`tests/desktop-display.test.js`、`scripts/test-desktop.mjs`。

版本与说明：`package.json`、`package-lock.json`、`DESKTOP.md`、本文件。没有删除或移动用户文件。


## 0.2.40 紧凑悬浮尺寸（2026-11-28）

- 不使用整页 zoom / scale，常驻胶囊仍为54px厚、约307px长，圆环仍为36px；四边吸附、悬停展开和局部粒子保留。
- 普通浮卡宽度上限320px、内边距12px；内容多时在卡片内滚动。字号、控件间距和内容高度不再由透明原生窗口的 viewport 决定。
- 防抖绘制范围与可见卡片尺寸分离。增大预留透明区域不会扩大卡片；真正桌面全屏与独立歌词保持原有规则。
- 验证入口：PowerShell设置 `$env:CLAUDIO_QA_SUITE='compact'` 后运行 `node scripts/test-desktop.mjs`。覆盖五种停靠、六个面板、原胶囊大小、无横向溢出、透明区域变化和桌面全屏。正式发布流程也运行此检查。


## 0.2.41 对话输入后保持展开（2026-11-28）

- 仅悬停聊天入口但未进入输入框时，仍按原规则移出收起。
- 点击或键盘进入聊天输入框后，持续锁定聊天面板；松手、鼠标移出、窗口失焦、发送后清空输入、收到回复都不解除。
- 锁定期间，悬停其他入口不切走聊天；关闭按钮、Esc 或主动点击其他入口可退出。再次进入聊天输入框重新锁定。
- 锁定独立于拖拽的临时保留状态，不依赖全局禁用悬停；清除已排队的展开/收起定时器。
- 不改变 UI 尺寸、样式、四边停靠、透明穿透、音乐、TTS 或用户数据。
- 回归：`node --test tests/panel-hover.test.js`；PowerShell设置 `$env:CLAUDIO_QA_SUITE='hover-panels'` 后运行 `node scripts/test-desktop.mjs`，覆盖四边、失焦、其他入口、主动关闭及真实聊天发送。


## 0.2.46 四边吸附拖动回归（2026-11-28）

- 修复原生拖动结束时先清空 dragging、再处理最后 move 所造成的旧坐标吸附。现在在拖动保护仍开启时读取最终原生 bounds，再提交吸附结果；迟到的程序 move 仍不能污染锚点。
- 拖动开始保存可见胶囊相对于透明宿主的偏移。拖动中面板/悬停刷新不再重新套用旧吸附边，也不重排原生窗口；松手后统一计算新边与朝内展开方向。
- 不改变 76×352 / 352×76 的逻辑胶囊尺寸、320 像素卡片宽度、32 DIP 吸附距离、相册、歌词或用户配置。没有新增依赖或后台服务。
- 同时修复快速拖过屏幕边缘时使用绝对距离而漏吸附的问题：现在将越界视为已接触边缘，不再仅把位置夹回屏幕却保存 edge=null。屏幕内 32 DIP 阈值和角落方向优先规则不变。
- 新增 34 项无界面回归：四边互换 16 种组合、拖动中面板刷新、最后移动晚到，以及横竖方向下四边各两档快速越界。修复前分别复现 14 项、16 项失败；修复后全部通过。
- 验证入口：node --test tests/desktop-widget.test.js tests/desktop-display.test.js。整个测试过程不启动 Electron 窗口；真实桌面鼠标交互留待用户同意后验证，不把模拟原生事件当作实机验收。


## 0.2.51 四边吸附：按真实拖拽起止与鼠标松手位置判定

- 原实现只按透明原生窗口最终位置计算吸附。该窗口包含不可见的控制面板预留区；当其移动被限制或末帧事件未齐时，鼠标已靠近屏幕上/下边缘，胶囊的旧锚点仍不在吸附阈值内，导致未切为横排。
- Windows 使用 WM_ENTERSIZEMOVE / WM_EXITSIZEMOVE 界定完整拖拽，记录开始时的鼠标和胶囊锚点；松手时使用鼠标位移恢复期望位置，并优先选择鼠标接近的工作区边缘。非 Windows / 无消息钩子环境保留 will-move / moved 后备路径。
- 上下为横排（卡片向屏幕内下/上展开），左右为竖排（卡片向内右/左展开）。鼠标未拖动时不主动吸附，拖动中不因中间 moved 事件提前提交方向。保持现有轻量 UI 尺寸、CSS、四边阈值和已移除的待机模式状态。
- 专项回归覆盖四边之间16种切换、原生窗口受限、中间 moved、负坐标屏幕、跨屏、角落竞争、无原生钩子后备。隐藏 Electron 测试通过真实 IPC 和 CSS 验证16种切换；这不是用户桌面的真实鼠标拖拽测试。
