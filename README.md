# 微信输入法语音输入 · dsh-wetype-voice

**把 DSH 输入框旁的麦克风按钮换成微信输入法（WeType）的语音听写。** 点一下麦克风，插件替你按微信输入法的语音快捷键，微信输入法弹出它自己的「语音输入」窗口，说出来的字直接写进 DSH 草稿——识别、标点、上屏都由微信输入法完成，DSH 不碰音频。

[English](README.en.md) | 简体中文

> 遇到问题或有改进想法？欢迎到 [GitHub Issues](https://github.com/luoshuizhiwei/dsh-wetype-voice/issues) 告诉我们。

![输入框里的麦克风与展开的听写状态行](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/listening-with-draft.png)

> 仅 Windows。需要本机已安装微信输入法（WeType）并开启「语音输入」；微信输入法 PC 版识别走腾讯云端，需要联网，离线不可用。不是腾讯/微信或 DeepSeek 官方项目。

## 为什么需要它

DSH 自带的语音输入走本地 SenseVoice 模型，要单独下载模型；如果你本来就用微信输入法打字，它的语音识别已经装在机器上、中文标点也更顺手。这个插件不重复造识别器，只是把 DSH 的麦克风按钮接到微信输入法自己的语音输入上，所以：

- 识别、标点整理、个人词库都沿用微信输入法的设置；
- 不占额外模型和显存，也不调用 DeepSeek 的语音接口；
- 文字落在草稿里可改可删，**默认不会替你发送**。

## 怎么用

![输入框右下角的麦克风按钮](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/composer-mic-idle.png)

1. 在「插件」里启用本插件后，输入框右下角原来官方语音输入的位置会出现麦克风按钮（28×28 轮廓图标，标题「语音输入（微信输入法）」）。
2. 点一下：如果快捷键对得上，微信输入法会弹出它的「语音输入」窗口，同时 DSH 输入框的工具栏**展开成一行**——左边圆形停止按钮、中间脉冲绿点和「微信输入法正在听，说完点一下结束」、右边「完成」按钮。说话的文字由微信输入法直接写进草稿；说完点左边或右边任一按钮结束（静音约 1–3 秒也会自己收尾）。
3. 如果点了没反应：打开「插件 → 已安装 → 微信输入法语音」→ 点组件行的「微信输入法语音」进入配置页，核对「语音快捷键」。本机微信输入法 3.0.4.27 实测绑定是 **左 Ctrl + F1**（`lctrl+f1`），插件默认也是它；新版微信输入法默认可能是 `ctrl+win`，所以两者都在自动探测候选里。可以点「录入」按你的实际快捷键，或点「自动探测」让插件逐个试候选组合，也可以直接填写后点「保存」。保存后下一次点击就生效，不用重启。
4. 若仍没有语音窗：到 微信输入法 → 设置 → 语音输入 确认「语音输入」已开启；到 设置 → 快捷键 → 语音输入 确认绑定。
5. 听写中不要连续快点「完成」：结束请求发出后按钮会变灰并转圈，等它回到麦克风图标再开始下一次。
6. **光标位置会被保留**：把光标放在草稿开头、中间或新换的一行再点麦克风，识别出的文字就从那个位置插入，不会跳到末尾，也不会插回上一行。
7. **听写过程中光标会被"锁"在输入框里**：听写时如果你用鼠标点了别处、把光标移出输入框、或切到别的窗口，插件会把焦点和光标拉回你开始听写时的位置，微信输入法的文字仍然一句一句地写进草稿；不会出现微信输入法把整段听写攒在自己窗口里、结束时又整段倒回草稿造成文字重叠。听写时你主动在输入框内移动光标是允许的，插件会跟着你新放的位置。切到别的应用时插件不会抢你的焦点，切回 DSH 时立刻把光标放回去。

### 选择题 / 需要输入「其他」时

模型给出选项让你选（提问卡片）时，输入框工具栏会被提问卡片替换，原来的麦克风按钮不在了。插件会在提问卡片的回答输入框右侧放一个小麦克风：点它就开始微信输入法听写，识别出的文字直接写进当前回答框；说完点 DSH 的「完成」或小麦克风结束（**不会自动发送答案**，仍由卡片自己的「提交 / 下一步」按钮决定）。Ctrl+Shift+D 在这个界面同样可用。

### 其他快捷操作

- **右键麦克风**：直接打开本插件在插件管理里的页面（等价于 插件 → 已安装 → 微信输入法语音）。
- **Ctrl+Shift+D**（DSH 窗口在前台时）：开始 / 结束听写，等价于点麦克风。走 DSH 官方快捷键服务注册，可在 DSH「设置 → 快捷键」里看到并改键；服务不可用或键位冲突时自动退回页面内监听，再不行就只用麦克风按钮。
- **说完自动发送**（默认关）：在配置页勾选并保存才生效。开启后，**只有点 DSH 听写状态行上的「完成」按钮**、且草稿比开始前多了文字时，才会等一会儿（默认 600 毫秒，可调 0–3000）再自动提交；**点微信输入法自己的「完成」、静音自动收尾或再点麦克风结束，都不会发送**，文字只留在草稿里。草稿没变不会发；延迟期间再点一下麦克风可以取消本次发送。
- **听写中实时显示字数和计时**（0.2.8）：状态行显示「已识别 N 字 · 分:秒」；听写条展开时带有柔和的绿色呼吸波形。计时放在读屏播报区之外，不会被读屏软件反复念出来。
- **听写完成可一键「撤销」**（0.2.8）：听写结束、文字留在草稿且本次没有触发其他提示时，麦克风上方会出现 12 秒的「已插入 N 字 · 撤销」。点「撤销」恢复听写前的草稿；如果听写后草稿又被改过，会拒绝撤销并提示手动删除，不会覆盖后来的编辑。
- **最近听写记录（仅本机）**（0.2.8）：默认把最近 20 条听写文字保存在 `~/.dsh/wetype-voice-history.json`（不上传）。配置页「最近听写（仅本机）」显示最近 10 条并可复制、一键清空；可在配置页关闭。
- **开始 / 结束轻提示音**（0.2.8，默认关）：配置页开启后，开始和结束听写时各播放一声很轻的正弦提示音（只在本机浏览器播放，不需要麦克风权限）。
- **网络中断更清楚**（0.2.8）：听写中浏览器断网时立即提示「微信输入法语音识别需要联网……网络异常，语音中断」；听写结束仍没有文字时，提示也会说明中途断掉可能是网络波动导致。
- **微信输入法升级提示**：插件会记住上次确认可用的微信输入法版本和快捷键。以后微信输入法自动升级后，配置页顶部会出现一条黄色提示，提醒核对快捷键或点「自动探测」；保存一次或探测成功后提示消失。
- **中英文界面自动跟随 DSH**（0.2.8）：跟随 DSH「设置 → 语言」（`<html lang>`）自动切换界面文字；DSH 为中文时全中文，英文时全英文。

## 安装

**通过 npm 安装（推荐）**：

```sh
dsh plugin add @luoshuizhiwei/dsh-wetype-voice
# 固定到指定版本：
dsh plugin add @luoshuizhiwei/dsh-wetype-voice@0.2.8
```

包地址：https://www.npmjs.com/package/@luoshuizhiwei/dsh-wetype-voice 。在「插件 → 添加插件」里也可以填 `@luoshuizhiwei/dsh-wetype-voice`。

**通过 GitHub 安装**（DSH 插件管理器也支持 git 仓库和 tarball 两种来源）：

```sh
dsh plugin add github:luoshuizhiwei/dsh-wetype-voice
```

也可以在「插件 → 添加插件」里填仓库地址 https://github.com/luoshuizhiwei/dsh-wetype-voice，或下载 [Releases](https://github.com/luoshuizhiwei/dsh-wetype-voice/releases) 里的 dsh-wetype-voice-<版本>.tgz 后在「添加插件」里填它的完整路径。

安装或升级后，请**完整退出并重新打开 DSH**，让界面和宿主加载同一版本。

兼容的 DSH 版本：`0.3.0-rc.4`、`0.4.0-rc.1` 与 `0.4.0-rc.2` 实测可用；`engines.dsh` 声明为 `^0.3.0-rc.4 || >=0.4.0-rc.1 <0.5.0-0`。DSH 升级后如果「插件」页提示不兼容，先看看 npm 上有没有新版本（本插件 0.2.5 起支持 0.4.0-rc.1，0.2.7 起在 0.4.0-rc.2 上实测）。

安装后，本插件的 bundle patch 会停用官方语音输入的 5 个条目（麦克风按钮、语音服务、SenseVoice、DeepSeek 语音 Provider、HTTP 语音 API）。**在「插件」里禁用本插件即可恢复官方语音输入**；你的 `speech-to-text.defaultProvider` 配置原样保留。

## 配置项

配置存在 `$DSH_HOME/wetype-voice.json`（默认 `~/.dsh/wetype-voice.json`），只保存你改过的覆盖项，不改 profile 的 `cordis.patch.yml`。同一文件里插件会自动写入 `verified: { version, hotkey, at }`——上一次确认可用的微信输入法版本与绑定，用于升级提示。

| 字段 | 默认 | 说明 |
|---|---|---|
| `hotkey` | `lctrl+f1` | 必须与微信输入法「启动语音输入」的快捷键一致；支持 `ctrl/alt/shift/win`、`lctrl/rctrl/lalt/ralt/lshift/rshift/lwin/rwin` 修饰键，主键可为字母/数字/F1–F12/空格等；Win 也可以作为最后一个主键（如 `ctrl+win`） |
| `injectMode` | `scan` | `scan` 扫描码（默认，最接近物理按键）/ `vk` 虚拟键码。没有 `both`：微信输入法语音是开关式，同一组合发两次会开了又关 |
| `guard` | `auto` | `auto` 只在本应用（`DeepSeek Harness.exe`）前台时发键；`list` 只允许 `allowProcesses` 里的进程；`any` 不检查 |
| `allowProcesses` | `[]` | `guard = list` 时允许的进程名 |
| `trustedHosts` | `[]` | 仅通过 profile 的 loader 配置；默认只接受本机 `localhost` / `127.0.0.1` / `[::1]`。如果 DSH Web 通过局域网主机名访问，把该 `host:port` 填进来（显式 opt-in，仍要求 Origin/Referer 同源） |
| `leadMs` | `60` | 发键前的等待（毫秒，0–2000） |
| `autoSend` | `false` | 说完自动发送开关（默认关） |
| `autoSendDelayMs` | `600` | 自动发送前的延迟（毫秒，0–3000） |
| `awayDup` | `fix` | 听写中切到别的软件窗口再回来、微信输入法把开头重复上屏时怎么办：`fix` 自动去掉重复的一份并提示 / `warn` 只提示、不改草稿 / `off` 不处理。没切过窗口不会触发 |
| `sound` | `false` | 开始 / 结束听写播放轻提示音（默认关） |
| `history` | `true` | 在本机 `~/.dsh/wetype-voice-history.json` 保存最近 20 条听写记录（可配置页复制/清空，不上传） |

![右键麦克风直达插件详情页](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/right-click-plugin-page.png)

## 出问题了怎么办

- **点击后按钮变红 / 弹出错误气泡**：说明快捷键已发出，但约 1.2 秒内没有看到微信输入法的「语音输入」窗口。多半是快捷键不一致或微信输入法语音输入未开启。按上面的路径核对；在配置页点「自动探测快捷键」。
- **提示 SKIP / 前台不是 DSH**：把 DSH 切到前台再点；或把 `guard` 改成 `list` 并填入相应进程名（例如用浏览器访问 DSH Web 时填浏览器进程名）。
- **提示 unknown key**：检查 `hotkey` 拼写；支持键名见 `lib/injector.ps1` 的 `ScanCodes` / `Modifiers`。
- **配置页出现「配置有警告」**：说明 `wetype-voice.json` 损坏，或里面某个字段类型/范围不对；插件已使用默认值并保留原文件（损坏时下次保存会先备份为 `.corrupt-*`）。按警告里点名的字段修正即可。
- **说完了字没进去**：确认 DSH 输入框有焦点；本插件只负责唤出微信输入法的语音窗，文字上屏由微信输入法完成。
- **切到别的软件窗口再回来，开头重复了一段**：这是微信输入法在窗口失焦时提交了未完成的半句、回来后又把整句重发造成的。默认（`awayDup: fix`）会在听写结束时自动去掉多出来的那份并在麦克风上方提示；可在配置页「切到别的软件窗口再回来后出现重复文字时」改成「只提示，不改草稿」或「不处理」。
- **听写中途提示「网络异常，语音中断」**：这是微信输入法自己的云端识别断了网（本插件代码不会发这句话）。检查网络/代理连接后重新点麦克风开始即可；0.2.8 起断网时插件也会主动提示。

![浅色主题下的状态行、提示与配置按钮配色核对](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/light-theme-check.png)
- **自动发送没触发**：确认配置页已勾选「说完自动发送」并保存；确认你是点的 **DSH 状态行上的「完成」按钮**（点微信输入法自己的「完成」、静音收尾或再点麦克风都不会发送）；且本次听写确实让草稿多了文字；若在延迟期间再点了一次麦克风，本次发送会被取消。
- **Ctrl+Shift+D 没反应**：确认 DSH 窗口在前台；到 DSH「设置 → 快捷键」看「微信输入法语音输入（开始/结束）」是否被改键或与其他快捷键冲突。系统级热键（DSH 不在前台时）本插件不做。

## 已知限制

- **仅 Windows**：注入依赖 Windows `SendInput` 和 PowerShell；macOS / Linux 无法使用（`package.json` 声明了 `os: ["win32"]`，npm 在其它平台上会拒绝安装）。
- **依赖微信输入法自己的语音输入**：微信输入法没装、没开语音输入、或快捷键对不上时，插件只能报错，不能替你识别。
- **不是系统级热键**：Ctrl+Shift+D 只在 DSH 窗口内有效（且 `guard=auto` 要求 DSH 在前台）。
- **自动发送默认关**：开启后确实会替你按下发送，请先确认延迟与使用场景；本插件不判断草稿内容是否适合发送。
- **微信输入法升级可能改窗口类/标题或快捷键**：状态探测按 `wetype.*` 窗口 + 标题含「语音」判断；升级后如失效，配置页会给出提示，届时更新插件即可。

## 反馈与建议

- **反馈问题 / 提建议**：到 [GitHub Issues](https://github.com/luoshuizhiwei/dsh-wetype-voice/issues) 新开一条即可，中文英文都行。
- **反馈问题时顺手带上**：DSH 版本、微信输入法版本（配置页顶部有显示）、你点了什么、看到了什么（有截图更好）。

## 实现

- `cordis.patch.yml`：停用官方语音输入 5 条 + 插入 `wetype-voice`。
- `lib/index.js`：Host，`POST /wetype/api`（回环 / 同源校验；`status / probe / state / trigger / detect / save / ping ...`），管理设置覆盖文件并驱动注入器。
- `lib/injector.ps1` + `lib/injector.js`：常驻 PowerShell 注入器。`SendInput` + `KEYEVENTF_SCANCODE`；支持 Win 作为主键（带 `KEYEVENTF_EXTENDEDKEY`）；前台守卫；以可见的 `wetype.*` 窗口标题含「语音」判断是否正在听。
- `client.js`：由 `src/client/*.js` 构建产出的单文件浏览器包（`npm run build` 生成，`npm test` 自动校验两者同步、并检查每条中文文案都有英文翻译）。在 `conversation.input.activity` 槽位放麦克风按钮（与官方语音按钮同位置）；在 `plugins.row.config` 槽位提供配置页；在 `shell.overlay` 槽位挂提问卡片（选择题「其他」）的小麦克风。`require("react")` 与 `require("react-dom")`（用 `createPortal` 把小麦克风挂进回答输入框）；可选读取 `shortcuts`（快捷键）与 `pluginNavigation`（右键进插件页），缺服务时自动跳过。
- `src/client/`：客户端源码按职责拆分为 `00-core.js`（常量/宿主通信/提示音）、`05-i18n.js`（语言检测与中英词表）、`10-dom-caret.js`（输入框与光标守护）、`20-ui-style-dedup.js`（图标/样式/切屏去重）、`30-voice-button.js`（主麦克风与听写状态行）、`40-question-mic.js`（提问卡片小麦克风）、`50-config-form.js`（配置页）、`60-apply.js`（插件注册与快捷键）、`70-exports-tail.js`（导出尾部）。改客户端代码请改 `src/client/` 后运行 `npm run build`。

开发与测试：`npm test` 先校验 `client.js` 与 `src/client/` 同步且英文翻译齐全，再依次跑 9 套离线测试——`tests/host-smoke.mjs`、`tests/client-load.mjs`、`tests/button-autosend.mjs`、`tests/question-mic.mjs`、`tests/caret-preserve.mjs`、`tests/caret-guard.mjs`、`tests/away-duplicate.mjs`、`tests/injector-protocol.mjs`（Windows 上实测 PowerShell 注入器的 `PARSE` 协议，非 Windows 自动跳过）与 `tests/i18n.mjs`；Node ≥ 20；Windows 上会额外实测本机 PowerShell 注入器与微信输入法。验证记录见 [docs/verification.md](docs/verification.md)，优化记录见 [docs/optimization.md](docs/optimization.md)，调研与设计见 [docs/research.md](docs/research.md)、[docs/design.md](docs/design.md)。

## 与上游的关系

本项目基于 [shimiei/dsh-wetype-voice](https://github.com/shimiei/dsh-wetype-voice) 0.2.0（MIT）的思路与代码修改，主要改动：

- 修复 `injector.ps1` 不能把 Win 当作主键的问题（`ctrl+win` 之前返回 `unknown key 'win'`），加入 `PARSE` 只读测试命令；移除 `both` 模式（同一组合发两次会开了又关）。
- 默认快捷键改为 `lctrl+f1`（本机 WeType 3.0.4.27 实测绑定）；`detect` 候选表依次加入 `lctrl+f1`、`ctrl+win`。
- 补齐禁用的官方语音条目 `speech-to-text-deepseek`（上游漏掉）。
- Host 路由显式 `auth: 'anonymous'`（保留自己的回环 / 同源校验），适配 DSH 0.3.0 的默认路由鉴权。
- 修复状态探测 bug：Node 以 UTF-8 发送的 `STATE|语音` 被 Windows PowerShell 按 OEM 代码页解码，永远返回 hidden；现在默认只发 `STATE`（注入器内置中文默认值），并设 `[Console]::InputEncoding = UTF8`。
- 触发后轮询确认微信输入法语音窗是否真的出现；没出现时明确报错，不假装在听。
- 界面重写为官方语音输入风格（28×28 轮廓麦克风、听写时展开状态行并隐藏普通控件、全部使用 `--dsw-alias-*` 主题 token）。
- 0.2.0 新增：右键进插件页、Ctrl+Shift+D 快捷键、说完自动发送（默认关）、微信输入法升级提示、错误气泡。
- 0.2.1：自动发送改为只在点 DSH「完成」按钮时触发（点微信输入法自己的「完成」/静音收尾/再点麦克风都不发送）；提问卡片（选择题「其他」）的回答输入框增加语音麦克风；修复点完成后麦克风按钮残留悬停底色。
- 0.2.2：修复点击语音输入时光标跳到末尾（现在保留你放光标的位置，在草稿开头/中间/新换行处开始听写文字就插在那里）；修复换行后听写文字又回到上一行末尾的问题。
- 0.2.3：听写全程守住输入框的焦点和光标位置——中途鼠标点了别处、光标离开输入框、或切到微信输入法窗口再回来，都会自动把焦点和光标放回原处，微信输入法继续把文字写进草稿，不再出现它把整段话攒起来、结束时整段倒回造成文字重叠；也不会在你切到别的应用时抢焦点（切回 DSH 立刻恢复）。
- 0.2.4：正式上架 npm（`dsh plugin add @luoshuizhiwei/dsh-wetype-voice`），配置 GitHub Actions OIDC 自动发布到 npm；代码与 0.2.3 一致。
- 0.2.5：适配 DSH 0.4.0-rc.1——`engines.dsh` 扩为 `^0.3.0-rc.4 || >=0.4.0-rc.1 <0.5.0-0`，在 0.4.0-rc.1 上重新核对用到的槽位 / 服务 / 路由接口并实测；代码与 0.2.4 一致。
- 0.2.6：修复深色主题下听写状态行的「完成」按钮变成白底白字、看不见字的问题（改用宿主主按钮成对的填充色 / 前景色 token，配置页的「保存」主按钮同样修好）；提问卡片错误气泡改用同一套自适应底色。
- 0.2.7：新增切屏去重（`awayDup`，默认 `fix`）——听写中切到别的软件窗口再回来、微信输入法把开头重复上屏时自动去掉多出来的一份（可改为只提示/不处理），支持多句听写、草稿中间插入和英文句号边界；自动发送更稳——听写结束后的等待阶段出现可点击的「取消发送」按钮，发送前等草稿稳定再提交，检测到切屏重复上屏时绝不自动发送；键盘操作改进——状态行展开/收起时把焦点交到可操作按钮，状态文字单独播报，听写约 3 秒仍没有文字时才提示检查微信输入法麦克风，文字一出现就立刻收起提示（结束时也补提示）；多分栏时按输入框所属会话定位草稿与光标，提问卡片的小麦克风在目标消失或被替换时会先通知宿主停止听写再回到空闲；宿主加固——触发互斥（并发时返回 BUSY，客户端显示温和提示）、注入器子进程超时与代际隔离、`allowProcesses` 校验、保存热键前用真实解析器预校验、配置原子写入并在文件损坏时保留备份、损坏/非法配置在配置页显示警告、错误信息不再带本机路径、可用 `trustedHosts` 显式放行局域网 Host；`package.json` 声明 `os: ["win32"]`，新增 Windows 注入器协议测试 `tests/injector-protocol.mjs`；CI 手动发布 Release 也会上传 tarball，预发布版本发到 npm 的 `next` 标签并标为 prerelease。
- 0.2.8：切屏去重修复——微信输入法在窗口失焦时给已上屏那份补上句末标点（如「有没有注意到？」），回来重发整句时也能识别并修正为「有没有注意到解耦啊？」；听写状态行新增「已识别 N 字 · 计时」与绿色呼吸波形，计时不再触发读屏播报；新增「已插入 N 字 · 撤销」12 秒撤销条（草稿被后续修改则拒绝覆盖）；新增本机最近 20 条听写记录（`wetype-voice-history.json`，可复制/清空/关闭，不上传）；新增可选开始/结束轻提示音（`sound`，默认关）；听写中断网立即提醒、结束时无文字提示说明可能是网络中断；提示气泡统一为带图标、可手动关闭、淡入淡出的小卡片；配置页重排（顶部状态摘要、分组标题、高级设置折叠、听写记录列表）；界面文字跟随 DSH `<html lang>` 自动切换中英文；浅色主题配色核对截图；客户端源码拆分到 `src/client/` 并由 `scripts/build-client.mjs` 构建出 `client.js`，新增英文界面测试 `tests/i18n.mjs`。
- 包名与客户端模块 id 改为 `@luoshuizhiwei/dsh-wetype-voice`；插件配置页使用独立的包作用域 key，避免与上游冲突。

## 发版（给维护者）

两条路都会自动把同一版本发到 npm（npm 侧审核放行需再等 3～5 分钟），并给对应的 GitHub Release 附上 `dsh-wetype-voice-<版本>.tgz`：

1. **在 GitHub 网页发布 Release**（自动发 npm + 上传 tarball）：先把 `package.json` 的 `version` 改成目标版本并合入 master，然后到仓库 Releases 页面点「Draft a new release」→ 新建标签 `v<版本>`（去掉 `v` 必须与 `package.json` 的 `version` 完全一致）→ 点「Publish release」。CI 检测到 Release 发布后会自动跑测试并用 OIDC 发到 npm；这个版本已经在 npm 上时不会重复发（跳过发布步骤），但 tarball 仍会补传到这个 Release。
2. **本地推标签**（自动发 npm + 自动建 Release 并上传 tarball）：改好版本号后执行 `git tag v<版本> && git push origin v<版本>`。CI 先测后发 npm，再建 GitHub Release（正文取自标签注解）并上传 tarball。
3. **预发布版本**（`package.json` 的 `version` 含 `-`，如 `0.3.0-rc.1`）：`npm publish` 自动带 `--tag next`（不覆盖 `latest`）；CI 也会把对应的 GitHub Release 标为 prerelease（推标签建 Release 时直接带 `--prerelease`，手动发布的 Release 由 publish job 补标记）。

上游版权与许可见 `LICENSE` 与 `NOTICE.md`。不是腾讯 / 微信或 DeepSeek 官方项目。

## 许可

MIT
