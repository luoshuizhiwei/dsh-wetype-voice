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
			showNotice("warn", "草稿在听写后又被改过，没有撤销；请手动删掉多余的文字。");
			return;
		}
		if (!inputActions || typeof inputActions.setDraft !== "function") {
			showNotice("warn", "当前页面拿不到草稿接口，无法撤销本次听写。");
			return;
		}
		try {
			inputActions.setDraft(offer.before);
			showNotice("ok", `已撤销本次听写（${offer.chars} 字）`);
		} catch (error) {
			showNotice("warn", `撤销失败：${String(error && error.message ? error.message : error)}`);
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
					showNotice("ok", `检测到切屏后「${prefix}」被微信输入法重复上屏，已自动去掉多出来的那一份。`);
					return true;
				} catch (error) {
					showNotice("warn", `检测到切屏后「${prefix}」被重复上屏，但自动修正失败：${String(error && error.message ? error.message : error)}。请手动删掉多出来的一份。`);
					return true;
				}
			}
			showNotice("warn", `检测到切屏后「${prefix}」被重复上屏，但当前页面拿不到草稿接口，没能自动去掉。请手动删掉多出来的一份。`);
			return true;
		}
		showNotice("warn", `检测到切屏后开头「${prefix}」被微信输入法重复上屏（「只提示」模式）：草稿没有改动，请手动删掉多出来的一份。`);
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
			setMessage("已开启自动发送，但当前页面拿不到输入框的提交接口，文字已留在草稿里，请手动发送");
			return;
		}
		const delay = Math.max(0, Math.min(3000, Number(hostMeta.autoSendDelayMs) || 0));
		setPhase("finishing");
		setMessage("正在自动发送…");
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
								showNotice("warn", "检测到切屏后重复上屏，已自动去掉重复的一份；为稳妥本次没有自动发送，请确认后手动发送。");
							} catch (error) {
								showNotice("warn", `检测到切屏后「${prefix}」被重复上屏，但自动修正失败：${String(error && error.message ? error.message : error)}。本次没有自动发送，请手动删掉多出来的一份。`);
							}
						} else {
							showNotice("warn", `检测到切屏后「${prefix}」被重复上屏，但当前页面拿不到草稿接口，没能自动修正。本次没有自动发送，请手动删掉多出来的一份。`);
						}
					} else if (mode === "warn") {
						showNotice("warn", `检测到切屏后开头「${prefix}」被微信输入法重复上屏（「只提示」模式）：草稿没有改动，本次没有自动发送，请手动删掉多出来的一份。`);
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
				setMessage("自动发送失败，文字已留在草稿里：" + String(error && error.message ? error.message : error));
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
		if (result && result.code === "BUSY") {
			// Another host operation is still running (a hotkey probe or a trigger
			// from another pane): not an error worth showing in English. Return to
			// idle with a calm note; the empty-dictation bookkeeping is dropped so
			// the hint never overrides this one.
			dictationStartedAt.current = 0;
			setPhase("idle");
			setMessage("");
			showNotice("warn", "正在处理中，请稍候");
			return;
		}
		if (result && result.code === "SKIP") {
			setPhase("error");
			setMessage("前台不是 DSH 窗口，没有发送快捷键：把 DSH 切到前台再点，或在配置页把前台守卫改为 list 并填入相应进程名");
			return;
		}
		setPhase("error");
		setMessage(`微信输入法语音输入未触发：${(result && (result.detail || result.error)) || "未知原因"}`);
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

	const title = phase === "listening" ? "微信输入法正在听（点击结束）"
		: phase === "finishing" ? "正在结束听写…"
			: phase === "sending" ? "正在唤起微信输入法…"
				: phase === "error" ? message
					: "语音输入（微信输入法）";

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
		h("button", { key: "close", type: "button", className: "dsh-wetype-toast-close", "aria-label": "关闭提示", title: "关闭", onClick: opts.onClose }, "×"),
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
		h("span", { key: "t" }, `已插入 ${undoOffer.chars} 字`),
		h("button", { key: "undo", type: "button", className: "dsh-wetype-undo-btn", "data-wetype-undo-action": "undo", onClick: undoLastDictation }, "撤销"),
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
				"aria-label": listening ? "结束微信输入法语音输入" : "正在结束…",
				title: listening ? "结束听写（不自动发送）" : "正在结束…",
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
				h("span", { key: "text", role: "status", "aria-live": "polite", "aria-atomic": "true", style: { overflow: "hidden", textOverflow: "ellipsis" } }, T(message || "微信输入法正在听…")),
				metrics ? h("span", { key: "metrics", "data-wetype-metrics": "metrics", "aria-hidden": "true", style: { flex: "none", color: TOKEN.textSecondary, fontVariantNumeric: "tabular-nums" } }, T("已识别 {0} 字 · {1}", metrics.chars, metrics.time)) : null,
			]),
			phase === "finishing" ? h("button", {
				key: "cancel",
				ref: cancelRef,
				type: "button",
				className: "dsh-wetype-pill " + HOVER_CLASS,
				"aria-label": "取消自动发送",
				title: "取消本次自动发送（文字留在草稿）",
				"data-wetype-control": "cancel",
				disabled: false,
				onMouseDown: (event) => { event.preventDefault(); rowFocusedRef.current = false; },
				onFocus: () => { rowFocusedRef.current = true; },
				onBlur: (event) => { if (event && event.relatedTarget && !isPluginControl(event.relatedTarget)) rowFocusedRef.current = false; },
				onClick: () => { void trigger("cancel"); },
			}, "取消发送") : h("button", {
				key: "done",
				ref: doneRef,
				type: "button",
				className: "dsh-wetype-pill " + HOVER_CLASS,
				"aria-label": "完成听写",
				title: hostMeta.autoSend === true ? "完成听写并自动发送" : "完成听写（文字留在草稿）",
				"data-wetype-control": "done",
				disabled: !listening,
				onMouseDown: (event) => { event.preventDefault(); rowFocusedRef.current = false; },
				onFocus: () => { rowFocusedRef.current = true; },
				onBlur: (event) => { if (event && event.relatedTarget && !isPluginControl(event.relatedTarget)) rowFocusedRef.current = false; },
				onClick: () => { void trigger("done"); },
			}, "完成"),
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
