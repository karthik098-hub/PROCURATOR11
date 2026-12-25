# PROCURATOR — Application PIN Lock and Safe Notes Vault

## 1. Role and objective

Act as a senior Electron, React, TypeScript, database and application-security engineer. Extend the existing Procurator application with a PIN-protected application lock and a separate Safe Notes vault. Implement working features, not placeholder buttons or a cosmetic password screen. Inspect the actual repository and reuse the existing settings, Notes editor, theme system, repositories, migrations, IPC bridge, backup architecture and test framework. Do not assume any particular filename exists. Do not rebuild unrelated modules or alter the latest Home dashboard arrangement.

Primary target: the existing Windows desktop application. If the repository is a hosted web edition instead, follow the web-specific rules in Section 19; do not pretend Electron APIs exist there.

## 2. Required user experience

The application must support two distinct security layers:

- Application PIN: optionally require the PIN to enter or return to Procurator.
- Safe Notes: a dedicated encrypted section of General Notes that requires explicit PIN verification before displaying any confidential content, even if the main application is already unlocked.

Use the same PIN for both by default, but maintain separate application and vault unlock states. Unlocking Procurator must NOT automatically unlock Safe Notes. Provide an optional separate Safe Notes PIN only if its key-management and recovery workflows are fully implemented. Do not create independent PIN systems with conflicting settings or duplicate credential stores.

The existing General Notes editor remains available normally when the application is unlocked. Academic Notes file-management areas remain distinct. The Safe Notes feature is not a new top-level dashboard widget or one of the eight shortcuts.

## 3. Settings → Privacy & Security

Add an Application Lock section containing:

- Enable application PIN / Set PIN.
- Change PIN.
- Disable application lock (requires current PIN and confirmation; must not disable or decrypt Safe Notes).
- Lock on application startup (default ON when application lock is enabled).
- Automatically lock after inactivity: Immediately on leaving foreground (optional), 1, 5, 10, 15 or 30 minutes, or Never. Default: 5 minutes.
- Lock on system sleep, Windows session lock, or suspend (default ON).
- Lock when minimized or hidden (optional, default OFF).
- Lock now.
- Recovery and security explanation.

Add a Safe Notes section containing:

- Enable Safe Notes / Set up encrypted vault.
- Use application PIN (default if available), or configure a separate vault PIN only if supported safely.
- Change vault PIN, if separate PIN mode exists.
- Vault inactivity timeout: 1, 2, 5, 10 minutes or manual only; default 2 minutes.
- Lock vault on leaving Safe Notes (default ON), on application lock, and on system sleep or session lock (mandatory).
- Lock Safe Notes now.
- Recovery key setup/status and encrypted backup guidance.
- Optional additional vault passphrase for stronger protection against offline attacks, if implemented with a supported KDF and clear UX.

Keep all controls accessible, responsive, and consistent with existing appearance presets, adaptive colour generation and manual token overrides. Do not add another theme system.

## 4. PIN setup and verification

Use a numeric PIN of 6–12 digits (6-digit default suggestion, longer PIN recommended). Preserve leading zeros. Reject empty, nonnumeric, too-short and too-long values. Warn about predictable sequences, repeated digits and commonly used PINs; do not use real user personal information to guess PINs. Require entering and confirming the new PIN. Never prefill a saved PIN or show it in settings. Mask digits by default; optional explicit reveal while entering is acceptable.

If an existing PIN is configured, verify it before changing credentials, disabling protection, changing vault recovery settings, exporting plaintext vault contents, or changing security policies that weaken protection.

The PIN must not be stored in plaintext, reversible obfuscation, Base64, localStorage, ordinary preferences, logs, crash reports, analytics, command-line arguments or IPC diagnostic output. Never use a hardcoded PIN, a default bypass PIN, a universal reset password or a plaintext hint. Do not use a simple SHA-256 hash of the PIN as the verifier or encryption key.

