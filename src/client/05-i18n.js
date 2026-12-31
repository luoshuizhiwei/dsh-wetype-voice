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
