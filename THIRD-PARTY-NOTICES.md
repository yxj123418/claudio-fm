# Third-party sources and licenses

## Visual design reference (not bundled)

- Sonic Topography: https://github.com/yin-yizhen/sonic-topography
- The upstream project uses a Non-Commercial Learning License, not a permissive MIT license.
- An earlier, now inactive renderer used an independently written Three.js/Web Audio instanced-voxel approach. No upstream source code, artwork, textures, presets, branding or other assets are included.

## User-supplied visual reference

- Version 0.2.12 adapts the latest user-supplied claudio.html (GPU soft stardust photo-tear effect, provided November 27, 2026). pwa/stardust-shaders.js contains its noise, photo-mask and particle shaders; pwa/stardust-scene.js adapts its first locally painted dusk-pavilion scene. pwa/audio-visualizer.js integrates those two WebGL passes with the existing real music channel, clock bounds, reduced-motion preference and context-loss recovery.
- The 26,000 particle seeds and scene speckles use a deterministic seed for stable initialization. A reversed-edge smoothstep expression was replaced with an equivalent increasing-edge expression to avoid undefined GLSL behavior. The demo synthesizer, file/photo upload player, scene switcher, strength controls and idle synthetic animation are NOT included.
- The previous four Canvas effects and mode selection/storage code are no longer active or distributed; this version has only the stardust renderer.
- The supplied file contains no explicit third-party license declaration. It is recorded as user-provided material, not represented as CC0 or an independently licensed upstream project.

## Runtime and build tooling

- Three.js: https://github.com/mrdoob/three.js — MIT. Used only by the inactive earlier renderer. Its source and license remain in the workspace; pwa/vendor and the old renderer are excluded from the current distribution.
- esbuild: https://github.com/evanw/esbuild — MIT; retained for the inactive graphics build script, not invoked by the current desktop build.

- Electron: https://github.com/electron/electron — MIT; the distributed runtime also includes Chromium and Node.js notices in its LICENSE and LICENSES.chromium.html files.
- electron-builder: https://github.com/electron-userland/electron-builder — MIT; development/build tool, not application renderer code.
- Transitive build dependencies and their notices are supplied in node_modules. Versions are fixed in package-lock.json. npm audit is part of the release verification.

## External services (not bundled content)

- Audius public API (historical only; no active imports or packaged adapter since 0.2.55): https://docs.audius.co/ — music is streamed at runtime. Metadata remains attributed to the source/uploader; track rights are not replaced by the API's availability.
- LRCLIB: https://lrclib.net/docs — lyrics are requested for the actual track at runtime and cached in memory only. Lyrics remain subject to their owners' rights; the application does not bundle a lyric corpus or grant redistribution rights.
- Netease API Enhanced: https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced — version 4.41.1, MIT; bundled as @neteasecloudmusicapienhanced/api with production dependencies. Original license copied to desktop/third-party/netease-api-LICENSE.txt and retained in node_modules. Only search, song URL, lyric and optional QR sign-in interfaces are used; unblock and payment-bypass features are not enabled.
- Local music/LRC files and streamed recordings remain the property of their rights holders. Users must have permission to play account-restricted content.

As of 0.2.20, eight superseded first-party frontend files were retired to the Windows Recycle Bin with a verified recoverable backup. Backend sources, personal data, prior release executables and third-party license files were not removed. The unused service-worker file remains outside this UI-only cleanup scope.

- basic-ftp is pinned via a transitive override to 6.2.6 to remediate reported dependency issues; standard upstream APIs are unchanged. npm audit is included in release checks.

## 0.2.15 user-directed light design

- The user-provided UI screenshots (November 27, 2026) guide the white, rounded player/chat layout. No screenshot, artist image or sample lyric content is bundled.
- The additional user-provided fine particle-wave image is a stylistic reference only; its pixels and a second landscape renderer are not distributed.
- The original user-supplied photo-tear shader now uses premultiplied transparent output and a cool teal/blue/violet particle palette for white backgrounds. Photos keep their original colors; the real-audio motion engine, particle seed count and album logic are unchanged.

## 0.2.17 user-supplied typography and control reference

- The user supplied `claudio_v0_2_15.html` on November 27, 2026 and approved selective adaptation of its system sans-serif typography, subtle form surfaces and message-bubble details. It is not imported as an application or bundled as a second frontend.
- The current layout, pixel clock, real audio renderer, lyrics, settings, Agent, storage and tray integrations are retained. Its dark theme, demonstration tracks/replies and synthesized beat are not included.
- The supplied HTML has no explicit third-party license declaration. It is recorded as user-provided design reference, not represented as an open-source dependency. No new fonts, images or runtime packages were added.

## 0.2.18 embedded playback bootstrap

- The embedded API SDK remains pinned at 4.41.1 (MIT). No new dependency was added.
- `server/ncm-bootstrap.js` adapts the official signed key-exchange request shape from the SDK's `module/register_xeapikey.js`, using its existing signature/decryption implementation. It supports the CSR response without the legacy `sk` property and initializes the single public-key cache before playback.
- Reference: https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced/blob/main/module/register_xeapikey.js and `generateConfig.js`. No user session is sent to the key-exchange endpoint, and no anonymous-account creation, random-CN-IP or unblock feature is enabled.

## 用户提供的 Edge HUD 视觉参考（0.2.20）

界面根据用户提供的 claudio_edge_hud.html 重构。该附件不作为独立演示应用打包；示例曲目、固定回复和合成音频未纳入产品。参考文件没有提供额外第三方许可声明，本项目不为其虚构许可证归属。沿用系统字体，不新增远程字体、图片下载或运行依赖。