## 5. Application lock screen

Display a minimal full-window lock screen before protected workspace data is loaded into the renderer. Use the Procurator logo, current theme, a masked PIN field, Unlock button, error feedback, and recovery entry point when configured. Allow keyboard digits, Backspace, Enter, and accessible focus. A numeric keypad is optional; do not require mouse input.

The lock screen must be a real security boundary within the application, not a transparent modal over an interactive dashboard. While locked:

- Unmount or otherwise isolate all protected application views and clear decrypted renderer state.
- Reject protected read/write IPC requests at the trusted main-process authorization layer, except narrowly defined unlock, recovery and non-sensitive lock-screen appearance operations.
- Prevent navigation via keyboard shortcuts, deep links, history, notifications, quick create, universal search, exports and secondary windows from bypassing the lock.
- Do not show actual task titles, note previews, financial amounts, reminder text or other private data in the lock UI or notification previews.
- Flush pending changes safely before clearing the workspace. If a write fails, retain an encrypted recoverable draft or display a non-sensitive error without falsely claiming it was saved.

Do not rely on a renderer-only boolean or CSS overlay for access control. On successful unlock, restore the previous permitted application route, without automatically reopening Safe Notes.

## 6. Manual and automatic locking

Add Lock Application to the profile/settings menu and an optional configurable shortcut, suggested Ctrl+Alt+L if not already in use. Lock Safe Notes should also appear inside the vault toolbar. Avoid changing existing shortcuts without checking conflicts.

Use actual user interaction and monotonic elapsed time for inactivity; do not count background API responses, media playback or timer ticks as user activity. Respect suspend/resume and OS session-lock events where the platform exposes them. On startup, when enabled, begin locked even after a crash or forced termination. Synchronize lock state across all windows; newly opened windows must respect the existing lock.

Decide how timers behave independently of unlocking: existing study activity timing must continue according to its established persisted timing rules and must not be silently finished or paused by locking. Hide private task/reminder details while locked. Do not change existing schedules, records or study metrics.

## 7. Failed PIN attempts and rate limiting

Validate credentials only in the trusted process (desktop) or appropriately authenticated trusted service (web, for server-managed verification). Use constant-time comparison when comparing fixed-length verifier bytes. Do not reveal whether a PIN was nearly correct. Return concise incorrect-PIN feedback and remaining wait duration when applicable.

Suggested default: allow five consecutive failed attempts, then impose a 30-second cooldown. Increase cooldown exponentially after additional failures, with a reasonable cap such as 15 minutes. Persist failed-attempt state and cooldown securely enough that restarting the application does not simply reset it. Reset counters after successful verification. Account for clock changes where practical; avoid permanent denial of access due to time errors. Rate-limit recovery attempts as well.

Never automatically delete notes, wipe the vault or erase the database after incorrect PIN attempts. Explain that application-side cooldowns do not prevent offline guessing of stolen encrypted files.

## 8. Safe Notes location and interface

In General Notes library sidebar, add a Safe Notes item with a lock icon, alongside All Notes, Pinned Notes, Recently Edited, folders and Trash. Clicking Safe Notes when locked opens a dedicated unlock view. No private note title, folder name, tag, content, thumbnail, search result, count (unless explicitly permitted), or attachment name should be displayed before unlocking.

When unlocked, the Safe Notes library provides New Safe Note, New Safe Folder, Search Safe Notes, Lock Vault and the normal note management controls. Show a subtle lock indicator in the header and in the editor. Use the same Notes editor, not a simplified text-only substitute.

A safe note must support the existing implemented Notes capabilities: continuous rich-text typing, optional movable/resizable boxes, equations, tables, internal links, attachments, child-note shared content, display modes and layout metadata. Preserve all supported formatting and layout during encryption/decryption. Features not yet available in the regular Notes editor should be documented as dependencies, not falsely declared complete.

