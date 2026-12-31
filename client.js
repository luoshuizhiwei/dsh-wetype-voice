/**
 * @luoshuizhiwei/dsh-wetype-voice — browser half.
 *
 * Derived from shimiei/dsh-wetype-voice 0.2.0 (MIT); see NOTICE.md.
 *
 * The plugin puts a microphone into the composer's `conversation.input.activity`
 * slot (the same place the official voice input uses). Clicking it presses the
 * user's WeType voice shortcut; WeType's own window records and types into the
 * focused composer. The browser half only drives the state machine and UI.
 *
 * UI follows the official voice-input component:
 *  - idle: a 28px square microphone button (18px official-style outline icon);
 *  - listening: the slot expands into a capture row — a round stop button on the
 *    left, a status line in the middle, and a round finish button on the right —
 *    and the composer's own controls are hidden while it is expanded;
 *  - WeType's window disappearing on its own (silence timeout) returns to idle.
 */
window.__ModuleLoader__.load({
	id: "@luoshuizhiwei/dsh-wetype-voice",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		let react = require("react");
		let reactDom = require("react-dom");
		const h = react.createElement;
		const Fragment = react.Fragment;
		const { useCallback, useEffect, useRef, useState } = react;
		const createPortal = reactDom && typeof reactDom.createPortal === "function" ? reactDom.createPortal : undefined;

		const name = "@luoshuizhiwei/dsh-wetype-voice";
		const inject = ["slots"];
		const SLOT = "conversation.input.activity";
		const OVERLAY_SLOT = "shell.overlay";
		const ENDPOINT = "/wetype/api";

		/**
		 * Host settings the button needs without polling: refreshed on load and
		 * whenever the config page saves. Kept outside React so the button can
		 * read it inside timers without stale closures.
		 */
		const hostMeta = { autoSend: false, autoSendDelayMs: 600, awayDup: "fix", sound: false, history: true, versionChanged: false, verified: null, weType: null, configWarnings: [], shortcut: "pending", shortcutError: "" };
		let openPluginConfig = () => {};
		/** Shared WebAudio context for the optional start/end cue (created lazily). */
		let cueContext = null;
		let lastShortcutAt = 0;
		/** Last known pointer position; used to ignore synthetic mousemoves under a resting pointer. */
		const lastPointer = { x: null, y: null };
		/** Controller for the microphone mirrored into ask-user question answer fields. */
		let questionController = null;
		/** Controllers for the composer microphones (one per mounted composer pane). */
		const mainControllers = [];
		/** How long the draft must stay unchanged before an automatic send goes out. */
		const AUTO_SEND_STABLE_MS = 150;
		/** Upper bound for waiting on the draft to settle after the configured delay. */
		const AUTO_SEND_STABLE_MAX_MS = 1200;
		const AUTO_SEND_STABLE_POLL_MS = 50;
		/** A dictation that produced no text at all after this long gets one hint. */
		const EMPTY_DICTATION_NOTICE_MS = 3000;
		const EMPTY_DICTATION_NOTICE_TEXT = "暂时还没有识别到文字：如果一直没有文字，请检查微信输入法的麦克风设备和音量";
		const EMPTY_DICTATION_END_TEXT = "这次听写结束了，但没有识别到文字：如果是说到一半突然中断，可能是网络波动导致语音中断（请检查网络），或检查麦克风音量。";
		const OFFLINE_NOTICE_TEXT = "检测到网络已断开：微信输入法语音识别需要联网，断网会让它提示「网络异常，语音中断」。恢复网络后请重新开始听写。";

		/**
		 * One entry point for the keyboard shortcut. A short debounce prevents a
		 * double toggle when both the native shortcut service and the DOM fallback
		 * see the same physical key press.
		 */
		function shortcutToggle() {
			const now = Date.now();
			if (now - lastShortcutAt < 600) return;
			lastShortcutAt = now;
			// Let the user's Ctrl/Shift key-ups arrive before WeType is asked for its
			// chord: WeType reads physical modifier state, so injecting while Ctrl+Shift
			// are still held turns the chord into Ctrl+Shift+<its key> and it is ignored.
			setTimeout(() => {
				// While a question card is open the composer bar (and its mic) is hidden;
				// the question microphone owns the shortcut then.
				if (questionController && questionController.isActive()) {
					void questionController.toggle();
					return;
				}
				// Prefer the composer button whose pane has focus so the shortcut shares
				// its caret guard and state machine (starting dictation also keeps the
				// caret in place).
				const controller = pickMainController();
				if (controller && typeof controller.toggle === "function") {
					void controller.toggle();
					return;
				}
				void callHost({ op: "trigger" }, 8000);
			}, 350);
		}

		/**
		 * Pick the composer mic controller that belongs to the focused pane. With a
		 * single pane this is always that controller (legacy hosts have no session
		 * markers); with several panes the focused `[data-composer-session]` wins.
		 */
		function pickMainController() {
			if (mainControllers.length === 0) return null;
			if (mainControllers.length === 1) return mainControllers[0];
			const active = document.activeElement;
			const session = composerSessionOf(active);
			if (session !== null) {
				for (const controller of mainControllers) {
					if (controller.sessionId !== undefined && controller.sessionId !== null && String(controller.sessionId) === session) return controller;
				}
			}
			for (const controller of mainControllers) {
				const editor = composerEditor(controller.sessionId);
				if (editor && editableContains(editor, active)) return controller;
			}
			return mainControllers[0];
		}

		async function refreshHostMeta() {
			const status = await callHost({ op: "status" }, 5000);
			if (status && status.ok === true) {
				hostMeta.autoSend = status.autoSend === true;
				hostMeta.autoSendDelayMs = typeof status.autoSendDelayMs === "number" ? status.autoSendDelayMs : 600;
				hostMeta.awayDup = status.awayDup === "warn" || status.awayDup === "off" ? status.awayDup : "fix";
				hostMeta.sound = status.sound === true;
				hostMeta.history = status.history !== false;
				hostMeta.versionChanged = status.versionChanged === true;
				hostMeta.verified = status.verified || null;
				hostMeta.weType = status.weType || null;
				hostMeta.configWarnings = Array.isArray(status.configWarnings)
					? status.configWarnings.filter((item) => typeof item === "string" && item !== "")
					: [];
			}
			return status;
		}

		/**
		 * Optional soft tone when dictation starts or ends (the `sound` setting,
		 * off by default). Failures are ignored: audio is a nicety, never a blocker.
		 */
		function playCue(kind) {
			if (hostMeta.sound !== true) return;
			try {
				const Ctor = window.AudioContext || window.webkitAudioContext;
				if (!Ctor) return;
				if (!cueContext) cueContext = new Ctor();
				const ctx = cueContext;
				const now = ctx.currentTime;
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				osc.type = "sine";
				osc.frequency.setValueAtTime(kind === "start" ? 660 : 440, now);
				if (kind === "start") osc.frequency.linearRampToValueAtTime(880, now + 0.12);
				gain.gain.setValueAtTime(0.0001, now);
				gain.gain.exponentialRampToValueAtTime(0.05, now + 0.02);
				gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
				osc.connect(gain);
				gain.connect(ctx.destination);
				osc.start(now);
				osc.stop(now + 0.22);
			} catch { /* optional */ }
		}

		/** POST one operation to the host half; never throws. */
		async function callHost(payload, timeoutMs) {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs || 8000);
			try {
				const response = await fetch(ENDPOINT, {
					method: "POST",
					headers: { "content-type": "application/json" },
					credentials: "same-origin",
					cache: "no-store",
					body: JSON.stringify(payload),
					signal: controller.signal,
				});
				const text = await response.text();
				let data;
				try { data = text ? JSON.parse(text) : {}; } catch { data = { ok: false, error: text.slice(0, 200) }; }
				return data;
			} catch (error) {
				return { ok: false, error: error && error.name === "AbortError" ? "宿主响应超时" : String(error && error.message ? error.message : error) };
			} finally {
				clearTimeout(timer);
			}
		}

		// Locale detection + tiny string table for English UI.
		//
		// The UI language follows DSH's own language setting, which DSH writes to
		// <html lang="zh-CN"> or <html lang="en"> (see LocaleRuntime's
		// syncDocumentLanguage). When <html lang> is missing (for example in tests or
		// older shells) we fall back to navigator.language and finally to Chinese.

		let currentLang = "zh";

		function detectLang() {
			try {
				const lang = typeof document !== "undefined" && document.documentElement && typeof document.documentElement.lang === "string"
					? document.documentElement.lang
					: "";
				if (lang) return lang.toLowerCase().startsWith("zh") ? "zh" : "en";
				const nav = typeof navigator !== "undefined" && typeof navigator.language === "string" ? navigator.language : "";
				if (nav) return nav.toLowerCase().startsWith("zh") ? "zh" : "en";
			} catch { /* default to zh */ }
			return "zh";
		}

		/**
		 * Translate a Chinese UI string to the active UI language. Keys are the exact
		 * Chinese strings; `{0}`, `{1}` are replaced with extra arguments (for template
		 * literals). Unknown keys return the original text.
		 */
		function T(text, ...args) {
			if (typeof text !== "string") return text;
			currentLang = detectLang();
			let out = text;
			if (currentLang !== "zh" && Object.prototype.hasOwnProperty.call(EN_STRINGS, text)) {
				out = EN_STRINGS[text];
			}
			if (args.length > 0) {
				out = out.replace(/\{(\d+)\}/g, (match, index) => (Number(index) < args.length ? String(args[Number(index)]) : match));
			}
			return out;
		}

		/** Hook: keep this component re-rendering when DSH's <html lang> changes. */
		function useLocale() {
			const [lang, setLang] = useState(() => detectLang());
			useEffect(() => {
				const update = () => {
					const next = detectLang();
					currentLang = next;
					setLang(next);
				};
				currentLang = detectLang();
				let observer;
				try {
					if (typeof MutationObserver === "function" && typeof document !== "undefined" && document.documentElement) {
						observer = new MutationObserver(update);
						observer.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
					}
				} catch { /* best effort */ }
				try { window.addEventListener("languagechange", update); } catch { /* optional */ }
				return () => {
					if (observer) observer.disconnect();
					try { window.removeEventListener("languagechange", update); } catch { /* optional */ }
				};
			}, []);
			currentLang = lang;
			return lang;
		}

		const EN_STRINGS = {
			// Core messages
			"暂时还没有识别到文字：如果一直没有文字，请检查微信输入法的麦克风设备和音量": "No text recognized yet: if nothing appears, check WeType's microphone device and volume.",
			"这次听写结束了，但没有识别到文字：如果是说到一半突然中断，可能是网络波动导致语音中断（请检查网络），或检查麦克风音量。": "Dictation ended with no recognized text. If it cut off mid-sentence, a network drop may have interrupted speech recognition (check your connection), or check the microphone volume.",
			"检测到网络已断开：微信输入法语音识别需要联网，断网会让它提示「网络异常，语音中断」。恢复网络后请重新开始听写。": "Network connection lost: WeType speech recognition needs the internet, and disconnecting causes its \"网络异常，语音中断\" (network error, speech interrupted) message. Reconnect and start dictation again.",
			"宿主响应超时": "Host did not respond in time",
			"宿主无响应": "Host not responding",
			"未知原因": "Unknown reason",

			// WeTypeVoiceButton: notices & undo
			"草稿在听写后又被改过，没有撤销；请手动删掉多余的文字。": "The draft was edited after dictation, so it was not undone. Please delete the extra text manually.",
			"当前页面拿不到草稿接口，无法撤销本次听写。": "The draft API is unavailable on this page, so this dictation cannot be undone.",
			"已撤销本次听写（{0} 字）": "Undid this dictation ({0} characters)",
			"撤销失败：{0}": "Undo failed: {0}",
			"检测到切屏后「{0}」被微信输入法重复上屏，已自动去掉多出来的那一份。": "After switching windows, \"{0}\" was typed twice by WeType. The extra copy was removed automatically.",
			"检测到切屏后「{0}」被重复上屏，但自动修正失败：{1}。请手动删掉多出来的一份。": "After switching windows \"{0}\" was typed twice, but auto-fix failed: {1}. Please delete the extra copy manually.",
			"检测到切屏后「{0}」被重复上屏，但当前页面拿不到草稿接口，没能自动去掉。请手动删掉多出来的一份。": "After switching windows \"{0}\" was typed twice, and the draft API is unavailable on this page so it could not be removed. Please delete the extra copy manually.",
			"检测到切屏后开头「{0}」被微信输入法重复上屏（「只提示」模式）：草稿没有改动，请手动删掉多出来的一份。": "After switching windows the opening \"{0}\" was typed twice by WeType (warn-only mode). The draft was left unchanged; please delete the extra copy manually.",
			"已开启自动发送，但当前页面拿不到输入框的提交接口，文字已留在草稿里，请手动发送": "Auto-send is enabled, but the submit API is unavailable on this page. The text is still in the draft; please send it manually.",
			"正在自动发送…": "Sending automatically…",
			"检测到切屏后重复上屏，已自动去掉重复的一份；为稳妥本次没有自动发送，请确认后手动发送。": "Duplicate text after switching windows was removed automatically. For safety it was not auto-sent; please review and send manually.",
			"检测到切屏后「{0}」被重复上屏，但自动修正失败：{1}。本次没有自动发送，请手动删掉多出来的一份。": "After switching windows \"{0}\" was typed twice, but auto-fix failed: {1}. It was not auto-sent; please delete the extra copy manually.",
			"检测到切屏后「{0}」被重复上屏，但当前页面拿不到草稿接口，没能自动修正。本次没有自动发送，请手动删掉多出来的一份。": "After switching windows \"{0}\" was typed twice, and the draft API is unavailable on this page so it could not be fixed. It was not auto-sent; please delete the extra copy manually.",
			"检测到切屏后开头「{0}」被微信输入法重复上屏（「只提示」模式）：草稿没有改动，本次没有自动发送，请手动删掉多出来的一份。": "After switching windows the opening \"{0}\" was typed twice by WeType (warn-only mode). The draft is unchanged and was not auto-sent; please delete the extra copy manually.",
			"自动发送失败，文字已留在草稿里：": "Auto-send failed; the text is still in the draft: ",
			"读取微信输入法状态失败：": "Failed to read WeType status: ",
			"微信输入法正在听，说完点一下结束（点「完成」将自动发送）": "WeType is listening — click when done (Done will auto-send)",
			"微信输入法正在听，说完点一下结束": "WeType is listening — click when done",
			"已按快捷键，但没有看到微信输入法「语音输入」窗口：请到 微信输入法 → 设置 → 快捷键 → 语音输入 核对绑定，或到插件配置页点「自动探测」": "Shortcut was sent, but WeType's Voice Input window did not appear. Check WeType → Settings → Hotkeys → Voice Input, or click \"Auto-detect\" on the plugin settings page.",
			"正在处理中，请稍候": "Busy — please wait a moment",
			"前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点，或在配置页把前台守卫改为 list 并填入相应进程名": "DSH is not the foreground window, so no hotkey was sent. Switch DSH to the front and try again, or set the foreground guard to list on the settings page and list the process.",
			"微信输入法语音输入未触发：{0}": "WeType voice input did not start: {0}",
			"微信输入法正在听（点击结束）": "WeType is listening (click to stop)",
			"正在结束听写…": "Ending dictation…",
			"正在唤起微信输入法…": "Opening WeType…",
			"语音输入（微信输入法）": "Voice input (WeType)",
			"关闭提示": "Dismiss message",
			"关闭": "Close",
			"已插入 {0} 字": "{0} characters inserted",
			"撤销": "Undo",
			"结束微信输入法语音输入": "Stop WeType voice input",
			"正在结束…": "Stopping…",
			"结束听写（不自动发送）": "End dictation (do not auto-send)",
			"微信输入法正在听…": "WeType is listening…",
			"已识别 {0} 字 · {1}": "{0} characters · {1}",
			"取消自动发送": "Cancel auto-send",
			"取消本次自动发送（文字留在草稿）": "Cancel this auto-send (text stays in the draft)",
			"取消发送": "Cancel send",
			"完成听写": "Finish dictation",
			"完成听写并自动发送": "Finish dictation and send",
			"完成听写（文字留在草稿）": "Finish dictation (keep text in draft)",
			"完成": "Done",

			// QuestionVoiceMic
			"前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点": "DSH is not the foreground window, so no hotkey was sent. Switch DSH to the front and try again.",

			// Config form: notes & messages
			"这个键（{0}）不在可注入的键表里，换一个": "This key ({0}) is not in the injectable key table; choose another one.",
			"微信输入法只接受带修饰键的组合，按住 Ctrl / Alt / Shift / Win 再按主键": "WeType only accepts combinations with a modifier; hold Ctrl / Alt / Shift / Win plus a main key.",
			"已录入 {0} —— 点「保存」才生效": "Recorded {0} — click \"Save\" to apply",
			"已保存，下一次点麦克风就按新配置发键": "Saved. The new settings apply the next time you click the microphone.",
			"保存失败：{0}": "Save failed: {0}",
			"正在逐个试候选快捷键，别动键盘…": "Trying candidate shortcuts one by one — please do not touch the keyboard…",
			"探测到微信输入法的语音快捷键是 {0}，已保存": "Detected WeType voice shortcut: {0} (saved)",
			"没反应": "no response",
			"没试出来。": "No working shortcut found. ",
			"（前台不是 DSH 窗口，先把 DSH 切到前台）": "(DSH is not in the foreground; bring DSH to the front first)",
			" 试过：": " Tried: ",
			"已触发 {0}，微信输入法正在听（再点一次「试一次」可结束）": "Triggered {0}; WeType is listening (click \"Test\" again to stop)",
			"已发送 {0}，但没有看到微信输入法语音窗——请确认快捷键与微信输入法 → 设置 → 快捷键 → 语音输入 一致": "Sent {0}, but WeType's voice window did not appear — make sure the hotkey matches WeType → Settings → Hotkeys → Voice Input.",
			"发送失败：{0}": "Send failed: {0}",
			"微信输入法语音：热键 / 注入方式 / 守卫": "WeType voice: hotkey / injection mode / guard",
			"已复制到剪贴板": "Copied to clipboard",
			"当前环境不能访问剪贴板，请手动选中文字复制": "Clipboard access is unavailable here; please select and copy the text manually.",
			"复制失败：": "Copy failed: ",
			"清空失败：": "Clear failed: ",
			"微信输入法语音": "WeType Voice",
			"没试出来。{0}{1}{2}": "No working shortcut found. {0}{1}{2}",
			"复制失败：{0}": "Copy failed: {0}",
			"听写记录已清空": "Dictation history cleared",
			"清空失败：{0}": "Clear failed: {0}",
			"微信输入法 {0}": "WeType {0}",
			"未检测到微信输入法": "WeType not detected",
			"快捷键 {0}": "Hotkey {0}",
			"自动发送 开": "Auto-send on",
			"自动发送 关": "Auto-send off",
			"提示音 开": "Sound on",
			"提示音 关": "Sound off",
			"微信输入法已从 {0} 升级到 {1}。如果点麦克风没有反应，请核对「语音快捷键」或点下面的「自动探测快捷键」；保存或探测成功后会清除此提示。": "WeType was updated from {0} to {1}. If clicking the microphone does nothing, check \"Voice hotkey\" or click \"Auto-detect hotkey\" below; saving or a successful detection clears this notice.",
			"配置有警告：{0}": "Configuration warning: {0}",

			// Config form: sections & fields
			"基础": "Basics",
			"语音快捷键": "Voice hotkey",
			"按下组合键…（Esc 取消）": "Press key combination… (Esc to cancel)",
			"录入": "Record",
			"要和微信输入法「启动语音输入」完全一致（本机 3.0.4.27 实测为 lctrl+f1；新版默认 ctrl+win）。不确定就点下面的「自动探测」，或点「录入」按下实际快捷键。": "Must match WeType's \"Voice Input\" hotkey (lctrl+f1 tested on 3.0.4.27; newer versions default to ctrl+win). If unsure, use \"Auto-detect\" below or \"Record\" and press your actual hotkey.",
			"听写体验": "Dictation experience",
			"说完自动发送（默认关）": "Send automatically when done (off by default)",
			"开启后，只有点 DSH 听写状态行上的「完成」按钮、且草稿比开始前多了文字时才会自动提交发送；点微信输入法自己的「完成」、静音自动收尾或再点麦克风结束，都只把文字留在草稿里，不会发送。": "When enabled, a message is sent only when you click DSH's \"Done\" button and the draft gained text since starting. Clicking WeType's own Done, silence auto-finish, or the microphone only leaves the text in the draft.",
			"自动发送延迟（毫秒）": "Auto-send delay (ms)",
			"自动发送延迟": "Auto-send delay",
			"结束后等这么久再发送（0–3000，默认 600）；期间点麦克风可取消本次发送。只有点 DSH 的「完成」按钮才会触发自动发送。": "Wait this long after finishing before sending (0–3000, default 600). Click the microphone during the wait to cancel. Only DSH's \"Done\" button triggers auto-send.",
			"切到别的软件窗口再回来后出现重复文字时": "When repeated text appears after switching to another window",
			"切屏重复处理": "Window-switch duplicate handling",
			"自动去掉重复的一份（默认）": "Remove the extra copy automatically (default)",
			"只提示，不改草稿": "Notify only; do not change the draft",
			"不处理": "Do nothing",
			"听写中切到别的软件窗口再回来时，微信输入法有时会把切走前已经上屏的开头又写一遍。选「自动去掉」：只在文字刚好重复、且确实切过窗口时，删掉多出来的那一份并在麦克风上方提示；选「只提示」：草稿原样保留，只提醒你手动删。没切过窗口不会触发。": "When you switch to another app window mid-dictation and come back, WeType sometimes types the opening again. Auto-remove deletes the extra copy only when the text actually repeats after a window switch and shows a note above the mic. Warn-only leaves the draft untouched and tells you.",
			"开始 / 结束播放轻提示音（默认关）": "Play a soft sound when starting / ending (off by default)",
			"开始听写和结束时各响一声很轻的提示音，不用一直盯着屏幕；只在 DSH 里播放，不需要麦克风权限。": "Plays a quiet tone when dictation starts and ends so you do not have to watch the screen. Plays only in DSH and needs no microphone permission.",
			"保存最近听写记录（仅本机）": "Keep recent dictation history (local only)",
			"最近 20 条听写文字保存在这台电脑的 wetype-voice-history.json 里，不会上传；可以在下面复制或清空。": "The last 20 dictated texts are stored on this PC in wetype-voice-history.json and never uploaded. You can copy or clear them below.",
			"高级设置（注入方式、前台守卫、预热延时）": "Advanced settings (injection mode, foreground guard, lead delay)",
			"注入方式": "Injection mode",
			"scan（扫描码，默认，最接近物理按键）": "scan (scancode, default, closest to a physical key)",
			"vk（虚拟键码）": "vk (virtual key code)",
			"scan 能区分左右修饰键，微信输入法认这个；识别不到时再试 vk。": "scan distinguishes left/right modifiers, which WeType expects; try vk if scan is not recognized.",
			"前台守卫": "Foreground guard",
			"auto（只在本应用窗口前台时发键）": "auto (send only when this app window is in front)",
			"list（只允许下面列出的进程）": "list (only processes listed below)",
			"any（不检查）": "any (no check)",
			"防止把语音快捷键打进别的窗口。": "Prevents sending the voice hotkey into another window.",
			"允许的进程（guard = list 时生效）": "Allowed processes (used when guard = list)",
			"允许的进程": "Allowed processes",
			"用浏览器打开 DSH Web 时可以填浏览器进程名，逗号分隔。": "When using DSH Web in a browser, enter browser process names separated by commas.",
			"预热延时（毫秒）": "Lead delay (ms)",
			"预热延时": "Lead delay",
			"按键前等一小会儿，给焦点切换留时间，默认 60。": "Wait briefly before sending the key to allow focus changes; default 60.",
			"最近听写（仅本机）": "Recent dictation (local only)",
			"听写记录已关闭。": "Dictation history is turned off.",
			"还没有记录。": "No dictation history yet.",
			"复制": "Copy",
			"清空听写记录": "Clear dictation history",
			"快捷键 Ctrl+Shift+D：在 DSH 前台按一下开始听写，再按一下结束（可在 DSH 设置 → 快捷键 里改）。": "Shortcut Ctrl+Shift+D: press once while DSH is in front to start dictation, press again to stop (customizable in DSH Settings → Shortcuts).",
			"快捷键 Ctrl+Shift+D 未注册（可能与其他快捷键冲突）：{0}。麦克风按钮不受影响。": "Shortcut Ctrl+Shift+D was not registered (may conflict with another shortcut): {0}. The microphone button still works.",
			"当前版本没有可用的快捷键服务，只能点麦克风按钮。": "No shortcut service is available in this version; use the microphone button.",
			"快捷键 Ctrl+Shift+D 注册中…": "Registering shortcut Ctrl+Shift+D…",
			"保存中…": "Saving…",
			"保存": "Save",
			"探测中…": "Detecting…",
			"自动探测快捷键": "Auto-detect hotkey",
			"发送中…": "Starting…",
			"试一次": "Test",
			"已恢复默认值 —— 点「保存」才生效": "Defaults restored — click \"Save\" to apply",
			"恢复默认": "Reset to defaults",
			"读取配置中…": "Loading settings…",

			// Shortcut label (host's shortcut registry)
			"微信输入法语音输入（开始/结束）": "WeType Voice Input (start/stop)",
		};

		currentLang = detectLang();
		function queryOne(selector) {
			try { return document && typeof document.querySelector === "function" ? document.querySelector(selector) : null; } catch { return null; }
		}

		function queryAll(selector) {
			try { return document && typeof document.querySelectorAll === "function" ? Array.from(document.querySelectorAll(selector) || []) : []; } catch { return []; }
		}

		/** Read the session id carried by a `[data-composer-session]` node, or null. */
		function composerSessionIdOf(node) {
			try {
				if (!node) return null;
				if (typeof node.getAttribute === "function") {
					const value = node.getAttribute("data-composer-session");
					if (value !== null && value !== undefined) return String(value);
				}
				if (node.dataset && node.dataset.composerSession !== undefined && node.dataset.composerSession !== null) return String(node.dataset.composerSession);
				if (typeof node["data-composer-session"] === "string") return node["data-composer-session"];
			} catch { /* no DOM */ }
			return null;
		}

		/** Session id of the composer pane that contains `node` (walking ancestors). */
		function composerSessionOf(node) {
			try {
				let current = node || null;
				let depth = 0;
				while (current && depth < 64) {
					const id = composerSessionIdOf(current);
					if (id !== null) return id;
					current = current.parentElement || (current.parentNode && current.parentNode.nodeType === 1 ? current.parentNode : null);
					depth += 1;
				}
			} catch { /* no DOM */ }
			return null;
		}

		/** All `[data-composer-session]` pane roots currently rendered. */
		function composerSessions() {
			const out = [];
			for (const node of queryAll("[data-composer-session]")) {
				const id = composerSessionIdOf(node);
				if (id !== null) out.push({ node, id });
			}
			return out;
		}

		/** Editor inside one session pane: Lexical first, then the marked input, then a lone contenteditable. */
		function editorInside(root) {
			try {
				if (!root || typeof root.querySelector !== "function") return null;
				const lexical = root.querySelector('[data-lexical-editor="true"]');
				if (lexical) return lexical;
				const marked = root.querySelector("[data-composer-input]");
				if (marked) return marked;
				if (typeof root.querySelectorAll === "function") {
					const editables = root.querySelectorAll('[contenteditable="true"]');
					if (editables && editables.length === 1) return editables[0];
				}
			} catch { /* no DOM */ }
			return null;
		}

		/**
		 * Find the DSH composer editor. DSH 0.4 renders one `[data-composer-session]`
		 * wrapper per pane/session; with a `sessionId` (component prop) we stay inside
		 * that pane — Lexical first, then `[data-composer-input]`, then a lone
		 * contenteditable. Without a session id we follow the focused pane. Hosts
		 * without the wrappers keep the legacy lookup: Lexical, then a unique
		 * contenteditable, so the config form is never mistaken for the composer.
		 */
		function composerEditor(sessionId) {
			try {
				const sessions = composerSessions();
				if (sessions.length > 0) {
					let wanted = sessionId !== undefined && sessionId !== null && sessionId !== "" ? String(sessionId) : null;
					if (wanted === null) {
						const focused = composerSessionOf(document.activeElement);
						if (focused !== null) wanted = focused;
						else if (sessions.length === 1) wanted = sessions[0].id;
					}
					if (wanted === null) return null;
					for (const session of sessions) {
						if (session.id === wanted) return editorInside(session.node);
					}
					return null;
				}
				const lexical = queryOne('[data-lexical-editor="true"]');
				if (lexical) return lexical;
				const marked = queryAll("[data-composer-input]");
				if (marked.length === 1) return marked[0];
				const editables = queryAll('[contenteditable="true"]');
				return editables.length === 1 ? editables[0] : null;
			} catch { return null; }
		}

		/** Every composer editor on the page (all panes/sessions), for caret bookkeeping. */
		function allComposerEditors() {
			const out = [];
			const push = (node) => { if (node && out.indexOf(node) < 0) out.push(node); };
			for (const node of queryAll('[data-lexical-editor="true"]')) push(node);
			for (const node of queryAll("[data-composer-input]")) push(node);
			if (out.length === 0) {
				const single = composerEditor();
				if (single) push(single);
			}
			return out;
		}

		/**
		 * Make sure focus is in `editable` WITHOUT moving the user's caret.
		 *
		 * The mic buttons call preventDefault() on mousedown, so clicking them keeps
		 * the editor focused and the caret where the user left it (start of a line,
		 * middle of text, a freshly created empty line...). In that case we must do
		 * nothing at all: forcing a DOM selection to the end used to make the caret
		 * jump and desynced Lexical's own selection, so dictated text landed at the
		 * end of the previous line instead of on the new line.
		 *
		 * Only when focus is genuinely elsewhere do we focus the editable, restoring
		 * its previous selection (textarea) or leaving an existing in-editor selection
		 * untouched; moving to the end is a last resort when no selection exists.
		 */
		function focusEditable(editable) {
			try {
				if (!editable) return;
				const active = document.activeElement;
				if (active === editable || (active && editable.contains && editable.contains(active))) return;
				const tag = (editable.tagName || "").toUpperCase();
				if (tag === "TEXTAREA" || tag === "INPUT") {
					const start = typeof editable.selectionStart === "number" ? editable.selectionStart : null;
					const end = typeof editable.selectionEnd === "number" ? editable.selectionEnd : null;
					editable.focus({ preventScroll: true });
					if (start !== null && end !== null) {
						try { editable.setSelectionRange(start, end); } catch { /* some input types */ }
					}
					return;
				}
				const selection = window.getSelection ? window.getSelection() : null;
				const inside = selection && selection.rangeCount > 0 && editable.contains
					&& (editable.contains(selection.anchorNode) || editable.contains(selection.focusNode));
				editable.focus({ preventScroll: true });
				if (inside || !selection) return;
				if (selection.rangeCount > 0 && editable.contains(selection.anchorNode)) return;
				const range = document.createRange();
				range.selectNodeContents(editable);
				range.collapse(false);
				selection.removeAllRanges();
				selection.addRange(range);
			} catch { /* focusing is best effort */ }
		}

		/** Keep dictation text landing in the composer even if the button stole focus. */
		function ensureComposerFocus() {
			focusEditable(composerEditor());
		}

		function editableContains(editable, node) {
			return Boolean(editable && node && (node === editable || (editable.contains && editable.contains(node))));
		}

		/**
		 * Snapshot the caret inside `editable`: a text selection for textareas, a
		 * cloned DOM Range for the Lexical contenteditable. Returns null when there
		 * is no selection inside (nothing to restore).
		 */
		function captureCaret(editable) {
			try {
				if (!editable) return null;
				const tag = (editable.tagName || "").toUpperCase();
				if (tag === "TEXTAREA" || tag === "INPUT") {
					if (typeof editable.selectionStart !== "number") return null;
					return { kind: "text", start: editable.selectionStart, end: editable.selectionEnd };
				}
				const selection = window.getSelection ? window.getSelection() : null;
				if (selection && selection.rangeCount > 0
					&& editableContains(editable, selection.anchorNode) && editableContains(editable, selection.focusNode)) {
					return { kind: "range", range: selection.getRangeAt(0).cloneRange() };
				}
			} catch { /* no selection support */ }
			return null;
		}

		/**
		 * Put focus and the saved caret back into `editable`. Used only while
		 * dictating: if the composer loses focus, WeType buffers the whole dictation
		 * in its own window and dumps it at the wrong caret when finishing (text
		 * overlapping the old draft). Keeping focus + caret here makes WeType stream
		 * straight into the composer at the position where dictation started.
		 */
		/** >0 while restoreCaret() is focusing/setting a selection (ignore those events). */
		let caretRestoring = 0;

		function restoreCaret(editable, saved) {
			try {
				if (!editable || editable.isConnected === false) return false;
				caretRestoring += 1;
				try {
					const active = document.activeElement;
					if (!editableContains(editable, active)) editable.focus({ preventScroll: true });
					if (saved && saved.kind === "text") {
						try { editable.setSelectionRange(saved.start, saved.end); } catch { /* some input types */ }
					} else if (saved && saved.kind === "range") {
						const selection = window.getSelection ? window.getSelection() : null;
						const container = saved.range && saved.range.startContainer;
						// A range whose nodes were re-rendered away cannot be re-applied;
						// focus alone lets Lexical restore its own selection then.
						const usable = selection && (!container || container.isConnected !== false);
						if (usable) {
							try {
								selection.removeAllRanges();
								selection.addRange(saved.range);
							} catch { /* stale range: keep whatever focus produced */ }
						}
					}
				} finally {
					caretRestoring -= 1;
				}
				return true;
			} catch { return false; }
		}

		/** Last known caret inside each editable (composer / question textarea). */
		const caretMemory = typeof WeakMap === "function" ? new WeakMap() : null;

		/** Store the caret of `editable` unconditionally (used on focusout, before focus leaves). */
		function captureCaretToMemory(editable) {
			try {
				if (!editable || !caretMemory || caretRestoring > 0) return;
				const saved = captureCaret(editable);
				if (saved) caretMemory.set(editable, saved);
			} catch { /* best effort */ }
		}

		/** Remember the caret of `editable` when focus or selection is inside it. */
		function rememberCaret(editable) {
			try {
				if (!editable || !caretMemory || caretRestoring > 0) return;
				const tag = (editable.tagName || "").toUpperCase();
				const selection = window.getSelection ? window.getSelection() : null;
				const inside = editableContains(editable, document.activeElement)
					|| (tag !== "TEXTAREA" && tag !== "INPUT" && selection && selection.rangeCount > 0
						&& editableContains(editable, selection.anchorNode));
				if (!inside) return;
				const saved = captureCaret(editable);
				if (saved) caretMemory.set(editable, saved);
			} catch { /* best effort */ }
		}

		/** Track the caret in every composer pane and question textarea across focus changes. */
		function trackCarets() {
			try {
				for (const editable of allComposerEditors()) rememberCaret(editable);
				for (const field of questionFields()) rememberCaret(field.textarea);
			} catch { /* best effort */ }
		}

		/** Save all carets right now, even if focus already left them (focusout). */
		function saveCaretsNow() {
			try {
				for (const editable of allComposerEditors()) captureCaretToMemory(editable);
				for (const field of questionFields()) captureCaretToMemory(field.textarea);
			} catch { /* best effort */ }
		}

		/** Coalesce the many selection/focus/key events into at most one caret pass per frame. */
		let caretTrackQueued = false;
		function scheduleTrackCarets() {
			if (caretTrackQueued) return;
			caretTrackQueued = true;
			const run = () => { caretTrackQueued = false; trackCarets(); };
			try {
				if (typeof requestAnimationFrame === "function") { requestAnimationFrame(run); return; }
			} catch { /* fall back to a timer */ }
			setTimeout(run, 16);
		}

		/** Caret currently remembered for `editable` (used by tests / diagnostics). */
		function rememberedCaret(editable) {
			try { return editable && caretMemory ? caretMemory.get(editable) || null : null; } catch { return null; }
		}

		/** Plugin-rendered controls: the caret guard must never fight keyboard focus on them. */
		function isPluginControl(node) {
			try {
				let current = node || null;
				let depth = 0;
				while (current && depth < 32) {
					if (typeof current.getAttribute === "function") {
						for (const attr of ["data-wetype-control", "data-wetype-voice", "data-wetype-question-mic"]) {
							const value = current.getAttribute(attr);
							if (value !== null && value !== undefined) return true;
						}
					}
					if (current.dataset && (current.dataset.wetypeControl !== undefined || current.dataset.wetypeVoice !== undefined || current.dataset.wetypeQuestionMic !== undefined)) return true;
					if (typeof current.closest === "function") {
						try {
							if (current.closest("[data-wetype-control],[data-wetype-voice],[data-wetype-question-mic]")) return true;
						} catch { /* selector unsupported in a mock */ }
					}
					current = current.parentElement || (current.parentNode && current.parentNode.nodeType === 1 ? current.parentNode : null);
					depth += 1;
				}
			} catch { /* best effort */ }
			return false;
		}

		/**
		 * Make `editable` focused with the caret where the user last had it.
		 * If focus was elsewhere (e.g. the user clicked a message or another app),
		 * the remembered caret is restored instead of jumping to the end. Falls
		 * back to focusEditable() only when no caret was ever remembered.
		 */
		function prepareCaret(editable) {
			try {
				if (!editable) return null;
				const saved = caretMemory ? caretMemory.get(editable) : null;
				if (!editableContains(editable, document.activeElement)) {
					if (saved && restoreCaret(editable, saved)) return saved;
					focusEditable(editable);
				}
				return captureCaret(editable) || saved || null;
			} catch { return null; }
		}

		/**
		 * While `active` (i.e. WeType is listening), keep the caret inside the
		 * editable passed through `editableRef`. Focus can be lost in several ways —
		 * clicking elsewhere in the page, clicking WeType's own window, alt-tabbing —
		 * so we watch focusin / focusout / selectionchange / window focus + blur and
		 * also poll gently. Whenever the caret is outside (or its DOM selection
		 * vanished while unfocused), focus and the last known caret position are
		 * restored. A user who moves the caret *inside* the editor is respected: the
		 * saved position follows their selection instead of fighting it.
		 */
		function useCaretGuard(active, editableRef, savedRef, target) {
			useEffect(() => {
				if (!active) return undefined;
				const editable = editableRef.current;
				if (!editable) return undefined;
				if (!savedRef.current) savedRef.current = captureCaret(editable) || (caretMemory ? caretMemory.get(editable) : null);
				let timer;
				let disposed = false;
				const inside = () => editableContains(editable, document.activeElement);
				const selectionInside = () => {
					if ((editable.tagName || "").toUpperCase() === "TEXTAREA" || (editable.tagName || "").toUpperCase() === "INPUT") return true;
					const selection = window.getSelection ? window.getSelection() : null;
					return Boolean(selection && selection.rangeCount > 0 && editableContains(editable, selection.anchorNode));
				};
				const remember = () => {
					if (!inside() || caretRestoring > 0) return;
					const current = captureCaret(editable);
					if (current) {
						savedRef.current = current;
						try { if (caretMemory) caretMemory.set(editable, current); } catch { /* ignore */ }
					}
				};
				const restore = (force) => {
					if (disposed || !editable.isConnected) return;
					// Keyboard focus on one of the plugin's own buttons (e.g. 取消发送) must
					// not be pulled back into the editor.
					if (isPluginControl(document.activeElement)) return;
					// Never steal focus from another application: wait for our window to be
					// focused again (the window focus handler calls restore(true)).
					if (!force) {
						try { if (typeof document.hasFocus === "function" && !document.hasFocus()) return; } catch { /* unknown */ }
					}
					if (!inside()) {
						restoreCaret(editable, savedRef.current);
						return;
					}
					// Focus is technically still on the editor, but the DOM selection was
					// dropped (window blurred while WeType had focus). Put the caret back.
					if (savedRef.current && savedRef.current.kind === "range" && !selectionInside()) restoreCaret(editable, savedRef.current);
				};
				const schedule = () => {
					if (timer) clearTimeout(timer);
					timer = setTimeout(() => { timer = undefined; restore(); }, 0);
				};
				const onSelection = () => { if (inside()) remember(); };
				const onFocusIn = (event) => {
					if (editableContains(editable, event.target)) { remember(); return; }
					if (isPluginControl(event.target)) return;
					schedule();
				};
				const onFocusOut = (event) => {
					if (editableContains(editable, event.target) && !editableContains(editable, event.relatedTarget)) {
						const current = captureCaret(editable);
						if (current) {
							savedRef.current = current;
							try { if (caretMemory) caretMemory.set(editable, current); } catch { /* ignore */ }
						}
						schedule();
					}
				};
				const onWindowBlur = () => { remember(); };
				const onWindowFocus = () => {
					// Restore synchronously first: WeType may start typing right after it
					// brings DSH back to the foreground.
					restore(true);
					schedule();
				};
				const listen = (target, type, fn, capture) => {
					try { if (target && typeof target.addEventListener === "function") target.addEventListener(type, fn, capture); } catch { /* optional */ }
				};
				const unlisten = (target, type, fn, capture) => {
					try { if (target && typeof target.removeEventListener === "function") target.removeEventListener(type, fn, capture); } catch { /* optional */ }
				};
				listen(document, "selectionchange", onSelection, true);
				listen(document, "focusin", onFocusIn, true);
				listen(document, "focusout", onFocusOut, true);
				listen(window, "blur", onWindowBlur);
				listen(window, "focus", onWindowFocus);
				const interval = setInterval(() => { if (!inside() && !isPluginControl(document.activeElement)) restore(); }, 300);
				return () => {
					disposed = true;
					if (timer) clearTimeout(timer);
					clearInterval(interval);
					unlisten(document, "selectionchange", onSelection, true);
					unlisten(document, "focusin", onFocusIn, true);
					unlisten(document, "focusout", onFocusOut, true);
					unlisten(window, "blur", onWindowBlur);
					unlisten(window, "focus", onWindowFocus);
				};
			}, [active, editableRef, savedRef, target]);
		}

		/**
		 * The answer field of an ask-user question card (`[data-question-key] textarea`).
		 * When a question is pending the normal composer bar is hidden, so this textarea
		 * is where WeType must type.
		 */
		function questionFields() {
			const out = [];
			try {
				for (const textarea of queryAll("[data-question-key] textarea")) {
					if (textarea.disabled) continue;
					const field = textarea.parentElement;
					if (field && field.isConnected) out.push({ textarea, field });
				}
			} catch { /* no DOM */ }
			return out;
		}

		/** Answer field of the ask-user question card, preferring the focused pane's session. */
		function questionField() {
			const fields = questionFields();
			if (fields.length === 0) return null;
			const session = composerSessionOf(document.activeElement);
			if (session !== null) {
				for (const field of fields) {
					const fieldSession = composerSessionOf(field.textarea);
					if (fieldSession !== null && fieldSession === session) return field;
				}
			}
			return fields[0];
		}

		// --- icons -----------------------------------------------------------
		// The official product icons are 16px stroke icons (1.3 stroke, regular
		// weight). We inline equivalent geometry so the plugin does not depend on
		// the primitives package and keeps working if its exports change.
		function OutlineIcon(props) {
			const size = props.size || 16;
			return h("svg", {
				width: size, height: size, viewBox: "0 0 16 16", fill: "none",
				stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round",
				"aria-hidden": "true",
			}, props.children);
		}

		function MicIcon(props) {
			return h(OutlineIcon, { size: (props && props.size) || 18 }, [
				h("rect", { key: "capsule", x: 5, y: 1.5, width: 6, height: 9, rx: 3 }),
				h("path", { key: "arc", d: "M2.35 8.675C3.075 11.3 5.2 13.125 8 13.125C10.8 13.125 12.925 11.3 13.65 8.675M8 13.125V15" }),
			]);
		}

		function CloseIcon(props) {
			return h(OutlineIcon, { size: (props && props.size) || 14 }, [
				h("path", { key: "a", d: "M2.5 2.5L13.5 13.5" }),
				h("path", { key: "b", d: "M13.5 2.5L2.5 13.5" }),
			]);
		}

		function StopIcon(props) {
			return h("svg", {
				width: (props && props.size) || 14, height: (props && props.size) || 14, viewBox: "0 0 16 16",
				fill: "currentColor", "aria-hidden": "true",
			}, h("path", { d: "M12.5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V12.5C2.5 13.0523 2.94772 13.5 3.5 13.5H12.5C13.0523 13.5 13.5 13.0523 13.5 12.5V3.5C13.5 2.94772 13.0523 2.5 12.5 2.5Z" }));
		}

		function Spinner(props) {
			return h("span", {
				"aria-hidden": "true",
				style: {
					width: (props && props.size) || 14, height: (props && props.size) || 14, borderRadius: "50%",
					border: "1.5px solid currentColor", borderTopColor: "transparent",
					animation: "dsh-wetype-spin .7s linear infinite", display: "inline-block",
				},
			});
		}

		// --- design tokens (official DSH theme variables, light/dark aware) --
		const TOKEN = {
			text: "var(--dsw-alias-label-primary, currentColor)",
			textSecondary: "var(--dsw-alias-label-secondary, currentColor)",
			accent: "var(--dsw-alias-brand-primary, #4d6bfe)",
			// Paired fill/foreground tokens of the host's primary button. In DSH 0.4 the
			// bare brand-primary flips to a near-white accent in dark themes, so white
			// text on it is invisible; the official Button uses exactly this pair.
			accentFill: "var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4d6bfe))",
			onAccent: "var(--dsw-alias-label-primary-foreground, var(--dsw-alias-label-primary-inverted, #fff))",
			error: "var(--dsw-alias-state-error-primary, #e5484d)",
			success: "var(--dsw-alias-state-success-primary, #12805c)",
			warn: "var(--dsw-alias-state-warn-primary, #d97706)",
			hover: "var(--dsw-alias-interactive-bg-hover-solid, rgba(127,127,127,.14))",
			border: "var(--dsw-alias-border-l1, rgba(127,127,127,.25))",
			strongBorder: "var(--dsw-alias-border-l2, rgba(127,127,127,.4))",
			surface: "var(--dsw-alias-bg-layer-1, rgba(127,127,127,.06))",
			base: "var(--dsw-alias-bg-base, transparent)",
		};

		const SPIN_KEYFRAMES = "dsh-wetype-spin";
		const STYLE_ID = "dsh-wetype-style";
		const HOVER_CLASS = "dsh-wetype-hoverable";
		const ROUND_CLASS = "dsh-wetype-round";

		/** Inject keyframes + a few :hover/:focus-visible rules that inline styles cannot express. */
		function ensureStyle() {
			try {
				let node = document.getElementById(STYLE_ID);
				if (!node) {
					node = document.createElement("style");
					node.id = STYLE_ID;
					document.head.appendChild(node);
				}
				// Always refresh the text: an older version of this plugin may have
				// left a style element with the same id behind across an HMR reload.
				node.textContent = [
					`@keyframes ${SPIN_KEYFRAMES}{to{transform:rotate(360deg)}}`,
					"@keyframes dsh-wetype-pulse{0%,100%{opacity:1}50%{opacity:.35}}",
					`.${ROUND_CLASS}{border-radius:999px;border:none;padding:0;display:inline-flex;align-items:center;justify-content:center;flex:none;background:var(--dsw-specific-selector,transparent);color:var(--dsw-alias-label-primary,currentColor);cursor:pointer;transition:background .15s ease,opacity .15s ease}`,
					`.${ROUND_CLASS}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,.14))}`,
					`.${ROUND_CLASS}:disabled{opacity:.45;cursor:default}`,
					".dsh-wetype-pill{border-radius:999px;border:none;padding:0 12px;height:28px;display:inline-flex;align-items:center;justify-content:center;flex:none;font:inherit;font-size:12px;font-weight:600;cursor:pointer;color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-label-primary-inverted,#fff));background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4d6bfe));transition:opacity .15s ease}",
					".dsh-wetype-pill:hover:not(:disabled){opacity:.88}",
					".dsh-wetype-pill:disabled{opacity:.45;cursor:default}",
					`.${HOVER_CLASS}:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}`,
					".dsh-wetype-mic{background:transparent;transition:background .15s ease}",
					`.dsh-wetype-mic:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,.14))}`,
					// After a dictation ends the pointer may still rest where the 完成 pill was (the
					// mic sits in the same corner). Suppress hover tint until the pointer moves.
					".dsh-wetype-mic.dsh-wetype-cooling:hover:not(:disabled){background:transparent}",
					".dsh-wetype-mic.dsh-wetype-mic-active:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,.14));color:var(--dsw-alias-state-success-primary,#12805c)}",
					`.dsh-wetype-mic:disabled{opacity:.45;cursor:default}`,
					`.dsh-wetype-mic:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}`,
					// Mic inside the ask-user question card's answer field (portal).
					".dsh-wetype-answer-field{position:relative}",
					".dsh-wetype-answer-field>:not(.dsh-wetype-answer-mic){padding-right:40px!important}",
					".dsh-wetype-answer-mic{position:absolute;top:50%;right:5px;transform:translateY(-50%);width:26px;height:26px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;border:none;cursor:pointer;z-index:5;color:var(--dsw-alias-label-secondary,currentColor)}",
					// Listening bars, toast entrance and the expanded-row entrance.
					"@keyframes dsh-wetype-wave{0%,100%{transform:scaleY(.35)}50%{transform:scaleY(1)}}",
					"@keyframes dsh-wetype-toast-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}",
					"@keyframes dsh-wetype-row-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}",
					".dsh-wetype-wave{display:inline-flex;align-items:center;gap:2px;height:12px;flex:none}",
					".dsh-wetype-wave>span{width:2.5px;height:12px;border-radius:2px;background:var(--dsw-alias-state-success-primary,#12805c);transform-origin:center;animation:dsh-wetype-wave .9s ease-in-out infinite}",
					".dsh-wetype-wave>span:nth-child(2){animation-delay:.15s}",
					".dsh-wetype-wave>span:nth-child(3){animation-delay:.3s}",
					".dsh-wetype-wave>span:nth-child(4){animation-delay:.45s}",
					".dsh-wetype-toast{animation:dsh-wetype-toast-in .16s ease-out both}",
					".dsh-wetype-toast-close{flex:none;margin-left:2px;width:18px;height:18px;line-height:16px;border-radius:6px;border:none;padding:0;background:transparent;color:inherit;opacity:.6;cursor:pointer;font-size:13px}",
					".dsh-wetype-toast-close:hover{opacity:1;background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,.14))}",
					".dsh-wetype-row{animation:dsh-wetype-row-in .18s ease-out both}",
					".dsh-wetype-undo-btn{flex:none;margin-left:6px;border:none;border-radius:6px;padding:1px 8px;font:inherit;font-size:11px;font-weight:600;cursor:pointer;color:var(--dsw-alias-brand-primary,#4d6bfe);background:var(--dsw-alias-interactive-bg-hover-solid,rgba(127,127,127,.14))}",
					".dsh-wetype-undo-btn:hover{opacity:.85}",
				].join("\n");
			} catch { /* styling is best effort */ }
		}

		const SENTENCE_END = /[。！？!?；;\r\n]/;
		const SENTENCE_TRIM_START = /^[\s"'“”‘’「」『』（）()\[\]【】《》]+/;
		const SENTENCE_TRIM_END = /[\s"'“”‘’「」『』（）()\[\]【】《》]+$/;
		// WeType finalises the sentence it had on screen when the window loses
		// focus ("有没有注意到" -> "有没有注意到？") and re-sends that sentence from
		// its start when the window comes back. These strip the marks around the
		// committed copy so the repeated sentence is still recognised.
		const SENTENCE_MARK_TAIL = /[\s。！？!?；;，,、：:.…"'“”‘’「」『』（）()\[\]【】《》]+$/u;
		const SENTENCE_MARK_HEAD = /^[\s。！？!?；;，,、：:.…]+/u;

		/**
		 * Locate the text inserted into `before` to produce `after`. Only a pure
		 * insertion counts (the old draft must survive as an unchanged prefix +
		 * suffix); edits/deletions anywhere else return null so we never "repair"
		 * something the user actually changed.
		 */
		function insertedRange(before, after) {
			if (typeof before !== "string" || typeof after !== "string") return null;
			const maxStart = Math.min(before.length, after.length);
			let start = 0;
			while (start < maxStart && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
			let endBefore = before.length;
			let endAfter = after.length;
			while (endBefore > start && endAfter > start
				&& before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
				endBefore -= 1;
				endAfter -= 1;
			}
			if (endBefore !== start) return null;
			return { start, end: endAfter, text: after.slice(start, endAfter) };
		}

		/**
		 * The sentence WeType is currently dictating: the text after the last sentence
		 * boundary (。！？!?；; or a line break), with stray quotes/spaces trimmed.
		 * An English full stop counts only when it is followed by whitespace or the
		 * end of the text, so decimals and version numbers ("3.14", "v0.2.7") never
		 * split a sentence.
		 */
		function currentSentencePrefix(text) {
			if (typeof text !== "string" || text === "") return "";
			let cut = -1;
			for (let i = text.length - 1; i >= 0; i -= 1) {
				const ch = text[i];
				if (SENTENCE_END.test(ch)) { cut = i; break; }
				if (ch === "." && (i === text.length - 1 || /\s/.test(text[i + 1]))) { cut = i; break; }
			}
			const tail = cut >= 0 ? text.slice(cut + 1) : text;
			return tail.replace(SENTENCE_TRIM_START, "").replace(SENTENCE_TRIM_END, "");
		}

		/**
		 * The sentence being dictated in `text`, ignoring the sentence-final
		 * punctuation WeType appended when the window lost focus. The re-sent
		 * sentence starts from its first character, so "有没有注意到？" has to
		 * yield "有没有注意到" here.
		 */
		function dictatedSentencePrefix(text) {
			if (typeof text !== "string" || text === "") return "";
			return currentSentencePrefix(text.replace(SENTENCE_MARK_TAIL, ""));
		}

		/**
		 * Text repair for a window round-trip during dictation.
		 *
		 * When DSH loses the foreground, the browser commits WeType's in-progress
		 * composition (the dashed-underlined phrase) as normal text. When the window
		 * is focused again WeType re-sends the current sentence from its beginning,
		 * so the already-committed prefix appears twice: "你看看" + "你看看我能不能…".
		 *
		 * `seen` is the whole text that had been inserted on screen before the switch
		 * (it may span several sentences, or sit in the middle of the old draft) and
		 * `prefix` is the current sentence inside it. We only repair when the user
		 * really left the window, the on-screen text is still there unchanged, and
		 * the text re-sent right after it starts with exactly that sentence prefix
		 * again. The old draft must only have been inserted into (never edited), and
		 * the current sentence prefix needs at least 2 chars so a single character is
		 * never guessed away.
		 *
		 * @returns the de-duplicated draft, or null when this does not look like it.
		 */
		function awayDuplicateFix(before, after, seen, prefix) {
			try {
				if (typeof seen !== "string" || typeof prefix !== "string" || prefix.length < 2) return null;
				if (typeof before !== "string" || typeof after !== "string") return null;
				const range = insertedRange(before, after);
				if (!range) return null;
				const added = range.text;
				if (!added.startsWith(seen)) return null;
				// WeType may close the sentence when the window loses focus
				// ("有没有注意到？"): the re-sent sentence starts without that
				// trailing punctuation, so compare against the sentence content.
				const seenCore = seen.replace(SENTENCE_MARK_TAIL, "");
				if (!seenCore.endsWith(prefix)) return null;
				// The closing mark can also land between the capture and the
				// re-sent sentence ("有没有注意到" + "？" + "有没有注意到…").
				const rest = added.slice(seen.length).replace(SENTENCE_MARK_HEAD, "");
				if (rest.length < prefix.length || !rest.startsWith(prefix)) return null;
				const repaired = seenCore + rest.slice(prefix.length);
				return after.slice(0, range.start) + repaired + after.slice(range.end);
			} catch { return null; }
		}

		/**
		 * Microphone entry that hands dictation to the WeChat Input Method.
		 * Recording, cloud recognition and insertion are entirely WeType's; this
		 * component presses its hotkey, mirrors the listening state, and renders
		 * either the compact trigger or the expanded capture row.
		 */
		function WeTypeVoiceButton(props) {
			useLocale();
			const locked = props && props.locked === true;
			const onActiveChange = props && typeof props.onActiveChange === "function" ? props.onActiveChange : undefined;
			// DSH 0.4 hands each activity-slot component the session of its pane; use it
			// to pick the matching `[data-composer-session]` composer in multi-pane layouts.
			const sessionId = props && props.sessionId !== undefined && props.sessionId !== null && props.sessionId !== ""
				? String(props.sessionId)
				: undefined;
			// Standard props of the activity slot: inputActions submits the draft;
			// useInput lets us compare the draft before and after a dictation. Subscribe
			// to the draft STRING only, so unrelated input-state changes never re-render us.
			const inputActions = props && props.inputActions;
			const input = props && typeof props.useInput === "function"
				? props.useInput((value) => (value && typeof value.draft === "string" ? value.draft : ""))
				: undefined;
			const draftNow = useRef("");
			draftNow.current = typeof input === "string" ? input : (input && typeof input.draft === "string" ? input.draft : "");
			const [phase, setPhase] = useState("idle"); // idle | sending | listening | finishing | error
			const [message, setMessage] = useState("");
			// A transient, non-error note shown above the mic after we handled (or
			// noticed) duplicated text caused by switching to another window mid-dictation.
			const [notice, setNotice] = useState(null);
			// After a dictation that added text (and was not auto-sent) a small
			// "已插入 N 字 · 撤销" bar is offered above the mic for a short while.
			const [undoOffer, setUndoOffer] = useState(null);
			const undoOfferRef = useRef(null);
			undoOfferRef.current = undoOffer;
			const noticeRef = useRef(null);
			noticeRef.current = notice;
			// Re-render twice a second while listening so the elapsed time ticks.
			const [, setClockTick] = useState(0);
			const sentThisRound = useRef(false);
			// After dictation ends the pointer may still rest where the 完成 pill was —
			// which is the same corner the mic returns to. Keep the mic untinted until
			// the pointer actually moves, so it never looks hovered right after a click.
			const [cooling, setCooling] = useState(false);
			const coolingRef = useRef(false);
			const coolOrigin = useRef(null);
			const warm = useCallback((event) => {
				if (!coolingRef.current) return;
				const origin = coolOrigin.current;
				const x = event && typeof event.clientX === "number" ? event.clientX : null;
				const y = event && typeof event.clientY === "number" ? event.clientY : null;
				// Browsers fire a synthetic mousemove when the layout under a stationary
				// pointer changes (exactly what happens when the row collapses back to
				// the mic). Only a real move away from where the click happened clears it.
				if (origin && x !== null && y !== null && Math.abs(x - origin.x) <= 2 && Math.abs(y - origin.y) <= 2) return;
				coolingRef.current = false;
				setCooling(false);
			}, []);
			const mounted = useRef(true);
			const pollTimer = useRef(undefined);
			const autoSendTimer = useRef(undefined);
			const noticeTimer = useRef(undefined);
			const undoTimer = useRef(undefined);
			// Window round-trip bookkeeping while dictating: did the user leave the
			// window; what text was already inserted on screen when they came back
			// (`seen`) and the sentence prefix WeType is expected to repeat (`prefix`).
			const awayRef = useRef({ left: false, seen: null, prefix: null, done: false });
			const startDraft = useRef("");
			// Empty-dictation hint bookkeeping: when the running dictation started and
			// whether its single hint has already been shown.
			const dictationStartedAt = useRef(0);
			const emptyHintShown = useRef(false);
			const finishRequested = useRef(false);
			const phaseRef = useRef("idle");
			phaseRef.current = phase;
			const prevPhase = useRef("idle");
			// Caret guard: while WeType is listening, keep focus and the caret inside
			// the composer so it streams text straight into the draft at the caret the
			// user chose. Without this, moving focus away makes WeType buffer the whole
			// dictation and dump it back at the end on finish (overlapping old text).
			const composerRef = useRef(null);
			const caretRef = useRef(null);
			// Keep guarding through `finishing`: the auto-send delay is still part of the
			// dictation round-trip and WeType may flush its tail during it.
			useCaretGuard(phase === "listening" || phase === "finishing", composerRef, caretRef);

			// Keyboard focus bookkeeping for the mic <-> capture row swap.
			const micRef = useRef(null);
			const stopRef = useRef(null);
			const cancelRef = useRef(null);
			const doneRef = useRef(null);
			const micFocusedRef = useRef(false);
			const rowFocusedRef = useRef(false);
			const focusFirstControl = () => {
				try {
					for (const node of [stopRef.current, cancelRef.current, doneRef.current]) {
						if (!node || node.disabled === true) continue;
						if (typeof node.focus === "function") { node.focus({ preventScroll: true }); return true; }
					}
				} catch { /* best effort */ }
				return false;
			};
			const focusMic = () => {
				try {
					const node = micRef.current;
					if (node && typeof node.focus === "function") { node.focus({ preventScroll: true }); return true; }
				} catch { /* best effort */ }
				return false;
			};

			const expanded = phase === "listening" || phase === "finishing";

			// Returning from the expanded row to the idle mic: suppress the hover tint
			// until the pointer moves (see `warm`). Also move keyboard focus with the
			// UI: mic -> first usable row control on expand, and back to the mic on
			// collapse, so keyboard users are never dropped onto <body>.
			useEffect(() => {
				const prev = prevPhase.current;
				prevPhase.current = phase;
				if (phase === "idle" && (prev === "listening" || prev === "finishing")) {
					coolingRef.current = true;
					coolOrigin.current = lastPointer.x === null ? null : { x: lastPointer.x, y: lastPointer.y };
					setCooling(true);
				} else if (phase !== "idle" && coolingRef.current) {
					coolingRef.current = false;
					setCooling(false);
				}
				const wasExpanded = prev === "listening" || prev === "finishing";
				const isExpanded = phase === "listening" || phase === "finishing";
				if (isExpanded && !wasExpanded) {
					if (micFocusedRef.current) {
						micFocusedRef.current = false;
						if (focusFirstControl()) rowFocusedRef.current = true;
					}
				} else if (isExpanded && wasExpanded && prev !== phase) {
					// listening -> finishing swaps 完成 for 取消发送: keep keyboard focus in the row.
					if (rowFocusedRef.current) rowFocusedRef.current = focusFirstControl() || rowFocusedRef.current;
				} else if (!isExpanded && wasExpanded) {
					if (rowFocusedRef.current) {
						rowFocusedRef.current = false;
						if (focusMic()) micFocusedRef.current = true;
					}
				}
			}, [phase]);

			const clearAutoSend = useCallback(() => {
				if (autoSendTimer.current) clearTimeout(autoSendTimer.current);
				autoSendTimer.current = undefined;
			}, []);

			const showNotice = useCallback((kind, text) => {
				if (noticeTimer.current) clearTimeout(noticeTimer.current);
				setNotice({ kind, text });
				noticeTimer.current = setTimeout(() => { if (mounted.current) setNotice(null); }, 9000);
			}, []);

			/** Record the dictated text in the host's local-only history (when enabled). */
			const rememberDictation = useCallback((text) => {
				if (hostMeta.history === false) return;
				const trimmed = String(text || "").trim();
				if (trimmed === "") return;
				void callHost({ op: "historyAdd", text: trimmed.slice(0, 1200) }, 5000);
			}, []);

			/**
			 * Undo the dictation that just finished: restore the draft exactly as it
			 * was before this dictation started. Refuses when anything else changed
			 * the draft since, so later edits are never thrown away.
			 */
			const undoLastDictation = useCallback(() => {
				const offer = undoOfferRef.current;
				if (!offer) return;
				const current = draftNow.current || "";
				setUndoOffer(null);
				if (undoTimer.current) clearTimeout(undoTimer.current);
				if (current !== offer.after) {
					showNotice("warn", T("草稿在听写后又被改过，没有撤销；请手动删掉多余的文字。"));
					return;
				}
				if (!inputActions || typeof inputActions.setDraft !== "function") {
					showNotice("warn", T("当前页面拿不到草稿接口，无法撤销本次听写。"));
					return;
				}
				try {
					inputActions.setDraft(offer.before);
					showNotice("ok", T("已撤销本次听写（{0} 字）", offer.chars));
				} catch (error) {
					showNotice("warn", T("撤销失败：{0}", String(error && error.message ? error.message : error)));
				}
			}, [inputActions, showNotice]);

			// The empty-dictation hint is only a "nothing yet" hint. As soon as
			// WeType streams any text into the draft, remove it immediately instead
			// of leaving a stale "no text" message above the composer.
			useEffect(() => {
				if (!notice || (notice.text !== EMPTY_DICTATION_NOTICE_TEXT && notice.text !== T(EMPTY_DICTATION_NOTICE_TEXT))) return;
				if ((draftNow.current || "") === (startDraft.current || "")) return;
				if (noticeTimer.current) clearTimeout(noticeTimer.current);
				setNotice(null);
			}, [input, notice]);

			/**
			 * Once dictation has ended, look at the final draft: if the user really
			 * left this window mid-dictation and WeType repeated the current sentence
			 * prefix right after the text that was already on screen, handle it per setting.
			 * Returns true when it was recognised (and, in fix mode, repaired).
			 */
			const resolveAwayDuplicate = useCallback(() => {
				const st = awayRef.current;
				if (st.done || !st.left) return false;
				const fixed = awayDuplicateFix(startDraft.current || "", draftNow.current || "", st.seen, st.prefix);
				if (fixed === null) return false;
				st.done = true;
				const mode = hostMeta.awayDup;
				if (mode === "off") return true;
				const prefix = st.prefix;
				if (mode === "fix") {
					if (inputActions && typeof inputActions.setDraft === "function") {
						try {
							inputActions.setDraft(fixed);
							showNotice("ok", T("检测到切屏后「{0}」被微信输入法重复上屏，已自动去掉多出来的那一份。", prefix));
							return true;
						} catch (error) {
							showNotice("warn", T("检测到切屏后「{0}」被重复上屏，但自动修正失败：{1}。请手动删掉多出来的一份。", prefix, String(error && error.message ? error.message : error)));
							return true;
						}
					}
					showNotice("warn", T("检测到切屏后「{0}」被重复上屏，但当前页面拿不到草稿接口，没能自动去掉。请手动删掉多出来的一份。", prefix));
					return true;
				}
				showNotice("warn", T("检测到切屏后开头「{0}」被微信输入法重复上屏（「只提示」模式）：草稿没有改动，请手动删掉多出来的一份。", prefix));
				return true;
			}, [inputActions, showNotice]);

			/**
			 * Submit the composer draft after a dictation that added text, but ONLY
			 * when the user explicitly asked for it by clicking DSH's own 完成 button
			 * (`explicit`). WeType's own 完成 button, its silence auto-finish, and
			 * closing its window never send — text stays in the draft for review.
			 */
			const maybeAutoSend = useCallback((explicit) => {
				clearAutoSend();
				if (explicit !== true || hostMeta.autoSend !== true) return;
				if (!inputActions || typeof inputActions.submit !== "function") {
					setPhase("error");
					setMessage(T("已开启自动发送，但当前页面拿不到输入框的提交接口，文字已留在草稿里，请手动发送"));
					return;
				}
				const delay = Math.max(0, Math.min(3000, Number(hostMeta.autoSendDelayMs) || 0));
				setPhase("finishing");
				setMessage(T("正在自动发送…"));
				// After the configured delay, wait until the draft has been stable for
				// AUTO_SEND_STABLE_MS (capped at AUTO_SEND_STABLE_MAX_MS) before submitting:
				// WeType may still be flushing its last words right after 完成.
				const decide = () => {
					if (!mounted.current) return;
					const before = startDraft.current;
					const after = draftNow.current || "";
					// Never auto-submit a draft that still carries the window-switch duplicate:
					// handle it per the host setting (fix / warn / off) and leave the
					// sending decision to the user in every mode.
					if (awayRef.current.left && !awayRef.current.done) {
						const st = awayRef.current;
						const fixed = awayDuplicateFix(before, after, st.seen, st.prefix);
						if (fixed !== null) {
							st.done = true;
							const mode = hostMeta.awayDup;
							const prefix = st.prefix;
							if (mode === "fix") {
								if (inputActions && typeof inputActions.setDraft === "function") {
									try {
										inputActions.setDraft(fixed);
										showNotice("warn", T("检测到切屏后重复上屏，已自动去掉重复的一份；为稳妥本次没有自动发送，请确认后手动发送。"));
									} catch (error) {
										showNotice("warn", T("检测到切屏后「{0}」被重复上屏，但自动修正失败：{1}。本次没有自动发送，请手动删掉多出来的一份。", prefix, String(error && error.message ? error.message : error)));
									}
								} else {
									showNotice("warn", T("检测到切屏后「{0}」被重复上屏，但当前页面拿不到草稿接口，没能自动修正。本次没有自动发送，请手动删掉多出来的一份。", prefix));
								}
							} else if (mode === "warn") {
								showNotice("warn", T("检测到切屏后开头「{0}」被微信输入法重复上屏（「只提示」模式）：草稿没有改动，本次没有自动发送，请手动删掉多出来的一份。", prefix));
							}
							setPhase("idle");
							setMessage("");
							return;
						}
					}
					if (after.trim() === "" || after === before) {
						setPhase("idle");
						setMessage("");
						return;
					}
					const inserted = insertedRange(before, after);
					if (inserted && inserted.text.trim() !== "") rememberDictation(inserted.text);
					sentThisRound.current = true;
					try {
						inputActions.submit();
						setPhase("idle");
						setMessage("");
					} catch (error) {
						setPhase("error");
						setMessage(T("自动发送失败，文字已留在草稿里：") + String(error && error.message ? error.message : error));
					}
				};
				let startedAt = 0;
				let stableSince = 0;
				let lastDraft = "";
				const tick = () => {
					if (!mounted.current) return;
					if (phaseRef.current !== "finishing") return;
					const now = Date.now();
					const current = draftNow.current || "";
					if (current !== lastDraft) { lastDraft = current; stableSince = now; }
					if (now - stableSince >= AUTO_SEND_STABLE_MS || now - startedAt >= AUTO_SEND_STABLE_MAX_MS) {
						decide();
						return;
					}
					autoSendTimer.current = setTimeout(tick, AUTO_SEND_STABLE_POLL_MS);
				};
				autoSendTimer.current = setTimeout(() => {
					autoSendTimer.current = undefined;
					if (!mounted.current) return;
					startedAt = Date.now();
					stableSince = startedAt;
					lastDraft = draftNow.current || "";
					tick();
				}, delay);
			}, [clearAutoSend, inputActions, showNotice, rememberDictation]);

			useEffect(() => {
				if (!onActiveChange) return undefined;
				onActiveChange(expanded);
				return () => { try { onActiveChange(false); } catch { /* best effort */ } };
			}, [expanded, onActiveChange]);

			useEffect(() => () => {
				mounted.current = false;
				if (pollTimer.current) clearTimeout(pollTimer.current);
				if (autoSendTimer.current) clearTimeout(autoSendTimer.current);
				if (noticeTimer.current) clearTimeout(noticeTimer.current);
				if (undoTimer.current) clearTimeout(undoTimer.current);
			}, []);

			// While listening: remember whether the user switched to another app
			// window and what text had been inserted on screen when they came back. At
			// that moment WeType's in-progress composition has just been committed by
			// the browser (that text is in draftNow), before WeType re-sends its current
			// sentence. `seen` is the inserted span (diffed, so a mid-draft insertion
			// works too), `prefix` the sentence being dictated inside it.
			useEffect(() => {
				if (phase !== "listening") return undefined;
				const st = awayRef.current;
				let blurTimer; let focusTimer;
				const capture = () => {
					if (st.seen !== null || phaseRef.current !== "listening") return;
					const before = startDraft.current || "";
					const cur = draftNow.current || "";
					const range = insertedRange(before, cur);
					if (!range || range.text === "") return;
					st.seen = range.text;
					st.prefix = dictatedSentencePrefix(range.text);
				};
				const onBlur = () => {
					st.left = true;
					if (blurTimer) clearTimeout(blurTimer);
					// Let the browser commit the composition (compositionend) first.
					blurTimer = setTimeout(capture, 120);
				};
				const onFocus = () => {
					if (!st.left) return;
					capture();
					if (focusTimer) clearTimeout(focusTimer);
					focusTimer = setTimeout(capture, 80);
				};
				window.addEventListener("blur", onBlur);
				window.addEventListener("focus", onFocus);
				return () => {
					if (blurTimer) clearTimeout(blurTimer);
					if (focusTimer) clearTimeout(focusTimer);
					window.removeEventListener("blur", onBlur);
					window.removeEventListener("focus", onFocus);
				};
			}, [phase]);

			// After the dictation ended: WeType may still flush the re-sent text for a
			// moment. Poll the draft for a short while; if the duplicate shows up, fix
			// or warn depending on the setting.
			useEffect(() => {
				if (phase !== "idle") return undefined;
				const st = awayRef.current;
				if (!st.left || st.done || st.seen === null) return undefined;
				let n = 0; let timer;
				const tick = () => {
					if (resolveAwayDuplicate() || awayRef.current.done || n >= 20) return;
					n += 1;
					timer = setTimeout(tick, 200);
				};
				timer = setTimeout(tick, 60);
				return () => clearTimeout(timer);
			}, [phase, resolveAwayDuplicate]);

			// A dictation that stays silent for a while and produced no text gets one
			// hint (wrong microphone device / muted input method). A short press that
			// is cancelled before this fires is never reported.
			useEffect(() => {
				if (phase !== "listening") return undefined;
				const timer = setTimeout(() => {
					if (!mounted.current || phaseRef.current !== "listening") return;
					if ((draftNow.current || "") !== (startDraft.current || "")) return;
					emptyHintShown.current = true;
					showNotice("warn", EMPTY_DICTATION_NOTICE_TEXT);
				}, EMPTY_DICTATION_NOTICE_MS);
				return () => clearTimeout(timer);
			}, [phase, showNotice]);

			// The same one-time hint when the dictation ends before the listening timer
			// could show it (e.g. 完成 while an auto-send delay is running, or text
			// appeared and was removed again): once the phase returns to idle from
			// listening/finishing, a dictation that lasted >= 3s without changing the
			// draft is reported.
			const hintPhase = useRef("idle");
			useEffect(() => {
				const prev = hintPhase.current;
				hintPhase.current = phase;
				if (phase !== "idle" || (prev !== "listening" && prev !== "finishing")) return;
				const startedAt = dictationStartedAt.current;
				dictationStartedAt.current = 0;
				if (!startedAt || emptyHintShown.current) return;
				if (Date.now() - startedAt < EMPTY_DICTATION_NOTICE_MS) return;
				if ((draftNow.current || "") !== (startDraft.current || "")) return;
				emptyHintShown.current = true;
				showNotice("warn", EMPTY_DICTATION_END_TEXT);
			}, [phase, showNotice]);

			// Network drops mid-dictation: WeType's recognizer runs in the cloud and
			// will abort with its own "网络异常，语音中断" toast. Tell the user right
			// away instead of letting them talk into a dead connection.
			useEffect(() => {
				if (phase !== "listening") return undefined;
				const onOffline = () => {
					if (!mounted.current || phaseRef.current !== "listening") return;
					emptyHintShown.current = true; // do not overwrite with the generic hint on end
					showNotice("warn", OFFLINE_NOTICE_TEXT);
				};
				window.addEventListener("offline", onOffline);
				try { if (typeof navigator !== "undefined" && navigator.onLine === false) onOffline(); } catch { /* ignore */ }
				return () => window.removeEventListener("offline", onOffline);
			}, [phase, showNotice]);

			// While listening, tick twice a second so the elapsed time in the status
			// row stays fresh (the character count follows the draft directly).
			useEffect(() => {
				if (phase !== "listening") return undefined;
				const timer = setInterval(() => { if (mounted.current) setClockTick((n) => (n + 1) % 1000000); }, 500);
				return () => clearInterval(timer);
			}, [phase]);

			// Optional start/end cue (sound setting, off by default).
			const cuePhase = useRef("idle");
			useEffect(() => {
				const prev = cuePhase.current;
				cuePhase.current = phase;
				if (phase === "listening" && prev !== "listening") playCue("start");
				else if (prev === "listening" && phase === "idle") playCue("end");
			}, [phase]);

			// After dictation ends: remember the text in the local history and, when
			// the draft gained text and nothing else claimed the mic (away-duplicate
			// notice, auto-send), offer a short 撤销 bar.
			useEffect(() => {
				if (phase !== "idle") return undefined;
				const before = startDraft.current || "";
				const timer = setTimeout(() => {
					if (!mounted.current || phaseRef.current !== "idle") return;
					const after = draftNow.current || "";
					if (after === before) return;
					const range = insertedRange(before, after);
					const addedText = range ? range.text : "";
					if (addedText.trim() !== "") rememberDictation(addedText);
					if (sentThisRound.current) return;
					if (noticeRef.current) return;
					const chars = range ? range.text.length : Math.max(0, after.length - before.length);
					if (chars <= 0) return;
					setUndoOffer({ before, after, chars });
					if (undoTimer.current) clearTimeout(undoTimer.current);
					undoTimer.current = setTimeout(() => { if (mounted.current) setUndoOffer(null); }, 12000);
				}, 400);
				return () => clearTimeout(timer);
			}, [phase, rememberDictation]);

			const stopPolling = useCallback(() => {
				if (pollTimer.current) clearTimeout(pollTimer.current);
				pollTimer.current = undefined;
			}, []);

			// WeType finishes on its own after a pause; when its window disappears
			// we fall back to idle. This is NOT an explicit DSH "done" — never auto-send.
			const watch = useCallback((attempt) => {
				if (pollTimer.current) clearTimeout(pollTimer.current);
				pollTimer.current = setTimeout(async () => {
					if (!mounted.current) return;
					if (phaseRef.current !== "listening") return;
					const state = await callHost({ op: "state" }, 4000);
					if (!mounted.current) return;
					if (state && state.ok && state.listening) {
						if (attempt < 600) watch(attempt + 1);
						return;
					}
					if (!state || state.ok !== true) {
						if (attempt < 2) {
							watch(attempt + 1);
							return;
						}
						stopPolling();
						setPhase("error");
						setMessage(T("读取微信输入法状态失败：") + ((state && (state.detail || state.error)) || T("宿主无响应")));
						return;
					}
					if (attempt < 2) {
						watch(attempt + 1);
						return;
					}
					stopPolling();
					setPhase("idle");
					setMessage("");
				}, attempt === 0 ? 400 : 800);
			}, [stopPolling]);

			useEffect(() => () => stopPolling(), [stopPolling]);

			// A failure stays readable in the tooltip for a few seconds, then the
			// button returns to its neutral look so it never looks stuck.
			useEffect(() => {
				if (phase !== "error") return undefined;
				const timer = setTimeout(() => {
					if (mounted.current) {
						setPhase("idle");
						setMessage("");
					}
				}, 6000);
				return () => clearTimeout(timer);
			}, [phase]);

			/**
			 * @param {"toggle"|"done"|"stop"} intent  "done" = the user clicked DSH's own
			 *   完成 button; only that path may auto-send. "toggle" = mic click or
			 *   shortcut; "stop" = the small stop square, ends without sending.
			 */
			const trigger = useCallback(async (intent) => {
				if (locked) return;
				if (phaseRef.current === "sending") return;
				// A click during the short auto-send delay cancels the send.
				if (phaseRef.current === "finishing") {
					clearAutoSend();
					setPhase("idle");
					setMessage("");
					return;
				}
				const wasListening = phaseRef.current === "listening";
				finishRequested.current = wasListening && intent === "done";
				// Capture the caret BEFORE anything else (the user may have moved it inside
				// the editor); when starting, ensure the composer has focus and the caret
				// the user last had (remembered across clicks elsewhere in the page).
				composerRef.current = composerEditor(sessionId);
				if (wasListening) {
					if (caretRef.current && composerRef.current) restoreCaret(composerRef.current, caretRef.current);
				} else {
					caretRef.current = prepareCaret(composerRef.current) || captureCaret(composerRef.current);
				}
				if (wasListening) setPhase("finishing");
				else setPhase("sending");
				setMessage("");
				const result = await callHost({ op: "trigger" }, 8000);
				if (!mounted.current) return;
				if (result && result.ok) {
					const listening = result.listening === true;
					if (listening) {
						startDraft.current = draftNow.current || "";
						if (!wasListening) {
							composerRef.current = composerEditor(sessionId);
							if (!caretRef.current) caretRef.current = captureCaret(composerRef.current);
							// Fresh dictation: forget the previous round-trip bookkeeping.
							awayRef.current = { left: false, seen: null, prefix: null, done: false };
							dictationStartedAt.current = Date.now();
							emptyHintShown.current = false;
							sentThisRound.current = false;
							if (undoTimer.current) clearTimeout(undoTimer.current);
							setUndoOffer(null);
						}
						setPhase("listening");
						setMessage(hostMeta.autoSend === true ? T("微信输入法正在听，说完点一下结束（点「完成」将自动发送）") : T("微信输入法正在听，说完点一下结束"));
						watch(0);
						return;
					}
					stopPolling();
					if (wasListening) {
						const explicit = finishRequested.current;
						finishRequested.current = false;
						setPhase("idle");
						setMessage("");
						maybeAutoSend(explicit);
						return;
					}
					setPhase("error");
					setMessage(T("已按快捷键，但没有看到微信输入法「语音输入」窗口：请到 微信输入法 → 设置 → 快捷键 → 语音输入 核对绑定，或到插件配置页点「自动探测」"));
					return;
				}
				if (result && result.code === "BUSY") {
					// Another host operation is still running (a hotkey probe or a trigger
					// from another pane): not an error worth showing in English. Return to
					// idle with a calm note; the empty-dictation bookkeeping is dropped so
					// the hint never overrides this one.
					dictationStartedAt.current = 0;
					setPhase("idle");
					setMessage("");
					showNotice("warn", T("正在处理中，请稍候"));
					return;
				}
				if (result && result.code === "SKIP") {
					setPhase("error");
					setMessage(T("前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点，或在配置页把前台守卫改为 list 并填入相应进程名"));
					return;
				}
				setPhase("error");
				setMessage(T("微信输入法语音输入未触发：{0}", (result && (result.detail || result.error)) || "未知原因"));
			}, [locked, sessionId, stopPolling, watch, maybeAutoSend, clearAutoSend, showNotice]);

			// Expose the composer mic to the global shortcut (Ctrl+Shift+D) while
			// mounted, so the shortcut starts dictation through the same caret guard
			// and state machine as a click.
			const toggleRef = useRef(undefined);
			toggleRef.current = () => { void trigger("toggle"); };
			useEffect(() => {
				const controller = {
					sessionId,
					isActive: () => phaseRef.current === "listening" || phaseRef.current === "sending" || phaseRef.current === "finishing",
					toggle: () => { if (toggleRef.current) toggleRef.current(); },
				};
				mainControllers.push(controller);
				return () => {
					const index = mainControllers.indexOf(controller);
					if (index >= 0) mainControllers.splice(index, 1);
				};
			}, [sessionId]);

			const title = phase === "listening" ? T("微信输入法正在听（点击结束）")
				: phase === "finishing" ? T("正在结束听写…")
					: phase === "sending" ? T("正在唤起微信输入法…")
						: phase === "error" ? message
							: T("语音输入（微信输入法）");

			// One bubble style for the transient notice and the error toast: icon,
			// message, close button, soft entrance.
			const bubble = (opts) => h("div", {
				key: opts.key,
				role: opts.role,
				"data-wetype-notice": opts.notice ? "notice" : undefined,
				className: "dsh-wetype-toast",
				style: {
					position: "absolute", bottom: "100%", right: 0, marginBottom: 8, zIndex: opts.zIndex || 61,
					display: "flex", alignItems: "flex-start", gap: 6,
					maxWidth: 360, width: "max-content", padding: "8px 10px", borderRadius: 10,
					background: TOKEN.base === "transparent" ? "#2a2a2b" : TOKEN.base,
					color: TOKEN.text, fontSize: 12, lineHeight: 1.5,
					border: "1px solid " + opts.border,
					boxShadow: "0 6px 20px rgba(0,0,0,.28)",
				},
			}, [
				h("span", { key: "icon", "aria-hidden": "true", style: { flex: "none", width: 14, textAlign: "center", color: opts.iconColor, fontWeight: 700 } }, opts.icon),
				h("span", { key: "txt", style: { minWidth: 0 } }, T(opts.text)),
				h("button", { key: "close", type: "button", className: "dsh-wetype-toast-close", "aria-label": T("关闭提示"), title: T("关闭"), onClick: opts.onClose }, "×"),
			]);

			// Transient, non-error note (window-switch repair, empty dictation hint).
			// Rendered above both the expanded row and the idle mic.
			const noticeNode = notice ? bubble({
				key: "notice",
				role: "status",
				notice: true,
				icon: notice.kind === "ok" ? "✓" : "!",
				iconColor: notice.kind === "ok" ? TOKEN.success : TOKEN.warn,
				border: notice.kind === "ok" ? TOKEN.success : TOKEN.warn,
				text: notice.text,
				onClose: () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); setNotice(null); },
			}) : null;

			// After a dictation that added text: "已插入 N 字 · 撤销" above the mic.
			// Hidden while a notice is showing so the two bubbles never overlap.
			const undoNode = undoOffer && !notice ? h("div", {
				key: "undo",
				role: "status",
				"data-wetype-undo": "offer",
				className: "dsh-wetype-toast",
				style: {
					position: "absolute", bottom: "100%", right: 0, marginBottom: 8, zIndex: 62,
					display: "flex", alignItems: "center", gap: 6, width: "max-content",
					padding: "6px 10px", borderRadius: 10,
					background: TOKEN.base === "transparent" ? "#2a2a2b" : TOKEN.base,
					color: TOKEN.text, fontSize: 12, lineHeight: 1.5,
					border: "1px solid " + TOKEN.border, boxShadow: "0 6px 20px rgba(0,0,0,.28)",
				},
			}, [
				h("span", { key: "t" }, T("已插入 {0} 字", undoOffer.chars)),
				h("button", { key: "undo", type: "button", className: "dsh-wetype-undo-btn", "data-wetype-undo-action": "undo", onClick: undoLastDictation }, T("撤销")),
			]) : null;

			// While listening: how many characters WeType has put into the draft and
			// how long this dictation has been running.
			const metrics = phase === "listening" ? (() => {
				const before = startDraft.current || "";
				const now = draftNow.current || "";
				let chars = 0;
				if (now !== before) {
					const range = insertedRange(before, now);
					chars = range ? range.text.length : Math.max(0, now.length - before.length);
				}
				const started = dictationStartedAt.current || 0;
				const seconds = started ? Math.max(0, Math.floor((Date.now() - started) / 1000)) : 0;
				return { chars, time: Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") };
			})() : null;

			if (expanded) {
				const listening = phase === "listening";
				return h("div", {
					"data-wetype-voice": phase,
					className: "dsh-wetype-row",
					style: { display: "flex", alignItems: "center", gap: 10, width: "100%", minWidth: 0, minHeight: 34, position: "relative" },
				}, [
					noticeNode,
					undoNode,
					h("button", {
						key: "stop",
						ref: stopRef,
						type: "button",
						className: ROUND_CLASS + " " + HOVER_CLASS,
						"aria-label": listening ? T("结束微信输入法语音输入") : T("正在结束…"),
						title: listening ? T("结束听写（不自动发送）") : T("正在结束…"),
						"data-wetype-control": "stop",
						disabled: !listening,
						onMouseDown: (event) => { event.preventDefault(); rowFocusedRef.current = false; },
						onFocus: () => { rowFocusedRef.current = true; },
						onBlur: (event) => { if (event && event.relatedTarget && !isPluginControl(event.relatedTarget)) rowFocusedRef.current = false; },
						onClick: () => { void trigger("stop"); },
						style: { width: 32, height: 32 },
					}, phase === "finishing" ? h(Spinner, { size: 14 }) : h(StopIcon, { size: 14 })),
					h("div", {
						key: "msg",
						style: {
							flex: "1 1 auto", minWidth: 0, display: "inline-flex", alignItems: "center", gap: 8,
							fontSize: 12, color: TOKEN.textSecondary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
						},
					}, [
						listening ? h("span", { key: "wave", className: "dsh-wetype-wave", "aria-hidden": "true" }, [0, 1, 2, 3].map((i) => h("span", { key: i }))) : null,
						h("span", { key: "text", role: "status", "aria-live": "polite", "aria-atomic": "true", style: { overflow: "hidden", textOverflow: "ellipsis" } }, T(message || T("微信输入法正在听…"))),
						metrics ? h("span", { key: "metrics", "data-wetype-metrics": "metrics", "aria-hidden": "true", style: { flex: "none", color: TOKEN.textSecondary, fontVariantNumeric: "tabular-nums" } }, T(T("已识别 {0} 字 · {1}"), metrics.chars, metrics.time)) : null,
					]),
					phase === "finishing" ? h("button", {
						key: "cancel",
						ref: cancelRef,
						type: "button",
						className: "dsh-wetype-pill " + HOVER_CLASS,
						"aria-label": T("取消自动发送"),
						title: T("取消本次自动发送（文字留在草稿）"),
						"data-wetype-control": "cancel",
						disabled: false,
						onMouseDown: (event) => { event.preventDefault(); rowFocusedRef.current = false; },
						onFocus: () => { rowFocusedRef.current = true; },
						onBlur: (event) => { if (event && event.relatedTarget && !isPluginControl(event.relatedTarget)) rowFocusedRef.current = false; },
						onClick: () => { void trigger("cancel"); },
					}, T("取消发送")) : h("button", {
						key: "done",
						ref: doneRef,
						type: "button",
						className: "dsh-wetype-pill " + HOVER_CLASS,
						"aria-label": T("完成听写"),
						title: hostMeta.autoSend === true ? T("完成听写并自动发送") : T("完成听写（文字留在草稿）"),
						"data-wetype-control": "done",
						disabled: !listening,
						onMouseDown: (event) => { event.preventDefault(); rowFocusedRef.current = false; },
						onFocus: () => { rowFocusedRef.current = true; },
						onBlur: (event) => { if (event && event.relatedTarget && !isPluginControl(event.relatedTarget)) rowFocusedRef.current = false; },
						onClick: () => { void trigger("done"); },
					}, T("完成")),
				]);
			}

			const color = phase === "error" ? TOKEN.error : "inherit";
			const style = {
				display: "inline-flex", alignItems: "center", justifyContent: "center",
				width: 28, height: 28, padding: 0, margin: 0, border: "none", borderRadius: 8,
				color, opacity: locked ? 0.45 : 1, cursor: locked ? "default" : "pointer",
				WebkitAppearance: "none",
			};
			const micClass = "dsh-wetype-mic " + HOVER_CLASS
				+ (cooling ? " dsh-wetype-cooling" : "")
				+ (phase === "listening" ? " dsh-wetype-mic-active" : "");

			return h("span", {
				style: { display: "inline-flex", alignItems: "center", position: "relative" },
				title,
				onMouseMove: warm,
			}, [
				noticeNode,
				undoNode,
				phase === "error" && message ? bubble({
					key: "toast",
					role: "alert",
					notice: false,
					icon: "!",
					iconColor: TOKEN.error,
					border: TOKEN.strongBorder,
					text: message,
					zIndex: 60,
					onClose: () => { setMessage(""); setPhase("idle"); },
				}) : null,
				h("button", {
					key: "mic",
					ref: micRef,
					type: "button",
					className: micClass,
					"aria-label": title,
					"data-wetype-voice": phase,
					disabled: locked || phase === "sending",
					style,
					onMouseDown: (event) => { event.preventDefault(); micFocusedRef.current = false; },
					onFocus: () => { micFocusedRef.current = true; rowFocusedRef.current = false; },
					onBlur: (event) => { if (event && event.relatedTarget) micFocusedRef.current = false; },
					onClick: () => { void trigger("toggle"); },
					onContextMenu: (event) => {
						event.preventDefault();
						try { openPluginConfig(); } catch { /* navigation is optional */ }
					},
				}, phase === "sending" ? h(Spinner, { size: 15 }) : h(MicIcon, { size: 18 })),
			]);
		}

		/**
		 * Microphone for the ask-user question card's answer field ("其他" / free-text
		 * answer). While a question is pending the normal composer bar is replaced by
		 * the question card, so our composer mic is hidden; this component portals a
		 * small mic into the card's textarea. It never auto-sends — the question's own
		 * 提交/下一步 button decides what happens with the answer.
		 */
		function QuestionVoiceMic() {
			useLocale();
			const [target, setTarget] = useState(null);
			const [phase, setPhase] = useState("idle"); // idle | sending | listening | finishing | error
			const [message, setMessage] = useState("");
			const [toastPos, setToastPos] = useState(null);
			const targetRef = useRef(null);
			const textareaRef = useRef(null);
			const caretRef = useRef(null);
			const phaseRef = useRef("idle");
			phaseRef.current = phase;
			const mounted = useRef(true);
			const pollTimer = useRef(undefined);
			const buttonRef = useRef(null);
			const toggleRef = useRef(undefined);
			// Keep focus + caret in the question textarea while dictating (same reason
			// as the composer guard: a blurred target makes WeType buffer and dump text).
			// The guard re-binds whenever the target textarea element changes.
			useCaretGuard(phase === "listening" || phase === "finishing", textareaRef, caretRef, target ? target.textarea : null);

			const stopPolling = useCallback(() => {
				if (pollTimer.current) clearTimeout(pollTimer.current);
				pollTimer.current = undefined;
			}, []);

			// Track the current question answer textarea; attach a marker class so CSS
			// reserves room for the mic and positions it inside the field. The
			// MutationObserver only watches the neighbourhood of a live target (no
			// permanent document-wide observer); a 700ms interval still catches a card
			// that appears while nothing is being observed.
			useEffect(() => {
				let active = true;
				let scheduled = undefined;
				let observer = null;
				let observedRoot = null;
				const disconnectObserver = () => {
					try { if (observer) observer.disconnect(); } catch { /* ignore */ }
					observer = null;
					observedRoot = null;
				};
				const bindObserver = () => {
					const current = targetRef.current;
					if (!current || !current.field) { disconnectObserver(); return; }
					if (typeof MutationObserver !== "function") return;
					const root = current.field.parentElement || current.field;
					if (observer && observedRoot === root) return;
					disconnectObserver();
					try {
						observer = new MutationObserver(schedule);
						observer.observe(root, { childList: true, subtree: true });
						observedRoot = root;
					} catch { disconnectObserver(); }
				};
				const resetDictation = () => {
					// The answer field disappeared (or was replaced) while WeType was still
					// dictating into it: ask the host to stop so it does not keep a stuck
					// listening session behind a field that no longer exists. Fire and
					// forget — the target is gone, so there is nothing to wait for.
					if (phaseRef.current === "listening" || phaseRef.current === "finishing") {
						void callHost({ op: "stop" }, 4000);
					}
					if (pollTimer.current) clearTimeout(pollTimer.current);
					pollTimer.current = undefined;
					caretRef.current = null;
					phaseRef.current = "idle";
					setPhase("idle");
					setMessage("");
					setToastPos(null);
				};
				const sync = () => {
					if (!active) return;
					const found = questionField();
					const prev = targetRef.current;
					if (prev && prev.textarea === (found && found.textarea)) { bindObserver(); return; }
					if (prev && prev.field) { try { prev.field.classList.remove("dsh-wetype-answer-field"); } catch { /* gone */ } }
					if (found && found.field) { try { found.field.classList.add("dsh-wetype-answer-field"); } catch { /* gone */ } }
					targetRef.current = found;
					textareaRef.current = found ? found.textarea : null;
					// The card went away or was swapped for another textarea mid-dictation:
					// tell the host to stop, stop polling, drop the caret and return to idle
					// instead of polling on.
					if (prev) resetDictation();
					setTarget(found);
					bindObserver();
				};
				// DOM mutations can be frequent (streaming text); coalesce them.
				const schedule = () => {
					if (scheduled !== undefined) return;
					scheduled = setTimeout(() => { scheduled = undefined; sync(); }, 120);
				};
				sync();
				const interval = setInterval(sync, 700);
				return () => {
					active = false;
					if (scheduled !== undefined) clearTimeout(scheduled);
					disconnectObserver();
					clearInterval(interval);
					const prev = targetRef.current;
					if (prev && prev.field) { try { prev.field.classList.remove("dsh-wetype-answer-field"); } catch { /* ignore */ } }
					targetRef.current = null;
				};
			}, []);

			useEffect(() => {
				mounted.current = true;
				return () => {
					mounted.current = false;
					if (pollTimer.current) clearTimeout(pollTimer.current);
				};
			}, []);

			const watch = useCallback((attempt) => {
				if (pollTimer.current) clearTimeout(pollTimer.current);
				pollTimer.current = setTimeout(async () => {
					if (!mounted.current) return;
					if (phaseRef.current !== "listening") return;
					const state = await callHost({ op: "state" }, 4000);
					if (!mounted.current) return;
					if (state && state.ok && state.listening) {
						if (attempt < 600) watch(attempt + 1);
						return;
					}
					if (!state || state.ok !== true) {
						if (attempt < 2) {
							watch(attempt + 1);
							return;
						}
						stopPolling();
						setPhase("error");
						setMessage(T("读取微信输入法状态失败：") + ((state && (state.detail || state.error)) || T("宿主无响应")));
						return;
					}
					if (attempt < 2) {
						watch(attempt + 1);
						return;
					}
					stopPolling();
					setPhase("idle");
					setMessage("");
				}, attempt === 0 ? 400 : 800);
			}, [stopPolling]);

			const toggle = useCallback(async () => {
				const found = targetRef.current;
				if (!found) return;
				if (phaseRef.current === "sending") return;
				if (phaseRef.current === "finishing") {
					stopPolling();
					setPhase("idle");
					setMessage("");
					return;
				}
				const wasListening = phaseRef.current === "listening";
				if (wasListening) setPhase("finishing");
				else setPhase("sending");
				setMessage("");
				setToastPos(null);
				// WeType types into the focused control: put the caret in the question textarea.
				if (wasListening) {
					if (caretRef.current) restoreCaret(found.textarea, caretRef.current);
				} else {
					caretRef.current = prepareCaret(found.textarea) || captureCaret(found.textarea);
				}
				const result = await callHost({ op: "trigger" }, 8000);
				if (!mounted.current) return;
				if (result && result.ok) {
					if (result.listening === true) {
						setPhase("listening");
						watch(0);
						return;
					}
					stopPolling();
					if (wasListening) {
						setPhase("idle");
						setMessage("");
						return;
					}
					setPhase("error");
					setMessage(T("已按快捷键，但没有看到微信输入法「语音输入」窗口：请到 微信输入法 → 设置 → 快捷键 → 语音输入 核对绑定，或到插件配置页点「自动探测」"));
					return;
				}
				if (result && result.code === "BUSY") {
					// Another host operation is in flight: back to idle quietly instead of
					// surfacing the host's English error text in a toast.
					setPhase("idle");
					setMessage("");
					setToastPos(null);
					return;
				}
				setPhase("error");
				if (result && result.code === "SKIP") setMessage(T("前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点"));
				else setMessage(T("微信输入法语音输入未触发：{0}", (result && (result.detail || result.error)) || "未知原因"));
			}, [stopPolling, watch]);

			toggleRef.current = toggle;

			// Expose the controller to the global shortcut (Ctrl+Shift+D) while mounted.
			useEffect(() => {
				const controller = {
					isActive: () => targetRef.current !== null,
					toggle: () => { if (toggleRef.current) void toggleRef.current(); },
				};
				questionController = controller;
				return () => { if (questionController === controller) questionController = null; };
			}, []);

			// Error: show a floating bubble near the mic for a few seconds, then recover.
			useEffect(() => {
				if (phase !== "error") return undefined;
				try {
					const rect = buttonRef.current && buttonRef.current.getBoundingClientRect
						? buttonRef.current.getBoundingClientRect() : null;
					if (rect) {
						const width = 320;
						const left = Math.max(8, Math.min(rect.right - width, (window.innerWidth || 1024) - width - 8));
						setToastPos({ left, top: Math.min(rect.bottom + 8, (window.innerHeight || 768) - 110) });
					}
				} catch { /* position is best effort */ }
				const timer = setTimeout(() => {
					if (mounted.current) { setPhase("idle"); setMessage(""); setToastPos(null); }
				}, 6000);
				return () => clearTimeout(timer);
			}, [phase]);

			if (!target || !createPortal) return null;

			const listening = phase === "listening";
			const title = listening ? T("微信输入法正在听（点击结束）")
				: phase === "sending" ? T("正在唤起微信输入法…")
					: phase === "finishing" ? T("正在结束听写…")
						: phase === "error" ? message
							: T("语音输入（微信输入法）");
			const button = h("button", {
				key: "answer-mic",
				ref: buttonRef,
				type: "button",
				className: "dsh-wetype-answer-mic dsh-wetype-mic" + (listening ? " dsh-wetype-mic-active" : ""),
				"aria-label": title,
				title,
				"data-wetype-question-mic": phase,
				disabled: phase === "sending",
				style: { color: phase === "error" ? TOKEN.error : undefined },
				onMouseDown: (event) => { event.preventDefault(); },
				onClick: (event) => { event.preventDefault(); event.stopPropagation(); void toggle(); },
				onContextMenu: (event) => { event.preventDefault(); try { openPluginConfig(); } catch { /* optional */ } },
			}, phase === "sending" ? h(Spinner, { size: 14 }) : h(MicIcon, { size: 16 }));

			const toast = phase === "error" && message ? createPortal(h("div", {
				key: "answer-toast",
				role: "alert",
				style: {
					position: "fixed", left: (toastPos ? toastPos.left : 16) + "px", top: (toastPos ? toastPos.top : 16) + "px",
					zIndex: 9999, maxWidth: 320, width: "max-content", padding: "8px 10px", borderRadius: 10,
					background: TOKEN.base === "transparent" ? "#2a2a2b" : TOKEN.base, color: TOKEN.text, fontSize: 12, lineHeight: 1.5,
					border: "1px solid " + TOKEN.strongBorder, boxShadow: "0 6px 20px rgba(0,0,0,.28)",
				},
			}, message), document.body) : null;

			return h(Fragment, null, createPortal(button, target.field), toast);
		}

		// ---------------------------------------------------------------------
		// Plugin details configuration page (插件 → 已安装 → 微信输入法语音 → 配置)
		// ---------------------------------------------------------------------
		const CONFIG_SLOT = "plugins.row.config";
		const CONFIG_KEY = "@luoshuizhiwei/dsh-wetype-voice#wetype-voice";

		const CODE_TO_KEY = {
			Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]",
			Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
		};

		/** Map a KeyboardEvent to the key name the host's scancode table uses. */
		function mainKeyOf(event) {
			const code = typeof event.code === "string" ? event.code : "";
			if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
			if (/^Digit\d$/.test(code)) return code.slice(5);
			if (/^F([1-9]|1[0-2])$/.test(code)) return code.toLowerCase();
			if (code === "Space") return "space";
			if (code === "Enter" || code === "NumpadEnter") return "enter";
			if (code === "Escape") return "esc";
			if (code === "Tab") return "tab";
			if (code === "Backspace") return "backspace";
			if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];
			return null;
		}

		const SPLIT_LIST = (value) => String(value || "")
			.split(/[,;\s]+/)
			.map((item) => item.trim())
			.filter((item) => item !== "");

		const FIELD_STYLE = { display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 };
		const LABEL_STYLE = { fontSize: 12, fontWeight: 600, color: TOKEN.textSecondary };
		const INPUT_STYLE = {
			width: "100%", boxSizing: "border-box", padding: "7px 10px", fontSize: 13, fontFamily: "inherit",
			color: TOKEN.text, background: TOKEN.surface, border: "1px solid " + TOKEN.border, borderRadius: 8, outline: "none",
		};
		const HINT_STYLE = { fontSize: 11, lineHeight: 1.5, color: TOKEN.textSecondary };
		const BUTTON_STYLE = {
			padding: "6px 12px", fontSize: 12, fontFamily: "inherit", borderRadius: 8,
			border: "1px solid " + TOKEN.border, background: "transparent", color: TOKEN.text, cursor: "pointer",
		};
		const PRIMARY_BUTTON_STYLE = {
			...BUTTON_STYLE, border: "1px solid transparent", background: TOKEN.accentFill, color: TOKEN.onAccent, fontWeight: 600,
		};

		function Note(props) {
			const note = props.note;
			if (!note) return null;
			const color = note.kind === "error" ? TOKEN.error : note.kind === "warn" ? TOKEN.warn : TOKEN.success;
			return h("div", {
				style: { fontSize: 12, lineHeight: 1.6, marginBottom: 12, color },
				role: note.kind === "error" ? "alert" : "status",
			}, T(note.text));
		}

		/**
		 * Config form for the plugin panel: hotkey capture, injection mode, process
		 * guard, lead delay, plus "test" and "detect my WeType hotkey" actions.
		 */
		function WeTypeConfigForm(props) {
			useLocale();
			const view = props && props.view;
			const [loaded, setLoaded] = useState(false);
			const [version, setVersion] = useState("");
			const [verified, setVerified] = useState(null);
			const [versionChanged, setVersionChanged] = useState(false);
			const [configWarnings, setConfigWarnings] = useState([]);
			const [draft, setDraft] = useState({ hotkey: "lctrl+f1", injectMode: "scan", guard: "auto", allowProcesses: "", leadMs: 60, autoSend: false, autoSendDelayMs: 600, awayDup: "fix", sound: false, history: true });
			const [busy, setBusy] = useState("");
			const [note, setNote] = useState(null);
			const [capturing, setCapturing] = useState(false);
			const [historyEntries, setHistoryEntries] = useState([]);
			const [historyNote, setHistoryNote] = useState("");
			const sides = useRef({ ctrl: "ctrl", alt: "alt", shift: "shift", meta: "win" });
			const mounted = useRef(true);

			useEffect(() => () => { mounted.current = false; }, []);

			const applyStatus = useCallback((status) => {
				if (!status || status.ok !== true) return;
				setLoaded(true);
				setVersion(status.weType && status.weType.version ? status.weType.version : "");
				setVerified(status.verified || null);
				setVersionChanged(status.versionChanged === true);
				setConfigWarnings(Array.isArray(status.configWarnings) ? status.configWarnings.filter((item) => typeof item === "string" && item !== "") : []);
				setDraft({
					hotkey: status.hotkey || "lctrl+f1",
					injectMode: status.injectMode || "scan",
					guard: status.guard || "auto",
					allowProcesses: Array.isArray(status.allowProcesses) ? status.allowProcesses.join(", ") : "",
					leadMs: typeof status.leadMs === "number" ? status.leadMs : 60,
					autoSend: status.autoSend === true,
					autoSendDelayMs: typeof status.autoSendDelayMs === "number" ? status.autoSendDelayMs : 600,
					awayDup: status.awayDup === "warn" || status.awayDup === "off" ? status.awayDup : "fix",
					sound: status.sound === true,
					history: status.history !== false,
				});
			}, []);

			const load = useCallback(async () => {
				applyStatus(await refreshHostMeta());
				const hist = await callHost({ op: "history" }, 5000);
				if (mounted.current && hist && hist.ok && Array.isArray(hist.entries)) setHistoryEntries(hist.entries);
			}, [applyStatus]);

			useEffect(() => { load(); }, [load]);

			// Capture phase on window so the browser's own shortcut does not fire.
			useEffect(() => {
				if (!capturing) return undefined;
				const onKeyDown = (event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						setCapturing(false);
						return undefined;
					}
					if (event.key === "Alt" || event.key === "Control" || event.key === "Shift" || event.key === "Meta") {
						const side = event.location === 2 ? "r" : "l";
						if (event.key === "Alt") sides.current.alt = side === "r" ? "ralt" : "lalt";
						if (event.key === "Control") sides.current.ctrl = side === "r" ? "rctrl" : "lctrl";
						if (event.key === "Shift") sides.current.shift = side === "r" ? "rshift" : "lshift";
						if (event.key === "Meta") sides.current.meta = side === "r" ? "rwin" : "lwin";
						event.preventDefault();
						return undefined;
					}
					const main = mainKeyOf(event);
					if (!main) {
						event.preventDefault();
						setNote({ kind: "warn", text: T("这个键（{0}）不在可注入的键表里，换一个", event.code || event.key) });
						return undefined;
					}
					event.preventDefault();
					event.stopPropagation();
					const parts = [];
					if (event.ctrlKey) parts.push(sides.current.ctrl);
					if (event.altKey) parts.push(sides.current.alt);
					if (event.shiftKey) parts.push(sides.current.shift);
					if (event.metaKey) parts.push(sides.current.meta);
					if (parts.length === 0) {
						setNote({ kind: "warn", text: T("微信输入法只接受带修饰键的组合，按住 Ctrl / Alt / Shift / Win 再按主键") });
						return undefined;
					}
					const spec = parts.concat(main).join("+");
					setDraft((current) => ({ ...current, hotkey: spec }));
					setCapturing(false);
					setNote({ kind: "ok", text: T("已录入 {0} —— 点「保存」才生效", spec) });
					return undefined;
				};
				window.addEventListener("keydown", onKeyDown, true);
				return () => window.removeEventListener("keydown", onKeyDown, true);
			}, [capturing]);

			const save = useCallback(async () => {
				setBusy("save");
				const result = await callHost({
					op: "save",
					hotkey: draft.hotkey,
					injectMode: draft.injectMode,
					guard: draft.guard,
					allowProcesses: SPLIT_LIST(draft.allowProcesses),
					leadMs: Number(draft.leadMs) || 0,
					autoSend: draft.autoSend === true,
					autoSendDelayMs: Math.max(0, Math.min(3000, Number(draft.autoSendDelayMs) || 0)),
					awayDup: draft.awayDup === "warn" || draft.awayDup === "off" ? draft.awayDup : "fix",
					sound: draft.sound === true,
					history: draft.history !== false,
				}, 8000);
				if (!mounted.current) return;
				setBusy("");
				if (result && result.ok) {
					applyStatus({ ...result.settings, ok: true, weType: { version }, verified: { version, hotkey: result.settings.hotkey }, versionChanged: false });
					await refreshHostMeta();
					setNote({ kind: "ok", text: T("已保存，下一次点麦克风就按新配置发键") });
					return;
				}
				setNote({ kind: "error", text: T("保存失败：{0}", (result && (result.error || result.detail)) || "未知原因") });
			}, [applyStatus, draft, version]);

			const detect = useCallback(async () => {
				setBusy("detect");
				setNote({ kind: "ok", text: T("正在逐个试候选快捷键，别动键盘…") });
				const result = await callHost({ op: "detect", persist: true }, 60000);
				if (!mounted.current) return;
				setBusy("");
				if (result && result.ok) {
					setDraft((current) => ({ ...current, hotkey: result.hotkey }));
					setNote({ kind: "ok", text: T("探测到微信输入法的语音快捷键是 {0}，已保存", result.hotkey) });
					return;
				}
				const tried = result && Array.isArray(result.tried)
					? result.tried.map((item) => `${item.hotkey}:${item.result === "miss" ? "没反应" : item.result}`).join("，")
					: "";
				setNote({
					kind: "error",
					text: T("没试出来。{0}{1}{2}", (result && (result.detail || result.error)) || "", result && result.tried && result.tried[0] && result.tried[0].result === "SKIP" ? "（前台不是 DSH 窗口，先把 DSH 切到前台）" : "", tried ? ` 试过：${tried}` : ""),
				});
			}, []);

			const test = useCallback(async () => {
				setBusy("test");
				const result = await callHost({ op: "trigger" }, 12000);
				if (!mounted.current) return;
				setBusy("");
				if (result && result.ok) {
					if (result.listening === true) {
						setNote({ kind: "ok", text: T("已触发 {0}，微信输入法正在听（再点一次「试一次」可结束）", draft.hotkey) });
						return;
					}
					setNote({ kind: "error", text: T("已发送 {0}，但没有看到微信输入法语音窗——请确认快捷键与微信输入法 → 设置 → 快捷键 → 语音输入 一致", draft.hotkey) });
					return;
				}
				setNote({ kind: "error", text: T("发送失败：{0}", (result && (result.detail || result.error)) || "未知原因") });
			}, [draft.hotkey]);

			if (view === "summary") {
				return h("span", { style: HINT_STYLE }, T("微信输入法语音：热键 / 注入方式 / 守卫"));
			}

			const field = (key, label, control, hint) => h("div", { key, style: FIELD_STYLE }, [
				h("label", { key: "label", style: LABEL_STYLE }, label),
				control,
				hint ? h("span", { key: "hint", style: HINT_STYLE }, hint) : null,
			]);

			const onChange = (key) => (event) => {
				const value = event.target.value;
				setDraft((current) => ({ ...current, [key]: value }));
			};

			// Reorganised page helpers: section heading, checkbox row, status chip.
			const section = (key, title) => h("div", { key, style: { fontSize: 12, fontWeight: 700, color: TOKEN.textSecondary, margin: "16px 0 10px", paddingTop: 10, borderTop: "1px solid " + TOKEN.border } }, title);
			const checkRow = (key, id, checked, label, hint, onToggle) => h("div", { key, style: { ...FIELD_STYLE, flexDirection: "row", alignItems: "flex-start", gap: 8 } }, [
				h("input", { key: "check", id, type: "checkbox", checked, onChange: (event) => onToggle(event.target.checked === true), style: { marginTop: 2, flex: "none" } }),
				h("div", { key: "txt", style: { display: "flex", flexDirection: "column", gap: 2 } }, [
					h("label", { key: "l", htmlFor: id, style: { fontSize: 13, color: TOKEN.text, cursor: "pointer" } }, label),
					h("span", { key: "h", style: HINT_STYLE }, hint),
				]),
			]);
			const chip = (key, text, tone) => h("span", { key, style: { fontSize: 11, padding: "2px 8px", borderRadius: 999, border: "1px solid " + (tone === "warn" ? TOKEN.warn : tone === "ok" ? TOKEN.success : TOKEN.border), color: tone === "warn" ? TOKEN.warn : tone === "ok" ? TOKEN.success : TOKEN.textSecondary, whiteSpace: "nowrap" } }, text);

			const copyHistory = async (text) => {
				try {
					if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
						await navigator.clipboard.writeText(text);
						setHistoryNote(T("已复制到剪贴板"));
					} else {
						setHistoryNote(T("当前环境不能访问剪贴板，请手动选中文字复制"));
					}
				} catch (error) {
					setHistoryNote(T("复制失败：") + String(error && error.message ? error.message : error));
				}
			};
			const clearHistory = async () => {
				const result = await callHost({ op: "historyClear" }, 5000);
				if (result && result.ok) {
					setHistoryEntries([]);
					setHistoryNote(T("听写记录已清空"));
				} else {
					setHistoryNote(T("清空失败：") + ((result && result.error) || T("未知原因")));
				}
			};

			return h("div", { style: { display: "flex", flexDirection: "column" }, "data-wetype-config": "page" }, [
				h("div", { key: "head", style: { display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 } }, [
					h("strong", { key: "t", style: { fontSize: 13 } }, T("微信输入法语音")),
					h("span", { key: "v", style: HINT_STYLE }, version ? T("微信输入法 {0}", version) : T("未检测到微信输入法")),
				]),

				h("div", { key: "summary", style: { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 } }, [
					chip("c-ver", version ? T("微信输入法 {0}", version) : T("未检测到微信输入法"), version ? "ok" : "warn"),
					chip("c-key", T("快捷键 {0}", draft.hotkey)),
					chip("c-auto", draft.autoSend === true ? T("自动发送 开") : T("自动发送 关")),
					chip("c-sound", draft.sound === true ? T("提示音 开") : T("提示音 关")),
				]),

				versionChanged && verified && verified.version ? h("div", {
					key: "version-changed",
					role: "status",
					style: {
						marginBottom: 12, padding: "8px 10px", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
						border: "1px solid " + TOKEN.warn, color: TOKEN.warn,
					},
				}, T("微信输入法已从 {0} 升级到 {1}。如果点麦克风没有反应，请核对「语音快捷键」或点下面的「自动探测快捷键」；保存或探测成功后会清除此提示。", verified.version, version)) : null,

				configWarnings.length > 0 ? h("div", {
					key: "config-warnings",
					role: "status",
					"data-wetype-config-warnings": "warnings",
					style: {
						marginBottom: 12, padding: "8px 10px", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
						border: "1px solid " + TOKEN.warn, color: TOKEN.warn,
					},
				}, T("配置有警告：{0}", configWarnings.join("；"))) : null,

				section("sec-basic", T("基础")),
				field(
					"hotkey",
					T("语音快捷键"),
					h("div", { key: "hotkey-row", style: { display: "flex", gap: 8 } }, [
						h("input", {
							key: "input", style: { ...INPUT_STYLE, flex: 1, fontFamily: "ui-monospace, monospace" },
							value: draft.hotkey, onChange: onChange("hotkey"), spellCheck: false, "aria-label": T("语音快捷键"),
						}),
						h("button", {
							key: "capture", type: "button",
							style: capturing ? { ...BUTTON_STYLE, color: TOKEN.accent, borderColor: "currentColor" } : BUTTON_STYLE,
							onClick: () => { setNote(null); setCapturing((value) => !value); },
						}, capturing ? T("按下组合键…（Esc 取消）") : T("录入")),
					]),
					T("要和微信输入法「启动语音输入」完全一致（本机 3.0.4.27 实测为 lctrl+f1；新版默认 ctrl+win）。不确定就点下面的「自动探测」，或点「录入」按下实际快捷键。"),
				),

				section("sec-dict", T("听写体验")),
				checkRow("auto-send", "dsh-wetype-auto-send", draft.autoSend === true, T("说完自动发送（默认关）"), T("开启后，只有点 DSH 听写状态行上的「完成」按钮、且草稿比开始前多了文字时才会自动提交发送；点微信输入法自己的「完成」、静音自动收尾或再点麦克风结束，都只把文字留在草稿里，不会发送。"), (checked) => setDraft((current) => ({ ...current, autoSend: checked }))),

				draft.autoSend === true ? field(
					"auto-send-delay",
					T("自动发送延迟（毫秒）"),
					h("input", {
						key: "delay", style: { ...INPUT_STYLE, maxWidth: 120 }, type: "number", min: 0, max: 3000,
						value: draft.autoSendDelayMs, onChange: onChange("autoSendDelayMs"), "aria-label": T("自动发送延迟"),
					}),
					T("结束后等这么久再发送（0–3000，默认 600）；期间点麦克风可取消本次发送。只有点 DSH 的「完成」按钮才会触发自动发送。"),
				) : null,

				field(
					"away-dup",
					T("切到别的软件窗口再回来后出现重复文字时"),
					h("select", { key: "away-dup-mode", style: INPUT_STYLE, value: draft.awayDup, onChange: onChange("awayDup"), "aria-label": T("切屏重复处理") }, [
						h("option", { key: "fix", value: "fix" }, T("自动去掉重复的一份（默认）")),
						h("option", { key: "warn", value: "warn" }, T("只提示，不改草稿")),
						h("option", { key: "off", value: "off" }, T("不处理")),
					]),
					T("听写中切到别的软件窗口再回来时，微信输入法有时会把切走前已经上屏的开头又写一遍。选「自动去掉」：只在文字刚好重复、且确实切过窗口时，删掉多出来的那一份并在麦克风上方提示；选「只提示」：草稿原样保留，只提醒你手动删。没切过窗口不会触发。"),
				),

				checkRow("sound", "dsh-wetype-sound", draft.sound === true, T("开始 / 结束播放轻提示音（默认关）"), T("开始听写和结束时各响一声很轻的提示音，不用一直盯着屏幕；只在 DSH 里播放，不需要麦克风权限。"), (checked) => setDraft((current) => ({ ...current, sound: checked }))),

				checkRow("history", "dsh-wetype-history", draft.history !== false, T("保存最近听写记录（仅本机）"), T("最近 20 条听写文字保存在这台电脑的 wetype-voice-history.json 里，不会上传；可以在下面复制或清空。"), (checked) => setDraft((current) => ({ ...current, history: checked }))),

				h("details", { key: "advanced", style: { marginBottom: 4 } }, [
					h("summary", { key: "sum", style: { cursor: "pointer", fontSize: 12, fontWeight: 700, color: TOKEN.textSecondary, margin: "16px 0 10px", paddingTop: 10, borderTop: "1px solid " + TOKEN.border } }, T("高级设置（注入方式、前台守卫、预热延时）")),
					field(
						"mode",
						T("注入方式"),
						h("select", { key: "mode", style: INPUT_STYLE, value: draft.injectMode, onChange: onChange("injectMode"), "aria-label": T("注入方式") }, [
							h("option", { key: "scan", value: "scan" }, T("scan（扫描码，默认，最接近物理按键）")),
							h("option", { key: "vk", value: "vk" }, T("vk（虚拟键码）")),
						]),
						T("scan 能区分左右修饰键，微信输入法认这个；识别不到时再试 vk。"),
					),
					field(
						"guard",
						T("前台守卫"),
						h("select", { key: "guard", style: INPUT_STYLE, value: draft.guard, onChange: onChange("guard"), "aria-label": T("前台守卫") }, [
							h("option", { key: "auto", value: "auto" }, T("auto（只在本应用窗口前台时发键）")),
							h("option", { key: "list", value: "list" }, T("list（只允许下面列出的进程）")),
							h("option", { key: "any", value: "any" }, T("any（不检查）")),
						]),
						T("防止把语音快捷键打进别的窗口。"),
					),
					field(
						"allow",
						T("允许的进程（guard = list 时生效）"),
						h("input", {
							key: "allow", style: INPUT_STYLE, value: draft.allowProcesses, onChange: onChange("allowProcesses"),
							placeholder: "chrome.exe, msedge.exe", spellCheck: false, "aria-label": T("允许的进程"),
						}),
						T("用浏览器打开 DSH Web 时可以填浏览器进程名，逗号分隔。"),
					),
					field(
						"lead",
						T("预热延时（毫秒）"),
						h("input", {
							key: "lead", style: { ...INPUT_STYLE, maxWidth: 120 }, type: "number", min: 0, max: 2000,
							value: draft.leadMs, onChange: onChange("leadMs"), "aria-label": T("预热延时"),
						}),
						T("按键前等一小会儿，给焦点切换留时间，默认 60。"),
					),
				]),

				section("sec-history", T("最近听写（仅本机）")),
				h("div", { key: "history", "data-wetype-history": "list", style: { display: "flex", flexDirection: "column", gap: 8, marginBottom: 8 } }, historyEntries.length === 0
					? [h("span", { key: "empty", style: HINT_STYLE }, draft.history === false ? T("听写记录已关闭。") : T("还没有记录。"))]
					: historyEntries.slice(0, 10).map((entry, index) => h("div", { key: "h-" + index, "data-wetype-history-entry": "entry", style: { display: "flex", alignItems: "flex-start", gap: 8, padding: "6px 8px", borderRadius: 8, background: TOKEN.surface, border: "1px solid " + TOKEN.border } }, [
						h("span", { key: "txt", style: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.6, color: TOKEN.text, wordBreak: "break-word", whiteSpace: "pre-wrap", maxHeight: 66, overflow: "hidden" } }, entry.text.length > 90 ? entry.text.slice(0, 90) + "…" : entry.text),
						h("button", { key: "copy", type: "button", style: BUTTON_STYLE, onClick: () => { void copyHistory(entry.text); } }, T("复制")),
					]))),
				historyEntries.length > 0 ? h("div", { key: "history-actions", style: { display: "flex", gap: 8, marginBottom: 12, alignItems: "center" } }, [
					h("button", { key: "clear", type: "button", style: BUTTON_STYLE, onClick: () => { void clearHistory(); } }, T("清空听写记录")),
					historyNote ? h("span", { key: "hn", style: HINT_STYLE, role: "status" }, historyNote) : null,
				]) : (historyNote ? h("span", { key: "hn", style: { ...HINT_STYLE, marginBottom: 12 }, role: "status" }, historyNote) : null),

				h("div", { key: "shortcut-hint", style: { ...HINT_STYLE, marginBottom: 12 } }, hostMeta.shortcut === "registered"
					? T("快捷键 Ctrl+Shift+D：在 DSH 前台按一下开始听写，再按一下结束（可在 DSH 设置 → 快捷键 里改）。")
					: hostMeta.shortcut === "conflict"
						? T("快捷键 Ctrl+Shift+D 未注册（可能与其他快捷键冲突）：{0}。麦克风按钮不受影响。", hostMeta.shortcutError || "未知原因")
						: hostMeta.shortcut === "missing"
							? T("当前版本没有可用的快捷键服务，只能点麦克风按钮。")
							: T("快捷键 Ctrl+Shift+D 注册中…")),

				h(Note, { key: "note", note }),

				h("div", { key: "actions", style: { display: "flex", gap: 8, flexWrap: "wrap" } }, [
					h("button", { key: "save", type: "button", style: busy ? { ...PRIMARY_BUTTON_STYLE, opacity: 0.6 } : PRIMARY_BUTTON_STYLE, disabled: busy !== "", onClick: save }, busy === "save" ? T("保存中…") : T("保存")),
					h("button", { key: "detect", type: "button", style: BUTTON_STYLE, disabled: busy !== "", onClick: detect }, busy === "detect" ? T("探测中…") : T("自动探测快捷键")),
					h("button", { key: "test", type: "button", style: BUTTON_STYLE, disabled: busy !== "", onClick: test }, busy === "test" ? T("发送中…") : T("试一次")),
					h("button", { key: "reset", type: "button", style: BUTTON_STYLE, disabled: busy !== "", onClick: () => {
						setDraft({ hotkey: "lctrl+f1", injectMode: "scan", guard: "auto", allowProcesses: "", leadMs: 60, autoSend: false, autoSendDelayMs: 600, awayDup: "fix", sound: false, history: true });
						setNote({ kind: "ok", text: T("已恢复默认值 —— 点「保存」才生效") });
					} }, T("恢复默认")),
				]),

				loaded ? null : h("div", { key: "loading", style: { ...HINT_STYLE, marginTop: 10 } }, T("读取配置中…")),
			]);
		}

		/**
		 * Optional global shortcut: Ctrl+Shift+D toggles WeType dictation while
		 * DSH is in front. Uses the official shortcuts service through ctx.get;
		 * a missing service or a conflicting default is silently skipped, so the
		 * plugin still works with the microphone button alone.
		 */
		function registerDictateShortcut(ctx) {
			let shortcuts;
			try { shortcuts = typeof ctx.get === "function" ? ctx.get("shortcuts") : undefined; } catch { shortcuts = undefined; }
			if (!shortcuts || typeof shortcuts.register !== "function") {
				hostMeta.shortcut = "missing";
				return () => {};
			}
			const binding = { code: "KeyD", modifiers: ["primary", "shift"] };
			try {
				const dispose = shortcuts.register({
							id: name + ".dictate",
							label: () => T("微信输入法语音输入（开始/结束）"),
					defaults: {
						"desktop:windows": binding, "desktop:macos": binding, "desktop:linux": binding,
						"web:windows": binding, "web:macos": binding, "web:linux": binding,
					},
					regions: ["page", "editable"],
					modals: [],
					resolve: () => ({
						status: "handled",
						run: () => { shortcutToggle(); },
					}),
				});
				hostMeta.shortcut = "registered";
				hostMeta.shortcutError = "";
				return dispose;
			} catch (error) {
				// A conflicting default is not fatal: the microphone button still works.
				hostMeta.shortcut = "conflict";
				hostMeta.shortcutError = String(error && error.message ? error.message : error);
				return () => {};
			}
		}

		function apply(ctx) {
			ensureStyle();
			// Optional navigation: right-clicking the microphone opens this bundle's
			// page in the plugin manager (where the row's configure button lives).
			try {
				const navigation = typeof ctx.get === "function" ? ctx.get("pluginNavigation") : undefined;
				if (navigation && typeof navigation.openBundle === "function") {
					openPluginConfig = () => { navigation.openBundle(name); };
				}
			} catch { /* optional */ }
			// Load host settings once so the button knows whether auto-send is on.
			void refreshHostMeta();
			// Optional shortcut; registered through ctx.effect so it is disposed with the plugin.
			if (typeof ctx.effect === "function") {
				try { ctx.effect(() => registerDictateShortcut(ctx)); } catch { /* optional */ }
				// Remember where the pointer really is, so a synthetic mousemove fired
				// when the capture row collapses does not count as "user moved the mouse".
				try {
					ctx.effect(() => {
						const track = (event) => { lastPointer.x = event.clientX; lastPointer.y = event.clientY; };
						window.addEventListener("mousemove", track, { capture: true, passive: true });
						window.addEventListener("pointermove", track, { capture: true, passive: true });
						return () => {
							window.removeEventListener("mousemove", track, { capture: true });
							window.removeEventListener("pointermove", track, { capture: true });
						};
					});
				} catch { /* optional */ }
				// Remember the caret of the composer / question textarea whenever the user
				// moves it, so a later click on the mic restores it instead of jumping.
				try {
					ctx.effect(() => {
						const onChange = () => scheduleTrackCarets();
						const onLeave = () => saveCaretsNow();
						document.addEventListener("selectionchange", onChange, true);
						document.addEventListener("focusin", onChange, true);
						document.addEventListener("focusout", onLeave, true);
						window.addEventListener("keyup", onChange, true);
						window.addEventListener("mouseup", onChange, true);
						return () => {
							document.removeEventListener("selectionchange", onChange, true);
							document.removeEventListener("focusin", onChange, true);
							document.removeEventListener("focusout", onLeave, true);
							window.removeEventListener("keyup", onChange, true);
							window.removeEventListener("mouseup", onChange, true);
						};
					});
				} catch { /* optional */ }
				// DOM fallback: also works when the native shortcut service is
				// unavailable, refused the default, or a synthetic key press is
				// delivered only to the page. Debounced against the native path.
				try {
					ctx.effect(() => {
						const onKeyDown = (event) => {
							if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey
								&& event.code === "KeyD" && !event.repeat) {
								event.preventDefault();
								event.stopPropagation();
								shortcutToggle();
							}
						};
						window.addEventListener("keydown", onKeyDown, true);
						return () => window.removeEventListener("keydown", onKeyDown, true);
					});
				} catch { /* optional */ }
			}
			try {
				ctx.slots.inject(SLOT, () => ctx.slots.register({ name: SLOT, id: "wetype-voice", order: 40 }, WeTypeVoiceButton));
			} catch (error) {
				console.warn("[wetype-voice] slot registration skipped:", error);
			}
			// Config page lives in the plugin panel; it only exists when the plugin
			// manager declares the slot, so a missing slot must not break the button.
			try {
				ctx.slots.inject(CONFIG_SLOT, () => ctx.slots.register({ name: CONFIG_SLOT, key: CONFIG_KEY }, WeTypeConfigForm));
			} catch (error) {
				console.warn("[wetype-voice] config page registration skipped:", error);
			}
			// Ask-user question cards replace the composer bar, hiding our mic. This
			// always-mounted overlay portals a microphone into the card's answer field.
			try {
				ctx.slots.inject(OVERLAY_SLOT, () => ctx.slots.register({ name: OVERLAY_SLOT, id: "wetype-voice-question", order: 50 }, QuestionVoiceMic));
			} catch (error) {
				console.warn("[wetype-voice] question mic registration skipped:", error);
			}
		}

		exports.name = name;
		exports.inject = inject;
		exports.SLOT = SLOT;
		exports.OVERLAY_SLOT = OVERLAY_SLOT;
		exports.CONFIG_SLOT = CONFIG_SLOT;
		exports.CONFIG_KEY = CONFIG_KEY;
		exports.WeTypeVoiceButton = WeTypeVoiceButton;
		exports.QuestionVoiceMic = QuestionVoiceMic;
		exports.WeTypeConfigForm = WeTypeConfigForm;
		exports.ENDPOINT = ENDPOINT;
		exports.composerEditor = composerEditor;
		exports.allComposerEditors = allComposerEditors;
		exports.questionField = questionField;
		exports.awayDuplicateFix = awayDuplicateFix;
		exports.currentSentencePrefix = currentSentencePrefix;
		exports.dictatedSentencePrefix = dictatedSentencePrefix;
		exports.trackCarets = trackCarets;
		exports.saveCaretsNow = saveCaretsNow;
		exports.rememberedCaret = rememberedCaret;
		exports.useLocale = useLocale;
		exports.apply = apply;
		return module.exports;
	}
});
