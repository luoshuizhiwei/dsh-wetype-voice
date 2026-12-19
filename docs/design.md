# 方案：自研 DSH 微信输入法语音插件

日期：2026-12-19。上游调研见 [research.md](research.md)。执行与验证结果见 [verification.md](verification.md)。

## 1. 目标

1. 在 DSH 输入框原「语音输入」麦克风位置放一个同位置的按钮：**点一下 = 调用微信输入法的语音听写**。
2. 说话的文字由微信输入法直接写进 DSH 草稿；再点一次可结束听写。
3. 不用 DeepSeek 的语音接口，不下载 SenseVoice 模型，不修改 DSH 核心。
4. 第一版只做 Windows（微信输入法 Windows 版）。

## 2. 方案选型

| 路线 | 评估 | 采用 |
|---|---|---|
| 注册一个 `speechToText` Provider（像官方 `deepseek-asr` 那样） | 官方接口只接收 WAV 并返回文字，不能把文字插入草稿；微信输入法没有可调用的 ASR API | 否 |
| 逆向微信输入法云端 ASR 协议（free-asr 等） | 非官方、无稳定保证、无 license / 未验证 Windows；还要自己录音、编码 Opus、处理上屏 | 否（仅记录） |
| **让 DSH 按钮模拟微信输入法的语音快捷键** | 复用微信输入法自己的录音、云端识别、标点整理与文字上屏；不接触其私有协议 | **是** |

## 3. 实现（独立插件 `@luoshuizhiwei/dsh-wetype-voice`）