Safe Notes should be excluded from regular All Notes, global Pinned Notes, Recently Edited, global search, Quick Access history, Home previews, global clipboard history, analytics content indexing, normal trash and external AI integrations by default, even when the vault is unlocked. Provide separate vault-only search, pinning, recent notes and trash within the unlocked vault.

## 9. Create and move safe notes

Provide two entry points:

1. Safe Notes → New Safe Note.
2. Existing normal note context menu or editor menu → Move to Safe Notes.

For an existing note, show a confirmation explaining which related notes, shared content and attachments will move and how references will be affected. Verify the PIN if the vault is locked. Encrypt and validate the complete content before retiring the ordinary record. Use a transactional migration or an explicit recoverable staged workflow for database and file operations. On failure, preserve the original note and report the error. Never silently lose content.

If the note has shared child-note content, backlinks, linked documents or shared attachments, resolve the entire confidentiality boundary before moving it. Either move the required dependency closure into the vault, detach a user-approved encrypted copy while explaining what remains ordinary, or block the move with a clear explanation. Do not leave a normal parent box or public preview able to read a protected child note. Ordinary references to safe notes must reveal no confidential title or preview and cannot unlock the vault automatically.

Add Move to General Notes inside the unlocked Safe Notes context menu. Require current PIN verification and explicit confirmation that the note and its selected dependencies will become ordinary, unencrypted workspace content. Do not automatically downgrade protected content because a user drags it to a normal folder.

Do not promise that moving previously unencrypted notes securely erases all remnants. Old SQLite pages/WALs, cached files, undo history, exports, backups and filesystem snapshots may retain plaintext. Remove reachable stale copies and indexes where safe, identify affected existing backups, and explain that previously created copies cannot be retroactively encrypted. New notes created directly in Safe Notes should never be persisted as plaintext by the app.

## 10. Encryption architecture (desktop)

Distinguish application access control from data encryption. The application PIN alone must not be marketed as whole-database encryption. Ordinary application records remain under their existing storage model unless a separately authorized full-database encryption migration is implemented. The Safe Notes vault MUST use real authenticated encryption at rest.

Use established cryptographic libraries or the platform's supported cryptographic primitives. Prefer AES-256-GCM (or a well-supported equivalent authenticated-encryption primitive such as XChaCha20-Poly1305). Generate a random 256-bit vault data-encryption key with a cryptographically secure random generator. Use a unique random nonce for each AES-GCM encryption under a given key (96-bit nonce for GCM), and persist nonce, tag, ciphertext, key identifier and format version as needed. Bind record identity, record type and format version through authenticated associated data with an unambiguous canonical encoding. Never reuse a nonce/key pair or accept unauthenticated plaintext on decryption failure.

Use a memory-hard KDF such as Argon2id via a supported audited implementation or Node's asynchronous scrypt for PIN-derived protection. Use a fresh random salt, versioned parameters and a target work factor measured on the intended laptop. Use domain separation for any independent verifier and key-wrapping derivations. Do not invent a cryptographic algorithm. If using a library, ensure it is compatible with the Electron packaging environment and verify production builds. Never silently downgrade to a fast hash on unsupported platforms.

Wrap the random vault key using a PIN-derived key with authenticated encryption, optionally strengthened by an OS-protected device secret. On Windows, Electron safeStorage/DPAPI can help protect a device secret at rest when supported. It is not a substitute for PIN verification, and it does not protect against every process running as the same Windows user. Fail clearly if a required OS-backed secure storage mechanism is unavailable; do not silently choose an insecure fallback. Explain device-bound portability limitations. Prefer separate recovery-key wrapping so encrypted backups can be restored on another device.

A 6-digit PIN has only one million possible values. A PIN alone is weak against determined offline guessing if an attacker steals the relevant encrypted key material and verifier. Use OS-backed protection where appropriate and offer a strong passphrase or independently generated high-entropy recovery key. Do not claim military-grade or unbreakable security. Protect against the specified threats, not malware with full access to an unlocked computer, operating-system compromise or all forensic recovery.

