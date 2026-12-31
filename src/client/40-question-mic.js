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
				setMessage("读取微信输入法状态失败：" + ((state && (state.detail || state.error)) || "宿主无响应"));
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
		if (result && result.code === "BUSY") {
			// Another host operation is in flight: back to idle quietly instead of
			// surfacing the host's English error text in a toast.
			setPhase("idle");
			setMessage("");
			setToastPos(null);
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
