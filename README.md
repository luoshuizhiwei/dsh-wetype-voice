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
- **微信输入法升级提示**：插件会记住上次确认可用的微信输入法版本和快捷键。以后微信输入法自动升级后，配置页顶部会出现一条黄色提示，提醒核对快捷键或点「自动探测」；保存一次或探测成功后提示消失。

## 安装

**通过 npm 安装（推荐）**：

```sh
dsh plugin add @luoshuizhiwei/dsh-wetype-voice
# 固定到指定版本：
dsh plugin add @luoshuizhiwei/dsh-wetype-voice@0.2.6
```

包地址：https://www.npmjs.com/package/@luoshuizhiwei/dsh-wetype-voice 。在「插件 → 添加插件」里也可以填 `@luoshuizhiwei/dsh-wetype-voice`。

**通过 GitHub 安装**（DSH 插件管理器也支持 git 仓库和 tarball 两种来源）：

```sh
dsh plugin add github:luoshuizhiwei/dsh-wetype-voice
```

也可以在「插件 → 添加插件」里填仓库地址 https://github.com/luoshuizhiwei/dsh-wetype-voice，或下载 [Releases](https://github.com/luoshuizhiwei/dsh-wetype-voice/releases) 里的 dsh-wetype-voice-<版本>.tgz 后在「添加插件」里填它的完整路径。

安装或升级后，请**完整退出并重新打开 DSH**，让界面和宿主加载同一版本。

兼容的 DSH 版本：`0.3.0-rc.4` 与 `0.4.0-rc.1` 实测可用；`engines.dsh` 声明为 `^0.3.0-rc.4 || >=0.4.0-rc.1 <0.5.0-0`。DSH 升级后如果「插件」页提示不兼容，先看看 npm 上有没有新版本（本插件 0.2.5 起支持 0.4.0-rc.1）。

安装后，本插件的 bundle patch 会停用官方语音输入的 5 个条目（麦克风按钮、语音服务、SenseVoice、DeepSeek 语音 Provider、HTTP 语音 API）。**在「插件」里禁用本插件即可恢复官方语音输入**；你的 `speech-to-text.defaultProvider` 配置原样保留。

## 配置项

配置存在 `$DSH_HOME/wetype-voice.json`（默认 `~/.dsh/wetype-voice.json`），只保存你改过的覆盖项，不改 profile 的 `cordis.patch.yml`。同一文件里插件会自动写入 `verified: { version, hotkey, at }`——上一次确认可用的微信输入法版本与绑定，用于升级提示。

| 字段 | 默认 | 说明 |
|---|---|---|
| `hotkey` | `lctrl+f1` | 必须与微信输入法「启动语音输入」的快捷键一致；支持 `ctrl/alt/shift/win`、`lctrl/rctrl/lalt/ralt/lshift/rshift/lwin/rwin` 修饰键，主键可为字母/数字/F1–F12/空格等；Win 也可以作为最后一个主键（如 `ctrl+win`） |
| `injectMode` | `scan` | `scan` 扫描码（默认，最接近物理按键）/ `vk` 虚拟键码。没有 `both`：微信输入法语音是开关式，同一组合发两次会开了又关 |
| `guard` | `auto` | `auto` 只在本应用（`DeepSeek Harness.exe`）前台时发键；`list` 只允许 `allowProcesses` 里的进程；`any` 不检查 |
| `allowProcesses` | `[]` | `guard = list` 时允许的进程名 |
| `leadMs` | `60` | 发键前的等待（毫秒，0–2000） |
| `autoSend` | `false` | 说完自动发送开关（默认关） |
| `autoSendDelayMs` | `600` | 自动发送前的延迟（毫秒，0–3000） |

![右键麦克风直达插件详情页](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/right-click-plugin-page.png)

## 出问题了怎么办

- **点击后按钮变红 / 弹出错误气泡**：说明快捷键已发出，但约 1.2 秒内没有看到微信输入法的「语音输入」窗口。多半是快捷键不一致或微信输入法语音输入未开启。按上面的路径核对；在配置页点「自动探测快捷键」。
- **提示 SKIP / 前台不是 DSH**：把 DSH 切到前台再点；或把 `guard` 改成 `list` 并填入相应进程名（例如用浏览器访问 DSH Web 时填浏览器进程名）。
- **提示 unknown key**：检查 `hotkey` 拼写；支持键名见 `lib/injector.ps1` 的 `ScanCodes` / `Modifiers`。
- **说完了字没进去**：确认 DSH 输入框有焦点；本插件只负责唤出微信输入法的语音窗，文字上屏由微信输入法完成。
- **自动发送没触发**：确认配置页已勾选「说完自动发送」并保存；确认你是点的 **DSH 状态行上的「完成」按钮**（点微信输入法自己的「完成」、静音收尾或再点麦克风都不会发送）；且本次听写确实让草稿多了文字；若在延迟期间再点了一次麦克风，本次发送会被取消。
- **Ctrl+Shift+D 没反应**：确认 DSH 窗口在前台；到 DSH「设置 → 快捷键」看「微信输入法语音输入（开始/结束）」是否被改键或与其他快捷键冲突。系统级热键（DSH 不在前台时）本插件不做。

## 已知限制

- **仅 Windows**：注入依赖 Windows `SendInput` 和 PowerShell；macOS / Linux 无法使用。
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
- `client.js`：在 `conversation.input.activity` 槽位放麦克风按钮（与官方语音按钮同位置）；在 `plugins.row.config` 槽位提供配置页。只 `require("react")` 和 `slots`；可选读取 `shortcuts`（快捷键）与 `pluginNavigation`（右键进插件页），缺服务时自动跳过。

开发与测试：`node tests/host-smoke.mjs`、`node tests/client-load.mjs`、`node tests/button-autosend.mjs`（Node ≥ 20；Windows 上会额外实测本机 PowerShell 注入器与微信输入法）。验证记录见 [docs/verification.md](docs/verification.md)，优化记录见 [docs/optimization.md](docs/optimization.md)，调研与设计见 [docs/research.md](docs/research.md)、[docs/design.md](docs/design.md)。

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

## 发版（给维护者）

两条路都会自动把同一版本发到 npm（npm 侧审核放行需再等 3～5 分钟）：

1. **在 GitHub 网页发布 Release**（自动发 npm）：先把 `package.json` 的 `version` 改成目标版本并合入 master，然后到仓库 Releases 页面点「Draft a new release」→ 新建标签 `v<版本>`（去掉 `v` 必须与 `package.json` 的 `version` 完全一致）→ 点「Publish release」。CI 检测到 Release 发布后会自动跑测试并用 OIDC 发到 npm；这个版本已经在 npm 上时不会重复发（跳过发布步骤）。
2. **本地推标签**（自动发 npm + 自动建 Release）：改好版本号后执行 `git tag v<版本> && git push origin v<版本>`。CI 先测后发 npm，再建 GitHub Release（正文取自标签注解）。
- 包名与客户端模块 id 改为 `@luoshuizhiwei/dsh-wetype-voice`；插件配置页使用独立的包作用域 key，避免与上游冲突。

上游版权与许可见 `LICENSE` 与 `NOTICE.md`。不是腾讯 / 微信或 DeepSeek 官方项目。

## 许可

MIT