## 11. What must be encrypted

Encrypt all confidential Safe Notes payloads, including titles, body, folder names, tags, equations and LaTeX source, object geometry and styling metadata, internal references, note previews, document history, thumbnails and attachments. Encrypt confidential attachment filenames and MIME metadata where practical. The database may store only the minimum operational plaintext metadata necessary for identifying encrypted records, e.g. opaque IDs, format versions, salts, nonces, tags and timestamps if required. Document any visible metadata and why it is necessary.

Do not store decrypted notes in an ordinary notes table, FTS index, browser cache, service worker cache, temp file, clipboard history, undo log, analytics event, diagnostic dump or plaintext recovery journal. Use vault-only search after decryption within the unlocked session. Keep external URL previews, remote embeds and AI processing disabled for safe notes by default; require explicit user consent if any action sends confidential information to an external service. Never automatically send vault contents to an AI model or third-party API.

For attached PDFs/images and media, provide authorized decrypted streaming or memory-backed display where supported; revoke temporary object URLs and clear viewers on lock. Avoid plaintext disk temp files. If a format cannot be securely handled, disable its protected preview with a clear explanation rather than weakening the vault.

## 12. Trusted-process authorization and key lifecycle

Keep PIN verification, vault key unwrapping, encryption, decryption and protected file access in the Electron main process or a narrowly scoped trusted service. The renderer must not have unrestricted Node.js, database or filesystem access. Preserve context isolation, sandboxing and validated preload IPC. Validate all IDs, types, sizes, paths and operation scopes. Protected endpoints must check current lock state on every call; do not accept an unlock flag supplied by the renderer.

Provide narrowly scoped commands for application lock/unlock, vault lock/unlock, credential changes, safe note CRUD, protected attachments, safe search and explicit authorized export. Do not provide arbitrary SQL, file reading, shell execution or raw key access. Never transmit the unwrapped vault master key to the renderer in an ordinary editing flow.

Keep unwrapped keys and plaintext only for the active unlocked session. On lock, cancel or invalidate outstanding reads, block new operations, clear authorized session state, close vault-related windows, drop references to decrypted data and zero mutable key buffers where feasible. JavaScript runtimes and the OS do not guarantee complete RAM erasure; document this limitation. Reject stale asynchronous responses or autosave requests from a prior unlock session. A locked vault must not be unlocked by opening a deep link.

## 13. PIN changes and disabling protection

Changing the application PIN requires verification of the current PIN. If the vault uses the same PIN, rewrap its existing random vault key under the new credential without decrypting and rewriting every note. Verify the new wrapping before committing the credential transition. Use a versioned atomic transaction or recoverable staged transition; a crash must not make the vault inaccessible. Preserve recovery-key access unless the user explicitly rotates it.

If the vault uses a separate PIN, changing the application PIN must not change it. If disabling application lock while the vault uses the shared PIN, retain that PIN as the vault credential or guide the user through safely setting a new vault PIN before disabling application protection. Never disable vault authentication or decrypt the vault automatically.

If the optional separate PIN feature is unsupported, clearly omit it rather than displaying an inactive or insecure control.

## 14. Recovery and forgotten PIN

During vault setup, offer a cryptographically generated high-entropy recovery key that can separately unwrap the vault data key. Display it only during authorized setup/rotation and require the user to confirm they have saved it. Do not automatically upload it, send it by email or keep a plaintext copy in application settings. Show guidance for storing it outside the same device. If exporting a recovery key file, require an explicit user-selected destination and warn that possession of it grants recovery access. Do not use security questions as the sole recovery method.

Implement a recovery-key verification and PIN reset workflow that preserves existing encrypted notes when the correct recovery key is available. If a user declines recovery setup, warn clearly that forgetting the PIN may cause permanent vault loss. A forgotten PIN without a valid recovery mechanism must not be bypassable using a backdoor. Any destructive vault reset must be separate, explicitly confirmed, and explain that encrypted data may become permanently unrecoverable. Never reset the vault automatically on failed authentication.

