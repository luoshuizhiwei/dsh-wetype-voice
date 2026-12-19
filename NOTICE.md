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

No changes were made to the upstream recognizer protocol or to WeType itself.