## 0.2.21 floating desktop shell

The existing Electron runtime now hosts transparent always-on-top floating widgets. No new dependency, remote font or stock image was added. The caption-only window subscribes to the original player; the user-provided reference is not shipped as a demo app.

## 0.2.27 user-supplied WebGL idle reference (historical; removed in 0.2.50)

The idle view and optical-wave shader implementation were removed in 0.2.50 at the user's request. This historical source record is retained; the current package no longer contains or loads those files.

- Adapted the optical crescent-ring and silk-wave shaders from the user's `claudio_1_1_webgl.html` (SHA-256 `2853d1a6d8cdfbcdcb8392f0d5e2edeeb8af1707192335e9c397bd487f4cb876`), supplied on November 28, 2026. The file contains no explicit third-party license declaration; this is recorded as a user-provided reference, not described as an MIT dependency.
- Only shader code was adapted, including defined-edge smoothstep operations, transparent output and a content-aware center gap. Demonstration songs, oscillator audio, uploads, standalone controls, remote libraries and fonts are not included.
- The new idle view reuses the existing real-audio analyser and displays only the current track title. Lyrics remain in their original independent view. The previous album shader and pixel clock remain unchanged. No new package or persistent background process was added.

## 0.2.30 user-provided pointer feedback reference

The entry spring, 20-particle micro-burst and thin shock ring are adapted from the user's claudio_edge_hud.html. As noted above, no explicit third-party license was supplied for that reference; it is not labeled as an open-source dependency. The implementation adds bounded, time-based rendering, reduced-motion handling, and four-edge native window padding without importing demo audio, mock UI or new dependencies.

## 0.2.44: 3D album / immersive Warp adaptation (historical; inactive since 0.2.49)

- Source: https://github.com/festanqueiro/threejs-visualisers, pinned commit `3a4ea3fcd7d9e1ead02c75999c36e3c03eae70b9`.
- Copyright (c) 2026 Francisco Estanqueiro. ISC permission and disclaimer are reproduced in `desktop/third-party/threejs-visualisers-LICENSE.txt` and included in the desktop package.
- Adapted `src/themes/warp.ts` spectrum-ribbon stamping, perspective ring-history arrangement and depth-travelling star field, plus `src/shared.ts` logarithmic spectrum smoothing. Claudio supplies a compact WebGL 1 backend in `pwa/orbit-scene.js`, `pwa/orbit-shaders.js` and `pwa/audio-visualizer.js` rather than importing the upstream application or its Three.js engine. No upstream models, audio, demo, fonts, controls, synthetic idle beat or telemetry are included.
- Modifications: 24 bounded rings / 1,800 stars; existing real-music analyser and onset envelopes; transparent compositing; photo-safe depth occlusion; aspect-preserving local photo textures and crossfade; clock-safe viewport; reduced-motion handling, hidden-view suspension, context-loss recovery and a 2.3-megapixel render budget. Original photos, credentials and history are never bundled.
- In 0.2.44 this renderer was active for the atmosphere wall and desktop immersive view; it is inactive and excluded from packages since 0.2.49. The former `stardust-shaders.js` is no longer imported or distributed. Its source is retained pending any separately confirmed file cleanup. The user-provided dusk-pavilion painting remains the local default album image; it is not an upstream asset.
- Upstream source review hashes: Warp `2b8bd496e1a1bac912b3ce557a11d44ef76d4f71dc7d73b0ab76e25c31aea362`; shared helpers `7b7eeba70415d2f183fd3af386fa196745b21df24ac954f98d0a0ea1618a7210`; ISC license `c69c7eaf678837de3f9f5c661256a7cb3c1bbd4d1aeccb7dbda33cfdff4584b2`.

## 0.2.49: Original depth stage and particle lyrics

- The user requested a reference study of https://github.com/XxHuberrr/Mineradio-paused at commit `649c787d22fd283b5431899eca3ee6a509319247`. That project declares GPL-3.0. Selected files were inspected inertly with REA; they were not executed, copied, translated, bundled or imported into the Claudio runtime. The reference snapshot and analysis evidence stay in the non-distributed desktop-build research folder. No Mineradio branding, fonts, models, shaders, presets, or other assets are distributed. This is not a pixel-identical port.
- `pwa/stage-scene.js`, `pwa/stage-shaders.js`, `pwa/stage-lyric-texture.js` and `pwa/stage-visual.css` are new, independently written implementations of generic perspective, audio-band response, local photo texturing, and timed lyric transitions. They use no new runtime dependency.
- The existing Claudio audio graph, photo carousel and user-supplied dusk painting remain in use. The old Warp module files are retained for separately confirmed cleanup, not imported by the active renderer and explicitly excluded from the desktop package. Historical license notices are retained.

## 0.2.55 tool layer

The active music catalogue is exclusively the bundled NeteaseCloudMusicApiEnhanced dependency. No additional runtime dependency was added. The retired Audius adapter is retained as inactive source only and excluded from the distributed application. Existing dependency licenses remain intact.

## 0.2.62: Explicit Fish API transport

- Undici 7.30.2 is now a direct runtime dependency (MIT license, upstream https://github.com/nodejs/undici). Its existing license is retained in the packaged dependency.
- The optional HTTP/HTTPS proxy is scoped to Fish API requests; no global dispatcher or system-proxy setting is changed. Recipients supply their own credentials and, if needed, proxy address. Local Windows voice fallback is opt-in and disabled by default.