For ordinary application lock recovery, use a documented, separately authorized recovery path appropriate to the platform. Do not falsely claim a PIN can always be recovered. Resetting ordinary application access must not grant access to encrypted Safe Notes. Test recovery on a disposable workspace before making it available to real users.

## 15. Export, clipboard, trash, backup and restore

Safe Notes native exports and backups must be encrypted by default. Include encrypted record payloads, attachments, required key-wrapping metadata, version and integrity information. Never include a plaintext vault key, PIN or decrypted content in automatic backups. If device-bound secrets are involved, provide a supported recovery-key route for cross-device restoration. Verify that restore on the intended device and recovery restore on a different device work before claiming portability.

Permit explicit plaintext PDF, DOCX, HTML, TXT or other supported exports only while unlocked, after fresh PIN verification and a warning that the exported file is no longer protected by Procurator. Never export or print safe notes through global quick actions without that authorization. Do not promise protection after copying or sharing a plaintext export. Preserve the existing Notes export behavior and format limitations for authorized exports.

Allow ordinary text copy when the user deliberately chooses it while unlocked, with clear clipboard privacy guidance. Never add copied safe-note content to Procurator's persistent global clipboard history. Optional automatic OS clipboard clearing may be offered only when technically supported and only if the clipboard still contains the app's previously copied value; do not erase unrelated user clipboard content or claim to clear other applications' clipboard history.

Keep deleted safe notes in a vault-only encrypted recycle bin. Require unlocking to list or restore them. Permanent deletion requires explicit confirmation and must not destroy content still referenced by another safe note. Document limits of physical deletion on SSDs and backups.

## 16. Notifications, search, AI and privacy

While the application is locked, show generic notification text or suppress sensitive previews. While only Safe Notes is locked, ordinary app notifications may continue normally; safe-note notifications must not reveal confidential details. Do not generate safe-note content in ordinary dashboards, global recent items, universal search or analytics.

Exclude Safe Notes from all AI/MCP/API read and write scopes by default, even while the vault is open. Do not expose a general vault-unlock tool to external AI clients. Any future explicit content-sharing feature must be separately approved, narrowly scoped and clearly explain the recipient and data disclosed.

OS screenshot prevention, if supported, is best effort and optional. Do not claim that screenshots, screen recording, clipboard managers, malware or an administrator can be universally blocked. Lock on sleep or OS session lock; consider privacy on task-switcher previews where the platform permits.

## 17. Data model, migration and failure handling

Extend the existing database using safe versioned migrations. Suggested concepts (adapt names to repository): security settings, versioned credential verifiers and cooldowns, vault key envelopes, encrypted vault records, encrypted attachment metadata/blob references and encrypted trash. Do not duplicate an existing working security schema. Keep ordinary note records and protected records logically isolated, with stable opaque IDs and carefully validated relationships.

Create a recoverable backup before incompatible migrations. Avoid destructive migration steps until encrypted copies and references have been validated. If decryption/authentication fails, surface a safe error, preserve ciphertext and do not overwrite it with empty content. If storage becomes unavailable, fail closed for protected reads. Do not show a success state until persistence is confirmed. Do not log secrets, plaintext note data, derived keys or raw request bodies containing credentials.

## 18. Mandatory automated and manual tests

Use a disposable database and test files, never actual user notes. Test:

