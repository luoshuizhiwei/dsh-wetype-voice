# NOTICE

This package is derived from `shimiei/dsh-wetype-voice` version 0.2.0
(https://github.com/shimiei/dsh-wetype-voice), licensed under the MIT License.
The original LICENSE text is retained in this package.

Upstream copyright: Copyright (c) 2026 dsh-wetype-voice contributors.

Modifications in `@luoshuizhiwei/dsh-wetype-voice` 0.1.0 (2026-12-19):

- `lib/injector.ps1`: add `win` / `lwin` / `rwin` to the main-key scancode and
  virtual-key tables; send them with KEYEVENTF_EXTENDEDKEY; add a read-only
  `PARSE|<hotkey>` command for tests. This fixes `SEND|ctrl+win|...` returning
  `ERR|unknown key 'win'`.
- `lib/index.js`: default hotkey is `ctrl+win`; `detect` tries `ctrl+win` first;
  route is registered with `auth: 'anonymous'` plus the existing loopback /
  same-origin guard; `trigger` waits briefly for WeType's voice window and
  returns whether it is listening.
- `cordis.patch.yml`: also disable `speech-to-text-deepseek` (upstream disabled
  four of the five shipped voice-input rows).
- `client.js`: package-scoped module id and config-slot key; default hotkey
  `ctrl+win`; the button reports a clear error when the shortcut did not open
  WeType's voice window; the config page "test" action reports the same.
- `package.json`, locales, icon, README: new package identity and metadata.

Later versions (2026-12-19):

- 0.2.0: UI rewritten in the official voice-input style; auto-send (off by
  default); Ctrl+Shift+D shortcut via DSH's shortcuts service; right-click opens
  the plugin page; WeType upgrade notice; error toast; `autoSend` /
  `autoSendDelayMs` settings.
- 0.2.3: focus and caret are guarded inside the composer while dictating (focusin /
  focusout / selectionchange / window blur+focus plus a gentle poll); a caret lost
  mid-dictation is restored instead of letting WeType buffer the whole dictation
  and dump it on finish (overlapping text). Focus is never stolen from another app.
- 0.2.2: clicking the mic no longer moves the caret to the end of the composer; the
  user's caret position (start / middle / new line) is preserved and dictated text is
  inserted there instead of falling back to the end of the previous line.
- 0.2.1: auto-send fires only when the user clicks DSH's own 完成 button (WeType's
  own finish, silence auto-finish and mic toggle never send); a microphone is
  portalled into ask-user question answer fields ("其他" free-text answers); the
  mic no longer keeps a hover tint after finishing.

No changes were made to the upstream recognizer protocol or to WeType itself.
