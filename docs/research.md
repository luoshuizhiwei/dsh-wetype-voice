# DSH × 微信输入法语音：调研记录

日期：2026-12-19（Asia/Hong_Kong）
环境：DSH Desktop `0.3.0-rc.4`，Windows x64；本机微信输入法 `3.0.4.16`（`C:\Program Files\Tencent\WeType\3.0.4.16`）。

## 1. 问题

让 DSH 输入框旁的麦克风按钮在点一下之后，调用「微信输入法」的语音听写；语音识别与文字上屏都交给微信输入法。并评估能否并入用户自己的 `dsh-desktop-restart`（下称「重启插件」）。

## 2. 微信输入法侧的事实

### 2.1 安装与语音能力

- 进程：`wetype_update.exe`（设置窗/更新）、`wetype_renderer.exe`、`wetype_server.exe`、`wetype_service.exe`。
- 中文输入法由 TSF 文本服务提供：CLSID `{86598FB9-66A2-463E-B9C2-AEB906D477AD}` → `C:\Windows\system32\wetype_tip.dll`（显示名 `WeType`）。本机 `zh-Hans-CN` 的输入法提示为 WeType，布局 `0x8040804`。
- 安装目录有 `voice_engine\vad`（Silero VAD，约 85 KB），但**没有本地 ASR 模型**。PC 版语音识别走云端（腾讯），离线不可用；`BuildIn\stt.bin` 是输入法词库相关文件，不是可直接调用的语音模型。
- `%LOCALAPPDATA%\Tencent\WeType\VoiceSummary` 有加密的 `transcript.txt.enc` / `recap.html.enc` 与 `key.dpapi`，说明本机用过语音相关功能（时间 12-12～12-15）；这属于用户的语音摘要数据，未读取明文。
- 官方更新日志：Windows 2.1.0（2026-06）起有语音输入；2.1.0.36 起提示长按 `Ctrl+Win`；3.0.4.16 的更新日志提到「语音个人词典」。社区资料称桌面版语音需联网。

### 2.2 语音窗与触发

- 枚举顶层窗口可见：WeType 常驻一个隐藏的语音窗 `class = wetype.flutter.setting`、`title = 语音输入`；另有同 class 的 `设置` 窗口、状态栏窗口 `wetype.statusbar.window`、候选窗 `WeType.NativeCandidate.*`。
- 候选窗在真实输入时可见：用 `SendInput`（扫描码）向一个获得焦点的测试文本框发送 `a`，`WeType.NativeCandidate.Direct2D.v2` / `Decoration.v2` 变为可见，证明 (a) 本机 WeType 是活跃 TSF 输入法，(b) `SendInput` 的扫描码注入能到达 WeType。
- 语音窗在测试中没有被 `Ctrl+Win` 或 `右 Alt+空格` 的 `SendInput` 扫描码唤出（测试文本框在前台、HKL 为 `0x8040804`）。不能据此断言这两个快捷键无效：也可能是微信输入法设置里把「语音输入」关了、换了别的快捷键，或该热键只在特定状态生效。**实际绑定必须可配置，并应提供自动探测与手动录入。**
- 社区实现 `shimiei/dsh-wetype-voice` 的 README 说明：语音触发走低级键盘钩子 / RawInput，`RegisterHotKey`、`PostMessage(WM_HOTKEY)` 都不参与；只能用 `SendInput` 扫描码。它记录的作者机器绑定为 `右 Alt + 空格`。
- 微信输入法没有对外开放的语音 API / SDK。要“真正调它的引擎”，只能走逆向协议或注入原生进程，属于非官方且易随版本失效的路线。

### 2.3 可参考的社区项目

