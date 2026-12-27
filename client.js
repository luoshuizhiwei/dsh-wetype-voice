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
		const hostMeta = { autoSend: false, autoSendDelayMs: 600, versionChanged: false, verified: null, weType: null, shortcut: "pending", shortcutError: "" };
		let openPluginConfig = () => {};
		let lastShortcutAt = 0;
		/** Last known pointer position; used to ignore synthetic mousemoves under a resting pointer. */
		const lastPointer = { x: null, y: null };
		/** Controller for the microphone mirrored into ask-user question answer fields. */
		let questionController = null;
		/** Controller for the composer microphone (lets the shortcut reuse its caret guard). */
		let mainController = null;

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
				// Prefer the composer button so the shortcut shares its caret guard and
				// state machine (starting dictation also keeps the caret in place).
				if (mainController && typeof mainController.toggle === "function") {
					void mainController.toggle();
					return;
				}
				void callHost({ op: "trigger" }, 8000);
			}, 350);
		}

		async function refreshHostMeta() {
			const status = await callHost({ op: "status" }, 5000);
			if (status && status.ok === true) {
				hostMeta.autoSend = status.autoSend === true;
				hostMeta.autoSendDelayMs = typeof status.autoSendDelayMs === "number" ? status.autoSendDelayMs : 600;
				hostMeta.versionChanged = status.versionChanged === true;
				hostMeta.verified = status.verified || null;
				hostMeta.weType = status.weType || null;
			}
			return status;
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

		/**
		 * Find the DSH composer editor. Official composer uses Lexical
		 * (`[data-lexical-editor="true"]`); fall back to contenteditable only when
		 * there is no Lexical editor, so the config form or other contenteditable
		 * areas are never mistaken for the composer.
		 */
		function composerEditor() {
			try {
				const lexical = document.querySelector('[data-lexical-editor="true"]');
				if (lexical) return lexical;
				const editables = document.querySelectorAll('[contenteditable="true"]');
				return editables.length === 1 ? editables[0] : null;
			} catch { return null; }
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

		/** Track the caret in the composer and the question textarea across focus changes. */
		function trackCarets() {
			try {
				const editable = composerEditor();
				if (editable) rememberCaret(editable);
				const field = questionField();
				if (field) rememberCaret(field.textarea);
			} catch { /* best effort */ }
		}

		/** Save both carets right now, even if focus already left them (focusout). */
		function saveCaretsNow() {
			try {
				const editable = composerEditor();
				if (editable) captureCaretToMemory(editable);
				const field = questionField();
				if (field) captureCaretToMemory(field.textarea);
			} catch { /* best effort */ }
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
		function useCaretGuard(active, editableRef, savedRef) {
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
				const interval = setInterval(() => { if (!inside()) restore(); }, 300);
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
			}, [active, editableRef, savedRef]);
		}

		/**
		 * The answer field of an ask-user question card (`[data-question-key] textarea`).
		 * When a question is pending the normal composer bar is hidden, so this textarea
		 * is where WeType must type.
		 */
		function questionField() {
			try {
				const areas = document.querySelectorAll('[data-question-key] textarea');
				for (const textarea of areas) {
					if (textarea.disabled) continue;
					const field = textarea.parentElement;
					if (field && field.isConnected) return { textarea, field };
				}
			} catch { /* no DOM */ }
			return null;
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
				].join("\n");
			} catch { /* styling is best effort */ }
		}

		/**
		 * Microphone entry that hands dictation to the WeChat Input Method.
		 * Recording, cloud recognition and insertion are entirely WeType's; this
		 * component presses its hotkey, mirrors the listening state, and renders
		 * either the compact trigger or the expanded capture row.
		 */
		function WeTypeVoiceButton(props) {
			const locked = props && props.locked === true;
			const onActiveChange = props && typeof props.onActiveChange === "function" ? props.onActiveChange : undefined;
			// Standard props of the activity slot: inputActions submits the draft;
			// useInput lets us compare the draft before and after a dictation.
			const inputActions = props && props.inputActions;
			const input = props && typeof props.useInput === "function" ? props.useInput((value) => value) : undefined;
			const draftNow = useRef("");
			draftNow.current = input && typeof input.draft === "string" ? input.draft : "";
			const [phase, setPhase] = useState("idle"); // idle | sending | listening | finishing | error
			const [message, setMessage] = useState("");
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
			const startDraft = useRef("");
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
			useCaretGuard(phase === "listening", composerRef, caretRef);

			const expanded = phase === "listening" || phase === "finishing";

			// Returning from the expanded row to the idle mic: suppress the hover tint
			// until the pointer moves (see `warm`).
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
			}, [phase]);

			const clearAutoSend = useCallback(() => {
				if (autoSendTimer.current) clearTimeout(autoSendTimer.current);
				autoSendTimer.current = undefined;
			}, []);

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
					setMessage("已开启自动发送，但当前页面拿不到输入框的提交接口，文字已留在草稿里，请手动发送");
					return;
				}
				const delay = Math.max(0, Math.min(3000, Number(hostMeta.autoSendDelayMs) || 0));
				setPhase("finishing");
				setMessage("正在自动发送…");
				autoSendTimer.current = setTimeout(() => {
					autoSendTimer.current = undefined;
					if (!mounted.current) return;
					const before = startDraft.current;
					const after = draftNow.current || "";
					if (after.trim() === "" || after === before) {
						setPhase("idle");
						setMessage("");
						return;
					}
					try {
						inputActions.submit();
						setPhase("idle");
						setMessage("");
					} catch (error) {
						setPhase("error");
						setMessage("自动发送失败，文字已留在草稿里：" + String(error && error.message ? error.message : error));
					}
				}, delay);
			}, [clearAutoSend, inputActions]);

			useEffect(() => {
				if (!onActiveChange) return undefined;
				onActiveChange(expanded);
				return () => { try { onActiveChange(false); } catch { /* best effort */ } };
			}, [expanded, onActiveChange]);

			useEffect(() => () => {
				mounted.current = false;
				if (pollTimer.current) clearTimeout(pollTimer.current);
				if (autoSendTimer.current) clearTimeout(autoSendTimer.current);
			}, []);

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
				composerRef.current = composerEditor();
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
							composerRef.current = composerEditor();
							if (!caretRef.current) caretRef.current = captureCaret(composerRef.current);
						}
						setPhase("listening");
						setMessage(hostMeta.autoSend === true ? "微信输入法正在听，说完点一下结束（点「完成」将自动发送）" : "微信输入法正在听，说完点一下结束");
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
					setMessage("已按快捷键，但没有看到微信输入法「语音输入」窗口：请到 微信输入法 → 设置 → 快捷键 → 语音输入 核对绑定，或到插件配置页点「自动探测」");
					return;
				}
				if (result && result.code === "SKIP") {
					setPhase("error");
					setMessage("前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点，或在配置页把前台守卫改为 list 并填入相应进程名");
					return;
				}
				setPhase("error");
				setMessage(`微信输入法语音输入未触发：${(result && (result.detail || result.error)) || "未知原因"}`);
			}, [locked, stopPolling, watch, maybeAutoSend, clearAutoSend]);

			// Expose the composer mic to the global shortcut (Ctrl+Shift+D) while
			// mounted, so the shortcut starts dictation through the same caret guard
			// and state machine as a click.
			const toggleRef = useRef(undefined);
			toggleRef.current = () => { void trigger("toggle"); };
			useEffect(() => {
				const controller = {
					isActive: () => phaseRef.current === "listening" || phaseRef.current === "sending",
					toggle: () => { if (toggleRef.current) toggleRef.current(); },
				};
				mainController = controller;
				return () => { if (mainController === controller) mainController = null; };
			}, []);

			const title = phase === "listening" ? "微信输入法正在听（点击结束）"
				: phase === "finishing" ? "正在结束听写…"
					: phase === "sending" ? "正在唤起微信输入法…"
						: phase === "error" ? message
							: "语音输入（微信输入法）";

			if (expanded) {
				const listening = phase === "listening";
				return h("div", {
					"data-wetype-voice": phase,
					role: "status",
					"aria-live": "polite",
					style: { display: "flex", alignItems: "center", gap: 10, width: "100%", minWidth: 0, minHeight: 34 },
				}, [
					h("button", {
						key: "stop",
						type: "button",
						className: ROUND_CLASS + " " + HOVER_CLASS,
						"aria-label": listening ? "结束微信输入法语音输入" : "正在结束…",
						title: listening ? "结束听写（不自动发送）" : "正在结束…",
						"data-wetype-control": "stop",
						disabled: !listening,
						onMouseDown: (event) => { event.preventDefault(); },
						onClick: () => { void trigger("stop"); },
						style: { width: 32, height: 32 },
					}, phase === "finishing" ? h(Spinner, { size: 14 }) : h(StopIcon, { size: 14 })),
					h("span", {
						key: "msg",
						style: {
							flex: "1 1 auto", minWidth: 0, display: "inline-flex", alignItems: "center", gap: 8,
							fontSize: 12, color: TOKEN.textSecondary, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
						},
					}, [
						listening ? h("span", { key: "dot", "aria-hidden": "true", style: { width: 7, height: 7, borderRadius: "50%", background: TOKEN.success, flex: "none", animation: "dsh-wetype-pulse 1.2s ease-in-out infinite" } }) : null,
						h("span", { key: "text", style: { overflow: "hidden", textOverflow: "ellipsis" } }, message || "微信输入法正在听…"),
					]),
					h("button", {
						key: "done",
						type: "button",
						className: "dsh-wetype-pill " + HOVER_CLASS,
						"aria-label": "完成听写",
						title: hostMeta.autoSend === true ? "完成听写并自动发送" : "完成听写（文字留在草稿）",
						"data-wetype-control": "done",
						disabled: !listening,
						onMouseDown: (event) => { event.preventDefault(); },
						onClick: () => { void trigger("done"); },
					}, phase === "finishing" ? h(Spinner, { size: 12 }) : "完成"),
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
				phase === "error" && message ? h("div", {
					key: "toast",
					role: "alert",
					style: {
						position: "absolute", bottom: "100%", right: 0, marginBottom: 8, zIndex: 60,
						maxWidth: 340, width: "max-content", padding: "8px 10px", borderRadius: 10,
						background: TOKEN.base === "transparent" ? "#2a2a2b" : TOKEN.base,
						color: TOKEN.text, fontSize: 12, lineHeight: 1.5,
						border: "1px solid " + TOKEN.strongBorder, boxShadow: "0 6px 20px rgba(0,0,0,.28)",
					},
				}, message) : null,
				h("button", {
					key: "mic",
					type: "button",
					className: micClass,
					"aria-label": title,
					"data-wetype-voice": phase,
					disabled: locked || phase === "sending",
					style,
					onMouseDown: (event) => { event.preventDefault(); },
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
			useCaretGuard(phase === "listening", textareaRef, caretRef);

			// Track the current question answer textarea; attach a marker class so CSS
			// reserves room for the mic and positions it inside the field.
			useEffect(() => {
				let active = true;
				let scheduled = undefined;
				const sync = () => {
					if (!active) return;
					const found = questionField();
					const prev = targetRef.current;
					if (prev && prev.textarea === (found && found.textarea)) return;
					if (prev && prev.field) { try { prev.field.classList.remove("dsh-wetype-answer-field"); } catch { /* gone */ } }
					if (found && found.field) { try { found.field.classList.add("dsh-wetype-answer-field"); } catch { /* gone */ } }
					targetRef.current = found;
					textareaRef.current = found ? found.textarea : null;
					setTarget(found);
				};
				// DOM mutations can be frequent (streaming text); coalesce them.
				const schedule = () => {
					if (scheduled !== undefined) return;
					scheduled = setTimeout(() => { scheduled = undefined; sync(); }, 120);
				};
				sync();
				let observer;
				try {
					observer = new MutationObserver(schedule);
					observer.observe(document.body, { childList: true, subtree: true });
				} catch { /* no observer: interval still covers it */ }
				const interval = setInterval(sync, 700);
				return () => {
					active = false;
					if (scheduled !== undefined) clearTimeout(scheduled);
					try { if (observer) observer.disconnect(); } catch { /* ignore */ }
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

			const stopPolling = useCallback(() => {
				if (pollTimer.current) clearTimeout(pollTimer.current);
				pollTimer.current = undefined;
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
					setMessage("已按快捷键，但没有看到微信输入法「语音输入」窗口：请到 微信输入法 → 设置 → 快捷键 → 语音输入 核对绑定，或到插件配置页点「自动探测」");
					return;
				}
				setPhase("error");
				if (result && result.code === "SKIP") setMessage("前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点");
				else setMessage(`微信输入法语音输入未触发：${(result && (result.detail || result.error)) || "未知原因"}`);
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
			const title = listening ? "微信输入法正在听（点击结束）"
				: phase === "sending" ? "正在唤起微信输入法…"
					: phase === "finishing" ? "正在结束听写…"
						: phase === "error" ? message
							: "语音输入（微信输入法）";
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
			}, note.text);
		}

		/**
		 * Config form for the plugin panel: hotkey capture, injection mode, process
		 * guard, lead delay, plus "test" and "detect my WeType hotkey" actions.
		 */
		function WeTypeConfigForm(props) {
			const view = props && props.view;
			const [loaded, setLoaded] = useState(false);
			const [version, setVersion] = useState("");
			const [verified, setVerified] = useState(null);
			const [versionChanged, setVersionChanged] = useState(false);
			const [draft, setDraft] = useState({ hotkey: "lctrl+f1", injectMode: "scan", guard: "auto", allowProcesses: "", leadMs: 60, autoSend: false, autoSendDelayMs: 600 });
			const [busy, setBusy] = useState("");
			const [note, setNote] = useState(null);
			const [capturing, setCapturing] = useState(false);
			const sides = useRef({ ctrl: "ctrl", alt: "alt", shift: "shift", meta: "win" });
			const mounted = useRef(true);

			useEffect(() => () => { mounted.current = false; }, []);

			const applyStatus = useCallback((status) => {
				if (!status || status.ok !== true) return;
				setLoaded(true);
				setVersion(status.weType && status.weType.version ? status.weType.version : "");
				setVerified(status.verified || null);
				setVersionChanged(status.versionChanged === true);
				setDraft({
					hotkey: status.hotkey || "lctrl+f1",
					injectMode: status.injectMode || "scan",
					guard: status.guard || "auto",
					allowProcesses: Array.isArray(status.allowProcesses) ? status.allowProcesses.join(", ") : "",
					leadMs: typeof status.leadMs === "number" ? status.leadMs : 60,
					autoSend: status.autoSend === true,
					autoSendDelayMs: typeof status.autoSendDelayMs === "number" ? status.autoSendDelayMs : 600,
				});
			}, []);

			const load = useCallback(async () => {
				applyStatus(await refreshHostMeta());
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
						setNote({ kind: "warn", text: `这个键（${event.code || event.key}）不在可注入的键表里，换一个` });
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
						setNote({ kind: "warn", text: "微信输入法只接受带修饰键的组合，按住 Ctrl / Alt / Shift / Win 再按主键" });
						return undefined;
					}
					const spec = parts.concat(main).join("+");
					setDraft((current) => ({ ...current, hotkey: spec }));
					setCapturing(false);
					setNote({ kind: "ok", text: `已录入 ${spec} —— 点「保存」才生效` });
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
				}, 8000);
				if (!mounted.current) return;
				setBusy("");
				if (result && result.ok) {
					applyStatus({ ...result.settings, ok: true, weType: { version }, verified: { version, hotkey: result.settings.hotkey }, versionChanged: false });
					await refreshHostMeta();
					setNote({ kind: "ok", text: "已保存，下一次点麦克风就按新配置发键" });
					return;
				}
				setNote({ kind: "error", text: `保存失败：${(result && (result.error || result.detail)) || "未知原因"}` });
			}, [applyStatus, draft, version]);

			const detect = useCallback(async () => {
				setBusy("detect");
				setNote({ kind: "ok", text: "正在逐个试候选快捷键，别动键盘…" });
				const result = await callHost({ op: "detect", persist: true }, 60000);
				if (!mounted.current) return;
				setBusy("");
				if (result && result.ok) {
					setDraft((current) => ({ ...current, hotkey: result.hotkey }));
					setNote({ kind: "ok", text: `探测到微信输入法的语音快捷键是 ${result.hotkey}，已保存` });
					return;
				}
				const tried = result && Array.isArray(result.tried)
					? result.tried.map((item) => `${item.hotkey}:${item.result === "miss" ? "没反应" : item.result}`).join("，")
					: "";
				setNote({
					kind: "error",
					text: `没试出来。${(result && (result.detail || result.error)) || ""}${result && result.tried && result.tried[0] && result.tried[0].result === "SKIP" ? "（前台不是 DSH 窗口，先把 DSH 切到前台）" : ""}${tried ? ` 试过：${tried}` : ""}`,
				});
			}, []);

			const test = useCallback(async () => {
				setBusy("test");
				const result = await callHost({ op: "trigger" }, 12000);
				if (!mounted.current) return;
				setBusy("");
				if (result && result.ok) {
					if (result.listening === true) {
						setNote({ kind: "ok", text: `已触发 ${draft.hotkey}，微信输入法正在听（再点一次「试一次」可结束）` });
						return;
					}
					setNote({ kind: "error", text: `已发送 ${draft.hotkey}，但没有看到微信输入法语音窗——请确认快捷键与微信输入法 → 设置 → 快捷键 → 语音输入 一致` });
					return;
				}
				setNote({ kind: "error", text: `发送失败：${(result && (result.detail || result.error)) || "未知原因"}` });
			}, [draft.hotkey]);

			if (view === "summary") {
				return h("span", { style: HINT_STYLE }, "微信输入法语音：热键 / 注入方式 / 守卫");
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

			return h("div", { style: { display: "flex", flexDirection: "column" }, "data-wetype-config": "page" }, [
				h("div", { key: "head", style: { display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 } }, [
					h("strong", { key: "t", style: { fontSize: 13 } }, "微信输入法语音"),
					h("span", { key: "v", style: HINT_STYLE }, version ? `微信输入法 ${version}` : "未检测到微信输入法"),
				]),

				versionChanged && verified && verified.version ? h("div", {
					key: "version-changed",
					role: "status",
					style: {
						marginBottom: 12, padding: "8px 10px", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
						border: "1px solid " + TOKEN.warn, color: TOKEN.warn,
					},
				}, `微信输入法已从 ${verified.version} 升级到 ${version}。如果点麦克风没有反应，请核对「语音快捷键」或点下面的「自动探测快捷键」；保存或探测成功后会清除此提示。`) : null,

				field(
					"hotkey",
					"语音快捷键",
					h("div", { key: "hotkey-row", style: { display: "flex", gap: 8 } }, [
						h("input", {
							key: "input", style: { ...INPUT_STYLE, flex: 1, fontFamily: "ui-monospace, monospace" },
							value: draft.hotkey, onChange: onChange("hotkey"), spellCheck: false, "aria-label": "语音快捷键",
						}),
						h("button", {
							key: "capture", type: "button",
							style: capturing ? { ...BUTTON_STYLE, color: TOKEN.accent, borderColor: "currentColor" } : BUTTON_STYLE,
							onClick: () => { setNote(null); setCapturing((value) => !value); },
						}, capturing ? "按下组合键…（Esc 取消）" : "录入"),
					]),
					"要和微信输入法「启动语音输入」完全一致（本机 3.0.4.27 实测为 lctrl+f1；新版默认 ctrl+win）。不确定就点下面的「自动探测」，或点「录入」按下实际快捷键。",
				),

				field(
					"mode",
					"注入方式",
					h("select", { key: "mode", style: INPUT_STYLE, value: draft.injectMode, onChange: onChange("injectMode"), "aria-label": "注入方式" }, [
						h("option", { key: "scan", value: "scan" }, "scan（扫描码，默认，最接近物理按键）"),
						h("option", { key: "vk", value: "vk" }, "vk（虚拟键码）"),
					]),
					"scan 能区分左右修饰键，微信输入法认这个；识别不到时再试 vk。",
				),

				field(
					"guard",
					"前台守卫",
					h("select", { key: "guard", style: INPUT_STYLE, value: draft.guard, onChange: onChange("guard"), "aria-label": "前台守卫" }, [
						h("option", { key: "auto", value: "auto" }, "auto（只在本应用窗口前台时发键）"),
						h("option", { key: "list", value: "list" }, "list（只允许下面列出的进程）"),
						h("option", { key: "any", value: "any" }, "any（不检查）"),
					]),
					"防止把语音快捷键打进别的窗口。",
				),

				field(
					"allow",
					"允许的进程（guard = list 时生效）",
					h("input", {
						key: "allow", style: INPUT_STYLE, value: draft.allowProcesses, onChange: onChange("allowProcesses"),
						placeholder: "chrome.exe, msedge.exe", spellCheck: false, "aria-label": "允许的进程",
					}),
					"用浏览器打开 DSH Web 时可以填浏览器进程名，逗号分隔。",
				),

				field(
					"lead",
					"预热延时（毫秒）",
					h("input", {
						key: "lead", style: { ...INPUT_STYLE, maxWidth: 120 }, type: "number", min: 0, max: 2000,
						value: draft.leadMs, onChange: onChange("leadMs"), "aria-label": "预热延时",
					}),
					"按键前等一小会儿，给焦点切换留时间，默认 60。",
				),

				h("div", { key: "auto-send", style: { ...FIELD_STYLE, flexDirection: "row", alignItems: "flex-start", gap: 8 } }, [
					h("input", {
						key: "check", id: "dsh-wetype-auto-send", type: "checkbox", checked: draft.autoSend === true,
						onChange: (event) => setDraft((current) => ({ ...current, autoSend: event.target.checked })),
						style: { marginTop: 2, flex: "none" },
					}),
					h("div", { key: "txt", style: { display: "flex", flexDirection: "column", gap: 2 } }, [
						h("label", { key: "l", htmlFor: "dsh-wetype-auto-send", style: { fontSize: 13, color: TOKEN.text, cursor: "pointer" } }, "说完自动发送（默认关）"),
						h("span", { key: "h", style: HINT_STYLE }, "开启后，只有点 DSH 听写状态行上的「完成」按钮、且草稿比开始前多了文字时才会自动提交发送；点微信输入法自己的「完成」、静音自动收尾或再点麦克风结束，都只把文字留在草稿里，不会发送。"),
					]),
				]),

				draft.autoSend === true ? field(
					"auto-send-delay",
					"自动发送延迟（毫秒）",
					h("input", {
						key: "delay", style: { ...INPUT_STYLE, maxWidth: 120 }, type: "number", min: 0, max: 3000,
						value: draft.autoSendDelayMs, onChange: onChange("autoSendDelayMs"), "aria-label": "自动发送延迟",
					}),
					"结束后等这么久再发送（0–3000，默认 600）；期间点麦克风可取消本次发送。只有点 DSH 的「完成」按钮才会触发自动发送。",
				) : null,

				h("div", { key: "shortcut-hint", style: { ...HINT_STYLE, marginBottom: 12 } }, hostMeta.shortcut === "registered"
					? "快捷键 Ctrl+Shift+D：在 DSH 前台按一下开始听写，再按一下结束（可在 DSH 设置 → 快捷键 里改）。"
					: hostMeta.shortcut === "conflict"
						? `快捷键 Ctrl+Shift+D 未注册（可能与其他快捷键冲突）：${hostMeta.shortcutError || "未知原因"}。麦克风按钮不受影响。`
						: hostMeta.shortcut === "missing"
							? "当前版本没有可用的快捷键服务，只能点麦克风按钮。"
							: "快捷键 Ctrl+Shift+D 注册中…"),

				h(Note, { key: "note", note }),

				h("div", { key: "actions", style: { display: "flex", gap: 8, flexWrap: "wrap" } }, [
					h("button", { key: "save", type: "button", style: busy ? { ...PRIMARY_BUTTON_STYLE, opacity: 0.6 } : PRIMARY_BUTTON_STYLE, disabled: busy !== "", onClick: save }, busy === "save" ? "保存中…" : "保存"),
					h("button", { key: "detect", type: "button", style: BUTTON_STYLE, disabled: busy !== "", onClick: detect }, busy === "detect" ? "探测中…" : "自动探测快捷键"),
					h("button", { key: "test", type: "button", style: BUTTON_STYLE, disabled: busy !== "", onClick: test }, busy === "test" ? "发送中…" : "试一次"),
					h("button", { key: "reset", type: "button", style: BUTTON_STYLE, disabled: busy !== "", onClick: () => {
						setDraft({ hotkey: "lctrl+f1", injectMode: "scan", guard: "auto", allowProcesses: "", leadMs: 60, autoSend: false, autoSendDelayMs: 600 });
						setNote({ kind: "ok", text: "已恢复默认值 —— 点「保存」才生效" });
					} }, "恢复默认"),
				]),

				loaded ? null : h("div", { key: "loading", style: { ...HINT_STYLE, marginTop: 10 } }, "读取配置中…"),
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
					label: () => "微信输入法语音输入（开始/结束）",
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
						const onChange = () => trackCarets();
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
		exports.apply = apply;
		return module.exports;
	}
});