- PIN setup, confirmation mismatch, invalid characters, leading zero, wrong PIN, correct PIN, cooldown, restart bypass prevention and PIN change.
- Application lock on startup, inactivity, manual command, sleep/session lock where testable, multiple windows, deep links, global shortcuts, direct IPC reads and writes while locked.
- Unlocking the app does not unlock the vault; vault lock does not unnecessarily lock the ordinary workspace.
- Creating, editing, renaming, moving, pinning, searching, deleting and restoring safe notes inside the unlocked vault.
- Rich text, equations, attachments, canvas geometry, box state and shared child-note data survive encrypted persistence and restart.
- Wrong PIN, modified ciphertext, invalid authentication tag, wrong associated data and corrupted files never yield protected content or overwrite original ciphertext.
- Different encryptions use unique nonces; keys and salts come from secure randomness; KDF parameters persist and can be migrated safely.
- Database, WAL/journal, managed storage, indexes, history, clipboard history and backup inspection show no newly created safe-note plaintext in app-controlled persistent locations.
- Global search, home previews, ordinary notes list, recents, normal trash, notification previews and AI/MCP interfaces never disclose vault data.
- Late read/autosave response after locking, interrupted move operation, interrupted credential change, migration failure and lost connectivity where applicable.
- Correct recovery key restores access; wrong key fails; ordinary app lock reset does not bypass vault; backup restore preserves encrypted records.
- Encrypted exports contain no plaintext; explicitly authorized plaintext export works and is clearly labeled.
- Existing normal notes, settings, themes, academic file management, navigation and session timers are not broken.

Run existing type checking, linting, unit/integration tests, production builds and actual Electron interaction checks wherever supported. Do not mark unexecuted tests as passed. Include test commands, measured results and remaining limitations. Do not claim cryptographic security certification or a professional penetration test merely because automated tests pass.

## 19. Hosted web edition (Hatchable or equivalent)

If implementing in the hosted web version rather than Electron, keep platform sign-in and server-side per-user authorization. The app PIN is an additional reauthentication/privacy lock; it must never replace authenticated accounts or tenant isolation. Never store PINs or raw vault keys in localStorage, and never implement a client-only modal as the only protection for server-side data. Do not put owner credentials, private notes or keys into public/static files.

For genuine client-side confidential Safe Notes, encrypt payloads in the browser with a supported audited KDF and Web Crypto authenticated encryption, keep decrypted keys only in session memory, and send ciphertext to authenticated per-owner APIs. If only PBKDF2 is supported without a safely vendored memory-hard KDF, use a versioned, suitably calibrated high work factor and prefer a strong vault passphrase in addition to or instead of a short PIN. Clearly explain the limits of low-entropy PINs, absence of desktop DPAPI, trusted browser code, XSS and malicious or compromised hosting. No claim of end-to-end encryption is allowed unless the server does not receive vault plaintext or decryption keys in the implemented design. Do not expose decrypted data in logs, caches, preview routes or analytics. Enforce appropriate CSP and safe rendering of rich text and embeds.

Where the platform cannot support a requested security property, document the limitation and do not enable the feature as a falsely secure vault. Keep the hosted app private by default. The Windows application and hosted edition are separate deployment targets; do not claim that they share local data or sync without implementing and testing that integration.

## 20. Final acceptance and execution instructions

Begin with an audit of the real codebase. Implement secure credential setup and application lock enforcement, then the encrypted Safe Notes vault and its integration into the existing Notes library/editor. Complete migration, recovery, export, locking and isolation tests. Preserve the six theme presets, eight accent presets, adaptive colour engine, existing dashboard positions and all working modules.

Completion requires a real PIN workflow, main-process/server authorization, separate vault unlock, authenticated encrypted persistence, no ordinary search/preview leakage, safe recovery behavior and actual verification. A UI prototype, localStorage PIN, Base64-encoded note, fake encryption, or a backend helper without a connected interface is not acceptable.

Do not stop at a design document. Implement the changes in the existing repository. Report modified files, migrations, chosen cryptographic primitives and threat model, credential and key storage, recovery workflow, actual tests executed, known limitations, and launch instructions. If the environment blocks a secure implementation, leave the feature disabled or clearly marked unavailable, preserve user data and state precisely what remains. Do not silently weaken security to make a demo appear complete.
