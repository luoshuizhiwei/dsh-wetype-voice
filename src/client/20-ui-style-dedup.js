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
