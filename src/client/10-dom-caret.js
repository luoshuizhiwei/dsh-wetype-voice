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