源码位置：`<本地工作区>\package`。
基于 [shimiei/dsh-wetype-voice](https://github.com/shimiei/dsh-wetype-voice) 0.2.0（MIT）的思路与代码做修改，署名见包内 `NOTICE.md`。

### 3.1 组成

- `package.json`：包名 `@luoshuizhiwei/dsh-wetype-voice`、`engines.dsh ^0.3.0-rc.4`、`dsh.bundle.patch`、`dsh.client`、`exports` 含 `.` / `./client` / locale / icon。
- `cordis.patch.yml`
  - 禁用官方语音输入的 **5** 条：`ui-voice-input`、`speech-to-text`、`speech-to-text-sensevoice`、`speech-to-text-deepseek`、`api-speech-to-text`（社区版漏了第 4 条）。
  - `insert` 本插件的 `wetype-voice` 行，默认配置 `hotkey: lctrl+f1`（本机 WeType 3.0.4.27 实测绑定；新版默认可能是 ctrl+win）、`injectMode: scan`、`guard: auto`、`leadMs: 60`。
- Host `lib/index.js`
  - `POST /wetype/api`：`status / probe / state / trigger / start / stop / detect / save / setHotkey / setGuard / ping`。
  - 路由显式 `auth: 'anonymous'`，并保留自己的回环/同源检查（Host 在本机 127.0.0.1 上；拒绝跨站 Origin）。
  - 设置覆盖文件 `$DSH_HOME/wetype-voice.json`（不写 profile 的 `cordis.patch.yml`）；页面可改，无需重启。
  - **新增**：触发后短暂轮询 `state`，把 `listening` 返回给页面；没有看到语音窗时给出明确提示，而不是假装在听。
  - **新增**：`detect` 候选表加入 `ctrl+win`（新版微信输入法默认），并保留社区版常用候选。
- 注入器 `lib/injector.ps1`（常驻 `pwsh`/Windows PowerShell 5.1，UTF-8 BOM）
  - `SendInput` + `KEYEVENTF_SCANCODE`；支持右/左修饰键与扩展键。
  - **修复**：`win / lwin / rwin` 加入主键表（`ScanCodes` / `VkCodes`），主键为 Win 时带 `KEYEVENTF_EXTENDEDKEY`。`ctrl+win` 不再报 `unknown key 'win'`。
  - 前台守卫：默认只向 DSH 自身进程发送；可设 `list` / `any`。
  - 语音窗探测：可见的 `wetype.*` 窗口中标题含 `语音`。
  - 新增只读 `PARSE|<hotkey>` 命令用于离线测试（只校验键表，不发键）。
- Client `client.js`
  - 在 `conversation.input.activity` 槽位注册麦克风按钮（与官方语音按钮同位置）。
  - 点击：`ensureComposerFocus()` → `POST /wetype/api {op:'trigger'}` → 根据返回的 `listening` 切换「正在听」；轮询 `state`，语音窗消失即恢复 idle。
  - 在 `plugins.row.config` 槽位注册配置页（key = `@luoshuizhiwei/dsh-wetype-voice#wetype-voice`）：快捷键录入（支持左右修饰键和 Win）、自动探测、注入方式、前台守卫、试一次。
  - 保留上游的内联样式与组件结构（不依赖额外 client 包，只 `require('react')` 与 `slots`）。
- 元数据：`locale/zh.json`、`locale/en.json`、`icon.svg`、`README.md`。

### 3.2 热键策略

- 默认 `lctrl+f1`（本机 WeType 3.0.4.27 在 设置 → 快捷键 → 语音输入 的绑定）；`ctrl+win` 作为第二候选保留，供新版默认。
- 配置页可「录入」任意组合键，或「自动探测」；候选顺序：
  `lctrl+f1 → ctrl+win → ralt+space → rctrl+space → lalt+space → ctrl+space → ctrl+alt+space → rctrl+ralt+space → lctrl+space → shift+space`
- 若点了按钮但 1.2 秒内没有看到微信输入法「语音输入」窗口：返回 `ok:false, code:'NO_WINDOW'`，按钮变红并提示去微信输入法 → 设置 → 快捷键 → 语音输入 确认绑定。避免“假成功”。
- 若语音窗已经显示，再点一次发送同一个快捷键（开关式）并等待其消失。

### 3.3 开关与回滚

- 禁用本插件（Plugins → 关闭）→ 其 bundle patch 不再生效 → 官方语音输入 5 条恢复；用户的 `speech-to-text.defaultProvider: deepseek-asr` 覆盖仍保留。
- 不修改官方 bundle 的文件，不改 DSH 核心。
- 安装走 `plugin_manager install_bundle`（由 DSH 自己更新 profile 的依赖与 bundles 列表）；另存一份 profile 的 `package.json` 备份到 `evidence/`。

## 4. 与重启插件的关系

**不并入** `dsh-desktop-restart`，作为独立插件交付。理由：重启插件职责与风险高、工作树有未提交的 14 个修改文件（+1346 行），合并会拖累其发布/测试链且无法独立回滚；没有可复用的代码。详细见 [research.md](research.md) §5。

## 5. 验收

必须做到：

- [x] 包内 JS 语法通过（`node --check`）；PowerShell 注入器能启动 `READY|1`，`PARSE|ctrl+win` 返回 OK（不实际发键）；`SEND|ctrl+win|list:__none__|0|scan` 返回 SKIP 而不是 ERR。
- [x] `plugin_manager install_bundle` 返回成功；`cordis_inspect` 能看到 `wetype-voice` 条目处于 active 且官方 5 条语音输入不再 active。
- [x] `GET` 页面可到达的 `/wetype/api`（status/probe）返回正确：`weType.installed=true, version=3.0.4.16`。
- [x] 客户端 slot 已注册（能查到 `conversation.input.activity` 的 `wetype-voice` 注册）；因无浏览器控制，实际视觉只做静态核对并如实说明。
- [x] 安装后不破坏 profile 中其他插件与既有 `speech-to-text` 配置（对比备份）。
- [x] 记录未验证项：真实说话 → 文字上屏（需真实麦克风）；本机微信输入法的实际语音快捷键/开关。

## 6. 风险

- 微信输入法版本更新可能改快捷键、窗口类或语音窗标题；可通过配置页改键，但若窗口类/标题改了，状态探测需更新。
- 依赖微信输入法云服务；离线不可用；音频会发给腾讯。
- 模拟快捷键依赖前台是 DSH（默认守卫）；切到别的窗口会 SKIP，不会乱按键。
- 社区上游 1★、很新；本插件只修已知问题并做本机静态/接口验证，不等于长期维护保证。
