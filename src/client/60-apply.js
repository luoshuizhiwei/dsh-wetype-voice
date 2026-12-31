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
