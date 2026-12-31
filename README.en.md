# WeType voice input for DSH · dsh-wetype-voice

**Turns the microphone button beside the DSH composer into WeChat Input Method (WeType) dictation.** Click the mic, the plugin presses WeType's own voice shortcut, WeType opens its "语音输入" window, and the recognized text lands straight in the DSH draft — recognition, punctuation and insertion are all done by WeType. DSH never touches the audio.

English | [简体中文](README.md)

> Found a problem or have an idea? Tell us on [GitHub Issues](https://github.com/luoshuizhiwei/dsh-wetype-voice/issues).

![Microphone in the composer and the expanded dictation row](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/listening-with-draft.png)

> Windows only. Requires WeChat Input Method (WeType) installed with its voice input enabled; WeType's PC recognition goes through Tencent's cloud, so an internet connection is required. Not an official Tencent/WeChat or DeepSeek project.

## Why this exists

DSH's built-in voice input uses a local SenseVoice model that has to be downloaded separately. If you already type with WeChat Input Method, its speech recognition is on the machine and its Chinese punctuation is familiar. This plugin does not build another recognizer — it wires DSH's microphone button to WeType's own voice input, so:

- recognition, punctuation and your personal dictionary follow WeType's settings;
- no extra model or VRAM, and no calls to DeepSeek's speech API;
- text stays in the draft where you can edit or delete it — **nothing is sent for you by default**.

## Usage

![Microphone button at the bottom-right of the composer](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/composer-mic-idle.png)

1. After enabling the plugin under "Plugins", a microphone button (28×28 outline icon, title "语音输入（微信输入法）") appears where the official voice button used to be.
2. Click it: if the shortcut matches, WeType opens its "语音输入" window and the DSH composer toolbar **expands into one row** — a round stop button on the left, a pulsing green dot with "微信输入法正在听，说完点一下结束" in the middle, and a "完成" button on the right. Spoken text is written into the draft by WeType itself; click either button to finish (WeType also finishes on its own after about 1–3 seconds of silence).
3. If nothing happens: open Plugins → Installed → 微信输入法语音 → click the row title "微信输入法语音" to reach the config page and check "语音快捷键". On WeType 3.0.4.27 here the binding is **Left Ctrl + F1** (`lctrl+f1`), which is also the plugin default; newer WeType builds may default to `ctrl+win`, so both are in the auto-detect list. Use "录入" to press your actual shortcut, or "自动探测" to let the plugin try candidates, or type it and click "保存". Changes apply on the next click, no restart needed.
4. Still no voice window: check WeType → 设置 → 语音输入 that voice input is enabled, and 设置 → 快捷键 → 语音输入 for the binding.
5. Don't click "完成" repeatedly while dictating: once the finish request is sent the button turns grey and spins; wait for the mic icon to come back.
6. **Your caret position is kept**: put the caret at the start, the middle, or on a new line of the draft, then click the mic — dictated text is inserted there, it does not jump to the end or fall back to the previous line.
7. **The caret is guarded while dictating**: if you click elsewhere on the page, move the caret out of the editor, or switch windows mid-dictation, the plugin pulls focus and the caret back to where you started, so WeType keeps streaming text straight into the draft — it no longer buffers the whole dictation in its own window and dumps it back on finish (which caused overlapping text). Moving the caret *inside* the editor during dictation is respected. The plugin never steals focus while another application is in front; focus is restored as soon as you return to DSH.

### When the model asks you to choose (the "Other" free-text answer)

When a question card replaces the composer bar, the normal microphone is hidden. The plugin portals a small microphone into the right side of the card's answer textarea: click it to dictate into that field with WeType; finish by clicking DSH's 完成 or the small mic (it **never auto-sends the answer** — the card's own Submit / Next button decides). Ctrl+Shift+D works here too.

### Other shortcuts

- **Right-click the microphone**: opens this plugin's page in the plugin manager directly.
- **Ctrl+Shift+D** (while a DSH window is in front): start / stop dictation, same as clicking the mic. Registered through DSH's official shortcuts service, so it shows up in DSH Settings → Shortcuts and can be rebound; if the service is missing or the default conflicts, a page-level key listener takes over, and failing that the mic button alone still works.
- **Auto-send after dictation** (off by default): enable it on the config page and save. When on, **only clicking DSH's own 完成 button** on the dictation row, and only if the draft gained text, waits a moment (600 ms by default, 0–3000 adjustable) and submits; **WeType's own 完成, its silence auto-finish, and clicking the microphone again never send** — the text stays in the draft. An unchanged draft is never sent; clicking the microphone during the delay cancels that send.
- **Live character count & timer while listening** (0.2.8): the status row shows "N characters · M:SS" next to a soft green breathing waveform. The timer is outside the screen-reader live region so it is not announced every half second.
- **One-click Undo after dictation** (0.2.8): when dictation leaves new text in the draft (and no other notice is showing), an "N characters inserted · Undo" bar appears above the mic for 12 seconds. Undo restores the exact draft from before that dictation; if you edited the draft after dictation, Undo refuses instead of overwriting your changes.
- **Recent dictation history (local only)** (0.2.8): stores the last 20 dictated texts on this PC in `~/.dsh/wetype-voice-history.json` (never uploaded). The config page shows the last 10 with copy and clear-all buttons; you can turn history off in settings.
- **Start / end cue sound** (0.2.8, off by default): plays a very quiet sine tone when dictation starts and ends, using the browser's WebAudio only — no microphone access needed.
- **Clearer interruption feedback** (0.2.8): if the browser goes offline mid-dictation you get an immediate notice explaining WeType's "网络异常，语音中断" (network error, speech interrupted). An empty dictation that ran for a while also mentions network drops as a possible cause.
- **WeType upgrade notice**: the plugin remembers the last WeType version and binding that worked. After WeType auto-updates, a yellow banner on the config page asks you to check the shortcut or run "自动探测"; saving or a successful detect clears it.
- **English / Chinese UI following DSH** (0.2.8): UI text follows DSH's language setting (`<html lang>`) automatically — Chinese UI when DSH is in Chinese, English UI when DSH is in English.

## Installation

**Via npm (recommended)**:

```sh
dsh plugin add @luoshuizhiwei/dsh-wetype-voice
# Pin a specific version:
dsh plugin add @luoshuizhiwei/dsh-wetype-voice@0.2.8
```

Package page: https://www.npmjs.com/package/@luoshuizhiwei/dsh-wetype-voice (you can also enter `@luoshuizhiwei/dsh-wetype-voice` in Plugins → Add plugin).

**Via GitHub** (the DSH plugin manager also accepts git repositories and tarballs):

```sh
dsh plugin add github:luoshuizhiwei/dsh-wetype-voice
```

You can also paste https://github.com/luoshuizhiwei/dsh-wetype-voice into Plugins → Add plugin, or download dsh-wetype-voice-<version>.tgz from [Releases](https://github.com/luoshuizhiwei/dsh-wetype-voice/releases) and enter its full path there.

After installing or updating, **fully quit and reopen DSH** so the UI and the host load the same version.

Supported DSH versions: tested on `0.3.0-rc.4`, `0.4.0-rc.1` and `0.4.0-rc.2`; `engines.dsh` is `^0.3.0-rc.4 || >=0.4.0-rc.1 <0.5.0-0`. If the Plugins page reports an incompatibility after a DSH upgrade, check npm for a newer release (0.2.5 added 0.4.0-rc.1 support; 0.2.7 is tested on 0.4.0-rc.2).

Once enabled, this plugin's bundle patch disables the five official voice-input rows (mic button, speech service, SenseVoice, DeepSeek speech provider, HTTP speech API). **Disabling this plugin under "Plugins" restores the official voice input**; your `speech-to-text.defaultProvider` setting is left untouched.

## Configuration

Settings live in `$DSH_HOME/wetype-voice.json` (default `~/.dsh/wetype-voice.json`), storing only your overrides — the profile's `cordis.patch.yml` is not rewritten. The plugin also writes `verified: { version, hotkey, at }` there — the last WeType version and binding confirmed working, used for the upgrade notice.

| Field | Default | Meaning |
|---|---|---|
| `hotkey` | `lctrl+f1` | Must match WeType's "start voice input" shortcut. Modifiers: `ctrl/alt/shift/win`, `lctrl/rctrl/lalt/ralt/lshift/rshift/lwin/rwin`; main key: letters/digits/F1–F12/space etc.; `win` may also be the final main key (e.g. `ctrl+win`) |
| `injectMode` | `scan` | `scan` scan codes (default, closest to a physical key) / `vk` virtual-key codes. No `both`: WeType's voice shortcut is a toggle, sending the chord twice turns it off again |
| `guard` | `auto` | `auto` only sends keys while this app (`DeepSeek Harness.exe`) is in front; `list` only processes in `allowProcesses`; `any` no check |
| `allowProcesses` | `[]` | Allowed process names for `guard = list` |
| `trustedHosts` | `[]` | Loader-config only; by default only `localhost` / `127.0.0.1` / `[::1]` are accepted. If DSH Web is reached via a LAN hostname, add that `host:port` here (explicit opt-in; Origin/Referer must still be same-origin) |
| `leadMs` | `60` | Delay before sending the chord (ms, 0–2000) |
| `autoSend` | `false` | Send after dictation (off by default) |
| `autoSendDelayMs` | `600` | Delay before auto-send (ms, 0–3000) |
| `awayDup` | `fix` | What to do when you switched to another app window mid-dictation and WeType put the opening phrase on screen twice: `fix` removes the duplicate copy and shows a notice / `warn` only shows a notice and leaves the draft untouched / `off` does nothing. Never triggers without a real window switch |
| `sound` | `false` | Play a soft cue sound when dictation starts and ends (off by default) |
| `history` | `true` | Keep the last 20 dictated texts in local `~/.dsh/wetype-voice-history.json` (copy/clear on the config page; never uploaded) |

![Right-clicking the microphone opens the plugin page](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/right-click-plugin-page.png)

## Troubleshooting

- **Button turns red / error bubble appears**: the chord was sent but WeType's "语音输入" window did not show up within ~1.2 s. Usually the shortcut differs or WeType voice input is off. Check the paths above; click "自动探测快捷键" on the config page.
- **SKIP / foreground is not DSH**: bring DSH to the front and click again; or set `guard` to `list` and add the process name (e.g. your browser when using DSH Web).
- **unknown key**: check the `hotkey` spelling; supported names are in `lib/injector.ps1` (`ScanCodes` / `Modifiers`).
- **"配置有警告" on the config page**: `wetype-voice.json` is corrupt or a field has the wrong type/range; defaults are in use and the original file is preserved (a corrupt file is first backed up as `.corrupt-*` on the next save). Fix the field named in the warning.
- **Words don't appear**: make sure the DSH composer has focus; the plugin only opens WeType's voice window — WeType inserts the text.
- **The opening words are repeated after switching to another app window and back**: WeType commits the unfinished phrase when the window loses focus and re-sends the whole sentence when you come back. With the default (`awayDup: fix`) the plugin removes the extra copy when dictation ends and shows a notice above the microphone; on the config page ("切到别的软件窗口再回来后出现重复文字时") you can switch to warn-only or off.
- **"网络异常，语音中断" during dictation**: this message comes from WeType itself when its cloud recognizer loses network connectivity — not from this plugin. Check your network / proxy and start dictation again; since 0.2.8 the plugin also warns you right away when the browser goes offline.

![Light theme colour check](https://raw.githubusercontent.com/luoshuizhiwei/dsh-wetype-voice/master/docs/images/light-theme-check.png)
- **Auto-send did not fire**: make sure "说完自动发送" is ticked and saved, that you clicked **DSH's own 完成 button** on the dictation row (WeType's 完成, silence auto-finish and clicking the mic again never send), that the draft actually gained text, and that you did not click the mic during the delay (which cancels the send).
- **Ctrl+Shift+D does nothing**: make sure a DSH window is in front; check DSH Settings → Shortcuts that "微信输入法语音输入（开始/结束）" was not rebound or conflicting. A system-wide hotkey (DSH in the background) is not implemented.

## Known limitations

- **Windows only**: injection relies on Windows `SendInput` and PowerShell; macOS / Linux are not supported (`package.json` declares `os: ["win32"]`, so npm refuses to install it on other platforms).
- **Depends on WeType's own voice input**: if WeType is missing, voice input is off, or the shortcut differs, the plugin can only report an error — it cannot transcribe for you.
- **Not a system-wide hotkey**: Ctrl+Shift+D only works inside a DSH window (and `guard=auto` requires DSH in front).
- **Auto-send is off by default**: when enabled it really does press send for you; check the delay and your use case first.
- **WeType upgrades may change the window class/title or the shortcut**: state detection looks for a `wetype.*` window whose title contains "语音"; if that breaks after an upgrade, the config page flags it and the plugin needs an update.

## Feedback

- **Bug reports / ideas**: open an issue at [GitHub Issues](https://github.com/luoshuizhiwei/dsh-wetype-voice/issues) — Chinese or English is fine.
- **Helpful details**: DSH version, WeType version (shown at the top of the config page), what you clicked and what you saw (screenshots welcome).

## Implementation

- `cordis.patch.yml`: disables the five official voice rows and inserts `wetype-voice`.
- `lib/index.js`: host half, `POST /wetype/api` (loopback / same-origin guarded; `status / probe / state / trigger / detect / save / ping ...`), manages the override file and drives the injector.
- `lib/injector.ps1` + `lib/injector.js`: warm PowerShell helper using `SendInput` + `KEYEVENTF_SCANCODE`; supports `win` as main key (`KEYEVENTF_EXTENDEDKEY`); foreground guard; detects listening by a visible `wetype.*` window whose title contains "语音".
- `client.js`: single browser bundle built from `src/client/*.js` (`npm run build`; `npm test` checks that it is in sync and that every Chinese UI string has an English translation). Microphone button in the `conversation.input.activity` slot (same spot as the official voice button); config page in the `plugins.row.config` slot; a small microphone for ask-user question cards in the `shell.overlay` slot. Requires `react` and `react-dom` (`createPortal` portals the card mic into the answer textarea); optionally reads `shortcuts` (hotkey) and `pluginNavigation` (right-click → plugin page), skipping them when absent.
- `src/client/`: client sources split by concern — `00-core.js` (constants / host API / cue sound), `05-i18n.js` (locale detection & English table), `10-dom-caret.js` (composer & caret guard), `20-ui-style-dedup.js` (icons / styles / away-duplicate repair), `30-voice-button.js` (main mic & capture row), `40-question-mic.js` (question-card mic), `50-config-form.js` (config page), `60-apply.js` (registration & hotkeys), `70-exports-tail.js` (exports tail). Edit `src/client/` and run `npm run build`.

Development / tests: `npm test` first checks that `client.js` matches `src/client/` and all English translations exist, then runs 9 offline suites in order — `tests/host-smoke.mjs`, `tests/client-load.mjs`, `tests/button-autosend.mjs`, `tests/question-mic.mjs`, `tests/caret-preserve.mjs`, `tests/caret-guard.mjs`, `tests/away-duplicate.mjs`, `tests/injector-protocol.mjs` (exercises the PowerShell injector's `PARSE` protocol on Windows and skips itself elsewhere) and `tests/i18n.mjs`; Node ≥ 20; on Windows they additionally exercise the local PowerShell injector and WeType. See [docs/verification.md](docs/verification.md), [docs/optimization.md](docs/optimization.md), [docs/research.md](docs/research.md), [docs/design.md](docs/design.md) (Chinese).

## Relation to upstream

Based on ideas and code from [shimiei/dsh-wetype-voice](https://github.com/shimiei/dsh-wetype-voice) 0.2.0 (MIT). Main changes:

- `injector.ps1`: `win` can be a main key (previously `ctrl+win` returned `unknown key 'win'`); added read-only `PARSE` test command; removed `both` mode (same chord twice toggles off).
- Default hotkey `lctrl+f1` (measured on WeType 3.0.4.27); `detect` tries `lctrl+f1` then `ctrl+win`.
- Also disables `speech-to-text-deepseek` (missed upstream).
- Host route is explicitly `auth: 'anonymous'` with its own loopback / same-origin guard, for DSH 0.3.0 default route auth.
- Fixed state detection: `STATE|语音` sent as UTF-8 was decoded with the OEM code page by Windows PowerShell and always returned hidden; now only `STATE` is sent (built-in default) and `[Console]::InputEncoding = UTF8`.
- After triggering, polls for WeType's voice window and reports an error instead of pretending to listen.
- UI rewritten in the official voice-input style (28×28 outline mic, expanded capture row hiding the normal controls, `--dsw-alias-*` theme tokens).
- 0.2.0 additions: right-click → plugin page, Ctrl+Shift+D shortcut, auto-send (off by default), WeType upgrade notice, error toast.
- 0.2.1: auto-send only fires on DSH's own 完成 button (WeType's 完成 / silence finish / mic toggle never send); a microphone is added to the answer textarea of ask-user question cards (the "Other" free-text answer); the mic no longer keeps a hover tint after finishing.
- 0.2.2: clicking the mic no longer moves the caret to the end — the caret position you set (start, middle, new line) is preserved and dictated text is inserted there; fixed text landing at the end of the previous line after a line break.
- 0.2.3: the composer's focus and caret are guarded for the whole dictation — clicking elsewhere, moving the caret out, or switching windows mid-dictation pulls focus and the caret back to where dictation started, so WeType keeps streaming into the draft instead of buffering the whole utterance and dumping it back on finish (overlapping text); the plugin never steals focus while another app is in front and restores the caret as soon as DSH is back.
- 0.2.4: published to npm (`dsh plugin add @luoshuizhiwei/dsh-wetype-voice`) with GitHub Actions OIDC trusted publishing; same code as 0.2.3.
- 0.2.5: DSH 0.4.0-rc.1 support — `engines.dsh` widened to `^0.3.0-rc.4 || >=0.4.0-rc.1 <0.5.0-0`; the slots, services and route APIs it uses were re-checked on 0.4.0-rc.1 and tested; same code as 0.2.4.
- 0.2.6: fixed the 完成 (finish) pill in the dictation row being white text on a near-white pill in dark themes (now uses the host's paired primary fill / foreground tokens; the config page's 保存 primary button too); the question-card error toast now uses the same adaptive background.
- 0.2.7: new away-duplicate repair (`awayDup`, default `fix`) — if you switch to another app window mid-dictation and WeType repeats the opening words when you come back, the extra copy is removed (or set to warn-only / off), now covering multi-sentence dictation, text inserted mid-draft and English sentence boundaries; more robust auto-send — a clickable "取消发送" (cancel send) button appears while waiting after dictation, sending waits for the draft to settle, and a window-switch duplicate is never auto-sent; keyboard improvements — focus moves to the actionable button when the dictation row expands or collapses, the status text is its own live region, and after ~3 s without any text the plugin suggests checking WeType's microphone; the hint clears immediately once text appears (also when the dictation ends); with split panes the plugin targets the composer of the focused session for draft and caret, and the question-card mic asks the host to stop dictation before returning to idle when its target disappears or is replaced; host hardening — single-flight triggering (concurrent calls get BUSY, shown as a calm notice in the client), injector child timeout and generation isolation, `allowProcesses` validation, real parser validation before saving a hotkey, atomic config writes with a backup of a corrupt file, config warnings on the config page, error messages that no longer leak local paths, and opt-in `trustedHosts` for LAN hosts; `package.json` declares `os: ["win32"]` and a new Windows injector protocol test `tests/injector-protocol.mjs` is added; CI now uploads the tarball for manually published Releases too, and prerelease versions publish to npm's `next` tag and are marked prerelease on GitHub.
- 0.2.8: away-duplicate fix for sentence-final punctuation — when WeType closes the committed phrase with punctuation on blur (e.g. "有没有注意到？") and re-sends the sentence on focus, the duplicate is still recognised and repaired; live character count and timer in the listening row (timer outside the screen-reader live region) with a green breathing waveform; 12-second "N characters inserted · Undo" bar (refuses if the draft changed afterwards); local-only recent dictation history (`wetype-voice-history.json`, last 20 entries, copy/clear/disable in settings, never uploaded); optional start/end cue sound (`sound`, off by default); immediate offline notice during dictation plus network-drop hint on empty dictations; unified closable toast bubbles with icons and fade-in; reorganised config page (summary chips, sections, collapsible advanced settings, history list); UI language follows DSH `<html lang>` (Chinese / English) with build-time translation completeness checks and a new `tests/i18n.mjs`; light-theme colour check screenshot; client sources split into `src/client/` built into `client.js` via `scripts/build-client.mjs`.
- Package name and client module id changed to `@luoshuizhiwei/dsh-wetype-voice`; the config page uses a package-scoped key.

## Releasing (for maintainers)

Both paths publish the version to npm automatically (npm's registry review takes another 3–5 minutes) and attach `dsh-wetype-voice-<version>.tgz` to the corresponding GitHub Release:

1. **Publish a Release on GitHub (also publishes to npm and uploads the tarball)**: bump `version` in `package.json` and merge to `master` first, then open Releases → Draft a new release → create tag `v<version>` (must equal `version` after stripping `v`) → Publish release. CI runs the tests and publishes to npm via OIDC; if that exact version is already on npm, publishing is skipped, but the tarball is still uploaded to that Release.
2. **Push a git tag (publishes to npm, creates the GitHub Release and uploads the tarball)**: after bumping `version`, run `git tag v<version> && git push origin v<version>`. CI tests, publishes to npm, then creates the GitHub Release with the tarball attached.
3. **Prerelease versions** (a `version` containing `-`, e.g. `0.3.0-rc.1`): `npm publish` automatically uses `--tag next` (leaving `latest` alone), and CI marks the corresponding GitHub Release as prerelease (created with `--prerelease` when built from a tag; for a manually published Release the publish job sets the flag).

Upstream copyright and license are retained in `LICENSE` and `NOTICE.md`. Not an official Tencent/WeChat or DeepSeek project.

## License

MIT