| 项目 | 许可证/热度 | 做法 | 结论 |
|---|---|---|---|
| [shimiei/dsh-wetype-voice](https://github.com/shimiei/dsh-wetype-voice) | MIT，1★，2026-10-24 最后更新 | DSH 插件；Host 路由 + 常驻 PowerShell 注入器；Client 在输入框麦克风位置画按钮；模拟微信输入法语音热键 | 最贴近需求；作为自研起点（保留 MIT 署名）。有 Win 键 bug，未在 0.3.0-rc.4 验证 |
| [nomoat/free-asr](https://github.com/nomoat/free-asr) | 无 LICENSE，4★ | 逆向 WeType 云端 ASR WebSocket 协议；TypeScript/Python/Rust/Swift 客户端 | 非官方、无 license、未验证 Windows；不建议依赖 |
| [kumaocoffee/wechat-asr](https://github.com/kumaocoffee/wechat-asr) | MIT，0★ | Windows 桥，暴露 OpenAI 兼容 `/v1/audio/transcriptions`，`wetype-voice` 等模型；验证的是 WeType 3.0.0.34/0.3.0.37 | 旧版；需 Python 环境/打包 exe；不是官方接口。可作为后备研究，不纳入第一版 |

## 3. 社区插件 `dsh-wetype-voice` 0.2.0 的代码审阅

结构：`cordis.patch.yml` + `lib/index.js`（Host，15 KB）+ `lib/injector.js` / `lib/injector.ps1`（常驻 PowerShell）+ `client.js`（22 KB）+ `install.ps1`。

- Host 通过 `ctx.webServer.register({kind:'exact', path:'/wetype/api', handler})` 提供 `status/probe/state/trigger/start/stop/detect/save/setHotkey/setGuard/ping`。
- Client 在 `conversation.input.activity` 槽位注册按钮；`plugins.row.config` 槽位注册配置页（key 为 `${bundle}#${rowId}`，见下）。按钮 `onMouseDown` 阻止默认行为并给 `[data-lexical-editor="true"]` 补焦点。
- 补丁禁用内置语音输入的 4 条（`ui-voice-input`、`speech-to-text`、`speech-to-text-sensevoice`、`api-speech-to-text`），但**漏了 `speech-to-text-deepseek`**；该行注入 `speechToText`，服务被禁用后会处于未就绪/报错状态。
- 默认热键 `ralt+space`；`detect` 候选表没有 `ctrl+win`。
- **实锤缺陷**：`injector.ps1` 的 `ScanCodes` 没有 `win`，只有 `Modifiers` 有。`Invoke-Hotkey` 把最后一个 token 当主键并查 `ScanCodes`，因此 `SEND|ctrl+win|...` 返回 `ERR|unknown key 'win'`。README 声称支持 `win`，但当前代码只能把它当修饰键。
- 对 DSH 0.3.0-rc.4 的静态核对：`conversation.input.activity`、`plugins.row.config` 仍在（`dsh-client-ui-conversation`、`dsh-client-ui-plugin-manager` 的 client bundle）；`window.__ModuleLoader__.load({id,factory})` 模块格式与官方 client bundle 一致；`webServer.register` 的 `kind/path/handler` 仍支持。
- 0.3.0-rc.2 起 `webServer.register` 的默认 `auth` 是 `required`；该插件没有显式 `auth`。页面同源 fetch 通常带凭据，但未确认它在新版可用；自研版应显式声明匿名路由并保留自己的回环/同源校验，避免这个不确定性。

## 4. DSH 侧可用的接口（0.3.0-rc.4）

- 运行时版本经 `cordis_inspect` Host `Runtime.getVersion` 读得：`0.3.0-rc.4`。
- 官方语音输入 bundle 的 5 个条目：`speech-to-text`、`speech-to-text-sensevoice`、`speech-to-text-deepseek`、`api-speech-to-text`、`ui-voice-input`。当前 profile 启用了官方语音输入，且 `cordis.patch.yml` 把 `speech-to-text.defaultProvider` 设为 `deepseek-asr`（本地 SenseVoice 模型未下载）。
- 输入框相关 slot：`conversation.input.activity`（官方语音按钮就在这）、`conversation.input.left`、`conversation.input.right`。
- 插件管理器配置 slot：`plugins.row.config`；当前源码里 `rowConfigKey(bundle,rowId) = `${bundle}#${rowId}``，渲染参数为 `{view:'summary'|'page', entryKey:key}`。
- 安装：按 `dsh-doc` 建议，用 `plugin_manager install_bundle` 以绝对包目录安装；不要手改 profile 的 `package.json` / `cordis.patch.yml`。0.3.0 有 HMR，安装/重载后可能无需重启，但以返回的 `application` 为准。
- `engines.dsh` 以当前运行版本 `0.3.0-rc.4` 为下界（如 `^0.3.0-rc.4`）。

## 5. 与重启插件合并的评估

`%USERPROFILE%\.dsh\local-plugins\dsh-desktop-restart`（GitHub `luoshuizhiwei/dsh-desktop-restart`）：

- `package.json` 0.6.3；`engines.dsh >=0.2.0-rc.1`；`npm test` 是十条很重的回归链（Host、Client、Helper、引擎、倒计时等）；`lib/index.js` 约 247 KB、`lib/client.js` 约 464 KB。
- 工作树是**脏的**：14 个已修改文件（`lib/client.js` +537、`lib/index.js` +228、文档与多套测试，共约 +1346 行）以及 3 个未跟踪的 `.loomy-skill-learned-*` 目录。这些是用户的未提交资产，不能随意覆盖。
- 职责上它是“重启/定时/历史/体检”；语音是另一个领域。合进去会让每次语音改动都落在“结束主进程”这个高风险插件的发布链里，还要给它的 `client.inject` / bundle patch 增加语音相关项，影响面大、回滚不独立。
- 技术上能塞进去，但没有可复用的核心代码（它的 helper 是重启 helper，不是输入注入器）。
- **结论：不并入。独立插件 `@luoshuizhiwei/dsh-wetype-voice`，与重启插件并列安装、互不依赖。** 若以后语音稳定且确实想要“一个插件”，可再评估合并。

## 6. 未验证 / 待确认

- 本机微信输入法当前实际语音快捷键、语音输入开关是否开启：未能通过设置页 UI 读取（Flutter 不暴露 UIA 文本；鼠标 `SendInput` 绝对坐标能移动光标但测试点击未切换页面）。需插件提供可配置 + 自动探测。
- 用真实麦克风说话后，文字是否完整写入 DSH 的 Lexical 输入框：没有可用的合成麦克风输入，未端到端验证。已确认 WeType 是活跃输入法、`SendInput` 能唤出候选窗。
- `dsh-wetype-voice` 作者只在其机器上验证过（其默认 `ralt+space`）；没有在 DSH 0.3.0-rc.4 上的公开验收记录。
