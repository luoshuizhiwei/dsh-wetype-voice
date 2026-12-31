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
