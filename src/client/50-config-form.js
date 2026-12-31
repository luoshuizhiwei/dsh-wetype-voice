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
			awayDup: draft.awayDup === "warn" || draft.awayDup === "off" ? draft.awayDup : "fix",
			sound: draft.sound === true,
			history: draft.history !== false,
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
				setHistoryNote("已复制到剪贴板");
			} else {
				setHistoryNote("当前环境不能访问剪贴板，请手动选中文字复制");
			}
		} catch (error) {
			setHistoryNote("复制失败：" + String(error && error.message ? error.message : error));
		}
	};
	const clearHistory = async () => {
		const result = await callHost({ op: "historyClear" }, 5000);
		if (result && result.ok) {
			setHistoryEntries([]);
			setHistoryNote("听写记录已清空");
		} else {
			setHistoryNote("清空失败：" + ((result && result.error) || "未知原因"));
		}
	};

	return h("div", { style: { display: "flex", flexDirection: "column" }, "data-wetype-config": "page" }, [
		h("div", { key: "head", style: { display: "flex", alignItems: "baseline", gap: 8, marginBottom: 12 } }, [
			h("strong", { key: "t", style: { fontSize: 13 } }, "微信输入法语音"),
			h("span", { key: "v", style: HINT_STYLE }, version ? `微信输入法 ${version}` : "未检测到微信输入法"),
		]),

		h("div", { key: "summary", style: { display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 } }, [
			chip("c-ver", version ? `微信输入法 ${version}` : "未检测到微信输入法", version ? "ok" : "warn"),
			chip("c-key", `快捷键 ${draft.hotkey}`),
			chip("c-auto", draft.autoSend === true ? "自动发送 开" : "自动发送 关"),
			chip("c-sound", draft.sound === true ? "提示音 开" : "提示音 关"),
		]),

		versionChanged && verified && verified.version ? h("div", {
			key: "version-changed",
			role: "status",
			style: {
				marginBottom: 12, padding: "8px 10px", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
				border: "1px solid " + TOKEN.warn, color: TOKEN.warn,
			},
		}, `微信输入法已从 ${verified.version} 升级到 ${version}。如果点麦克风没有反应，请核对「语音快捷键」或点下面的「自动探测快捷键」；保存或探测成功后会清除此提示。`) : null,

		configWarnings.length > 0 ? h("div", {
			key: "config-warnings",
			role: "status",
			"data-wetype-config-warnings": "warnings",
			style: {
				marginBottom: 12, padding: "8px 10px", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
				border: "1px solid " + TOKEN.warn, color: TOKEN.warn,
			},
		}, `配置有警告：${configWarnings.join("；")}`) : null,

		section("sec-basic", "基础"),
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

		section("sec-dict", "听写体验"),
		checkRow("auto-send", "dsh-wetype-auto-send", draft.autoSend === true, "说完自动发送（默认关）", "开启后，只有点 DSH 听写状态行上的「完成」按钮、且草稿比开始前多了文字时才会自动提交发送；点微信输入法自己的「完成」、静音自动收尾或再点麦克风结束，都只把文字留在草稿里，不会发送。", (checked) => setDraft((current) => ({ ...current, autoSend: checked }))),

		draft.autoSend === true ? field(
			"auto-send-delay",
			"自动发送延迟（毫秒）",
			h("input", {
				key: "delay", style: { ...INPUT_STYLE, maxWidth: 120 }, type: "number", min: 0, max: 3000,
				value: draft.autoSendDelayMs, onChange: onChange("autoSendDelayMs"), "aria-label": "自动发送延迟",
			}),
			"结束后等这么久再发送（0–3000，默认 600）；期间点麦克风可取消本次发送。只有点 DSH 的「完成」按钮才会触发自动发送。",
		) : null,

		field(
			"away-dup",
			"切到别的软件窗口再回来后出现重复文字时",
			h("select", { key: "away-dup-mode", style: INPUT_STYLE, value: draft.awayDup, onChange: onChange("awayDup"), "aria-label": "切屏重复处理" }, [
				h("option", { key: "fix", value: "fix" }, "自动去掉重复的一份（默认）"),
				h("option", { key: "warn", value: "warn" }, "只提示，不改草稿"),
				h("option", { key: "off", value: "off" }, "不处理"),
			]),
			"听写中切到别的软件窗口再回来时，微信输入法有时会把切走前已经上屏的开头又写一遍。选「自动去掉」：只在文字刚好重复、且确实切过窗口时，删掉多出来的那一份并在麦克风上方提示；选「只提示」：草稿原样保留，只提醒你手动删。没切过窗口不会触发。",
		),

		checkRow("sound", "dsh-wetype-sound", draft.sound === true, "开始 / 结束播放轻提示音（默认关）", "开始听写和结束时各响一声很轻的提示音，不用一直盯着屏幕；只在 DSH 里播放，不需要麦克风权限。", (checked) => setDraft((current) => ({ ...current, sound: checked }))),

		checkRow("history", "dsh-wetype-history", draft.history !== false, "保存最近听写记录（仅本机）", "最近 20 条听写文字保存在这台电脑的 wetype-voice-history.json 里，不会上传；可以在下面复制或清空。", (checked) => setDraft((current) => ({ ...current, history: checked }))),

		h("details", { key: "advanced", style: { marginBottom: 4 } }, [
			h("summary", { key: "sum", style: { cursor: "pointer", fontSize: 12, fontWeight: 700, color: TOKEN.textSecondary, margin: "16px 0 10px", paddingTop: 10, borderTop: "1px solid " + TOKEN.border } }, "高级设置（注入方式、前台守卫、预热延时）"),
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
		]),

		section("sec-history", "最近听写（仅本机）"),
		h("div", { key: "history", "data-wetype-history": "list", style: { display: "flex", flexDirection: "column", gap: 8, marginBottom: 8 } }, historyEntries.length === 0
			? [h("span", { key: "empty", style: HINT_STYLE }, draft.history === false ? "听写记录已关闭。" : "还没有记录。")]
			: historyEntries.slice(0, 10).map((entry, index) => h("div", { key: "h-" + index, "data-wetype-history-entry": "entry", style: { display: "flex", alignItems: "flex-start", gap: 8, padding: "6px 8px", borderRadius: 8, background: TOKEN.surface, border: "1px solid " + TOKEN.border } }, [
				h("span", { key: "txt", style: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.6, color: TOKEN.text, wordBreak: "break-word", whiteSpace: "pre-wrap", maxHeight: 66, overflow: "hidden" } }, entry.text.length > 90 ? entry.text.slice(0, 90) + "…" : entry.text),
				h("button", { key: "copy", type: "button", style: BUTTON_STYLE, onClick: () => { void copyHistory(entry.text); } }, "复制"),
			]))),
		historyEntries.length > 0 ? h("div", { key: "history-actions", style: { display: "flex", gap: 8, marginBottom: 12, alignItems: "center" } }, [
			h("button", { key: "clear", type: "button", style: BUTTON_STYLE, onClick: () => { void clearHistory(); } }, "清空听写记录"),
			historyNote ? h("span", { key: "hn", style: HINT_STYLE, role: "status" }, historyNote) : null,
		]) : (historyNote ? h("span", { key: "hn", style: { ...HINT_STYLE, marginBottom: 12 }, role: "status" }, historyNote) : null),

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
				setDraft({ hotkey: "lctrl+f1", injectMode: "scan", guard: "auto", allowProcesses: "", leadMs: 60, autoSend: false, autoSendDelayMs: 600, awayDup: "fix", sound: false, history: true });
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
