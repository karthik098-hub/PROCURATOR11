# PROCURATOR — COMBINED STARTUP CORRECTION PROMPTS

**Purpose:** Fix the missing official logo and the critical infinite-loading defect in the existing Procurator Windows application.

**Execution priority:** Treat the infinite-loading defect as release-blocking. Implement both prompts as one coordinated startup correction, not as two competing startup systems. Preserve all existing functionality and user data. Where requirements overlap, implement them once and verify them against both prompts. The source-code observations below are based on the audited commit `86293fc6319a95fe536cb173a88747bd73b4718a`; inspect the latest synchronized source before making changes.

---

# PROMPT 1 — FIX STARTUP LOGO AND SPLASH SCREEN

## 1. Critical defect

When launching the Windows EXE, the startup splash screen displays a blank white rounded square instead of the official Procurator logo.

The application name, tagline and loading animation appear, but the logo is missing.

Correct the actual asset-loading and packaging problem rather than simply changing the background colour or hiding the empty square.

## 2. Inspect the existing implementation

Inspect the following files:

- `electron/main.cjs`
- `electron/preload.cjs`
- `electron-builder.json`
- `src/App.tsx`
- `src/client/components/ProcuratorLogo.tsx`
- `src/client/components/StartupSplashScreen.tsx`
- `src/client/components/StartupSettingsPanel.tsx`
- `src/server/startupService.ts`
- `public/icon.png`
- `public/assets/aistudio/`
- `public/assets/startup/`

The native Electron splash screen currently attempts to load a logo using a hardcoded path inside `public/assets/aistudio/`.

However, the packaged application does not directly include this directory under the existing Electron Builder file configuration.

Additionally, the native splash HTML is loaded using a `data:` URL while referencing a local `file:` image.

Resolve both problems.

## 3. Reliable logo loading

Create a reliable, centralized branding asset system.

Requirements:

- Use the existing official Procurator logo.
- Do not redesign, replace or regenerate the logo.
- Use a stable asset filename instead of an AI Studio-generated hashed filename.
- Ensure the logo is included in the packaged Electron application.
- Support loading assets from the packaged ASAR archive or an explicitly configured resources directory.
- Resolve paths correctly in development and production environments.

For the native Electron splash screen, preferably read the packaged PNG using Node.js and embed it as a Base64 data URI directly into the splash HTML.

Example implementation approach:

```javascript
const logoBytes = fs.readFileSync(resolvedLogoPath);
const logoUri = `data:image/png;base64,${logoBytes.toString('base64')}`;
```

Adapt this approach to the actual repository architecture.

Never silently render an empty white container if the logo fails to load.

Use the existing packaged application icon as a fallback, after verifying that it contains the official branding.

If both assets fail, display a clean text-only fallback and record a diagnostic error.

## 4. Consistent branding

Ensure the same official Procurator logo appears correctly in:

- Native Electron startup window.
- React startup screen.
- Startup settings preview.
- Application header.
- Windows taskbar.
- Desktop shortcut.
- Start menu.
- Installer.
- Portable executable.
- About section.

Maintain a single authoritative branding asset wherever practical.

## 5. Splash screen visual design

Preserve the existing professional dark appearance.

Display:

- Official Procurator logo.
- Application name: PROCURATOR.
- Tagline: One Workspace. Complete Control.
- Smooth loading animation.
- Actual initialization status.
- Optional application version.

Requirements:

- Maintain the original logo aspect ratio.
- Preserve image quality.
- Avoid stretching or clipping.
- Eliminate blank white placeholders.
- Support high-DPI displays.
- Maintain accurate horizontal and vertical alignment.
- Use subtle fade-in and fade-out transitions.

Do not unnecessarily redesign the existing startup screen.

## 6. Fix startup transition reliability

Audit the interaction between the native Electron splash window and the React startup screen.

Prevent:

- Splash screen freezing.
- Endless loading animations.
- Duplicate startup screens.
- Duplicate logo animations.
- Black or white flashes.
- Main dashboard remaining hidden after initialization.
- Splash window remaining above the main application.

Review the React fade-out effect carefully.

Changing `fadingOut` must not trigger effect cleanup that cancels the scheduled `onFinished()` callback.

Ensure startup completion is handled exactly once.

Register required IPC handlers before the renderer can invoke them.

Close the native splash window and reveal the main application reliably after the required initialization has completed.

## 7. Preserve custom startup video functionality

Maintain support for:

- MP4 startup videos.
- WebM startup videos.
- Animated logo mode.
- Static logo mode.
- Disabled startup animation mode.

Custom videos must continue to be configurable through Settings.

If the video already contains the Procurator logo and application name, do not display duplicate branding overlays.

Handle:

- Missing video files.
- Corrupted videos.
- Unsupported video formats.
- Playback failure.
- Autoplay restrictions.
- Buffering delays.
- Videos that load but fail to finish playing.

Automatically fall back to the official animated logo when necessary.

Skipping the startup video must not bypass essential database initialization or security checks.

## 8. Startup progress and error handling

Display meaningful initialization messages based on actual application state:

- Starting Procurator...
- Starting local server...
- Connecting to database...
- Checking database compatibility...
- Loading preferences...
- Preparing workspace...
- Workspace ready.

Do not simulate completed initialization stages.

Implement a startup watchdog that begins when the application launches, rather than depending entirely on the renderer's `ready-to-show` event.

If initialization fails, display a clear error message with appropriate recovery options.

Provide:

- Retry.
- View startup diagnostics.
- Close application.

Never reset the user's database to resolve a startup failure.

## 9. Electron packaging correction

Update the Electron Builder configuration and asset resolution as necessary.

Ensure all required branding assets are included in:

- Development builds.
- Production builds.
- ASAR packages.
- Windows installer EXE.
- Portable Windows EXE.

Do not disable Electron sandboxing, context isolation or browser security to make the logo load.

Preserve:

- Existing application ID.
- Existing Windows data directory.
- Existing database.
- User preferences.
- Custom startup videos.
- Previous Electron Builder artifact naming corrections.

## 10. Mandatory verification

Test the following scenarios:

1. Launch from the development environment.
2. Launch the packaged Windows application.
3. Launch the Windows installer version.
4. Launch the portable EXE.
5. Launch without internet access.
6. Launch with the primary logo asset unavailable.
7. Launch with a missing startup video.
8. Launch with a corrupted startup video.
9. Skip the startup animation.
10. Launch with startup animation disabled.
11. Launch with slow database initialization.
12. Launch when the local server fails to initialize.
13. Verify startup settings preview.
14. Verify application upgrade preserves custom startup preferences.
15. Verify the dashboard opens without duplicate splash screens.

Capture an actual screenshot of the corrected packaged application startup screen.

A successful TypeScript check alone is not proof that the packaged logo loads correctly.

## 11. Final execution

Implement the actual correction.

Run TypeScript checks, regression tests and production builds.

Inspect the packaged application to confirm the required logo assets are present.

Generate a fresh Windows installer and portable executable.

Synchronize all corrected source files to GitHub.

Report the root cause, modified files, actual test results, build status and any remaining limitations.

Do not declare the issue resolved until the official Procurator logo is visibly rendered in the packaged Windows application's startup screen.

---

# PROMPT 2 — CRITICAL STARTUP FAILURE AND INFINITE LOADING CORRECTION

## 1. Critical production bug

The packaged Windows application remains stuck on the startup splash screen for more than one hour.

Observed behaviour:

- Blank white square instead of the official logo.
- Application title and tagline appear.
- Loading animation continues indefinitely.
- Main dashboard never appears.
- No error message is displayed.
- No recovery controls are available.

Treat this as a release-blocking production defect.

Prioritize this correction above all other feature development.

## 2. Investigate the actual startup sequence

Inspect:

- `electron/main.cjs`
- `electron/preload.cjs`
- `electron-builder.json`
- `src/App.tsx`
- `src/client/components/StartupSplashScreen.tsx`
- `src/client/context/ProcuratorContext.tsx`
- `src/server/startupService.ts`
- `server.ts`
- Database initialization and migration utilities.
- API client initialization.
- Production server bundling.
- Windows packaging workflow.

Trace the complete startup sequence from launching the EXE to displaying the dashboard or application lock screen.

Do not assume that the problem is caused only by the startup animation.

## 3. Fix the React startup completion defect

The current splash-screen implementation contains logic equivalent to:

```typescript
if (isReadyConditionMet && !fadingOut) {
  setFadingOut(true);

  const timer = setTimeout(() => {
    onFinished();
  }, 350);

  return () => clearTimeout(timer);
}
```

The effect depends on `fadingOut`.

Updating `fadingOut` can trigger the effect cleanup and cancel the completion timer before `onFinished()` executes.

Correct this lifecycle defect.

Requirements:

- Startup completion must execute exactly once.
- State changes must not cancel the required completion callback.
- Parent component rerenders must not interrupt startup completion.
- Use stable callbacks and appropriate references.
- Clean up timers safely.
- Support React Strict Mode.
- Prevent duplicate IPC readiness signals.

Add a dedicated regression test for this defect.

## 4. Replace the fragile startup architecture

Implement an explicit startup state machine.

Required states:

```text
STARTING
    ↓
CHECKING_DATA_DIRECTORY
    ↓
STARTING_BACKEND
    ↓
WAITING_FOR_BACKEND
    ↓
CHECKING_DATABASE
    ↓
INITIALIZING_SECURITY
    ↓
LOADING_WORKSPACE
    ↓
RENDERER_READY
    ↓
READY
```

Every initialization stage must also support transition to a controlled `FAILED` state.

Do not allow the application to remain indefinitely in an initialization state.

Separate essential initialization from optional visual animation.

A logo, video or animation failure must never prevent an otherwise healthy application from opening.

## 5. Correct the Electron startup watchdog

The current watchdog is created inside:

```javascript
mainWindow.once('ready-to-show', ...)
```

This is insufficient because the watchdog never starts if the renderer fails before emitting `ready-to-show`.

Implement an independent startup watchdog beginning immediately when the Electron application starts.

Monitor:

- Backend process creation.
- Backend process exit.
- Backend process errors.
- HTTP readiness.
- Renderer navigation.
- Renderer crashes.
- Renderer responsiveness.
- IPC readiness acknowledgement.
- Database initialization.
- Workspace bootstrap.

Handle:

- `did-fail-load`
- `render-process-gone`
- `unresponsive`
- Backend process `error`
- Backend process `exit`
- Unhandled startup promise rejections.

Ensure the native splash window cannot remain open indefinitely.

## 6. Implement bounded initialization

Use configurable startup timeouts with reasonable defaults.

Suggested defaults:

| Operation | Timeout |
|---|---:|
| Optional logo animation | 3 seconds |
| Initial video loading | 5 seconds |
| Individual backend readiness request | 3 seconds |
| Backend startup | 30 seconds |
| Renderer initialization | 30 seconds |
| Overall ordinary startup watchdog | 60 seconds |

Allow legitimate database migrations and recovery operations to take longer when measurable progress is being reported.

Never terminate an active database migration unsafely merely because a timer expires.

If an operation stalls, identify the failing stage and display recovery options.

## 7. Fix backend initialization

Verify that the packaged application contains and can execute:

```text
dist/server.cjs
```

Check:

- Production dependencies.
- Native SQLite compatibility.
- Database directory permissions.
- ASAR compatibility.
- Required environment variables.
- Port availability.
- Backend process creation.
- Local HTTP connectivity.
- Database migration completion.
- Server readiness endpoint.

Add individual HTTP request timeouts.

Do not rely only on checking elapsed time after a request eventually responds.

Capture backend stdout and stderr.

Handle unexpected backend termination immediately.

Do not silently swallow backend startup errors.

## 8. Fix IPC initialization

Register all required IPC handlers before loading the renderer.

Ensure:

- `procurator:app-ready` is registered before invocation.
- Readiness acknowledgement is reliable.
- IPC errors are logged.
- Renderer and main-process readiness states remain synchronized.
- Duplicate readiness signals are harmless.
- Renderer reloads do not leave the application hidden.

Do not silently discard readiness failures using empty catch handlers.

## 9. Correct security-first initialization

Inspect the workspace bootstrap logic.

The current implementation can catch initialization failures and still set:

```typescript
setStartupStatusMessage('Workspace ready.');
setLoaded(true);
```

This must not occur when essential initialization has failed.

Only declare the workspace ready after successful initialization.

If the application is locked, display the legitimate application lock screen.

Never bypass:

- Application authentication.
- Safe Notes protection.
- Database compatibility checks.
- Required migrations.
- MCP security restrictions.

A startup timeout must not unlock protected data.

## 10. Remove animation dependency

The startup animation must be optional.

Once the application is genuinely ready, it must be possible to open the dashboard or lock screen even if:

- The logo cannot load.
- The video is missing.
- The video is corrupted.
- Video autoplay fails.
- Video playback stalls.
- CSS animation fails.
- The splash component encounters a rendering error.

Provide a visible Skip Animation button.

Skipping animation must not skip essential initialization.

Avoid requiring both the native Electron splash and the React splash to finish separate animations.

Use one coordinated startup lifecycle.

## 11. Correct the missing logo

The current native splash screen references a hardcoded AI Studio asset path that is not directly included in the existing Electron Builder file list.

Use the existing official Procurator logo from a verified packaged asset.

Prefer embedding the image as a Base64 data URI:

```javascript
const logoBytes = fs.readFileSync(resolvedLogoPath);
const logoUri =
  `data:image/png;base64,${logoBytes.toString('base64')}`;
```

Use a stable asset filename.

Verify that the image is present inside the packaged application.

Do not regenerate or redesign the official logo.

If image loading fails, use a text-only fallback instead of displaying an empty white square.

## 12. Implement a startup recovery screen

If startup cannot complete, replace the endless loading animation with a recovery screen.

Example:

```text
PROCURATOR

Unable to initialize workspace.

Failed stage: Starting local database
Error code: STARTUP_DATABASE_TIMEOUT
Elapsed time: 60 seconds

[Retry Startup]
[View Diagnostics]
[Open Data Folder]
[Close Application]
```

Display the actual failure reason.

Recovery actions must remain responsive.

Do not automatically delete, recreate or reset the existing database.

## 13. Persistent startup diagnostic logs

Create persistent startup logs inside the permanent Procurator data directory.

Suggested location:

```text
%APPDATA%\Procurator\logs\startup.log
```

Respect custom data-directory configurations.

Record:

- Application version.
- Startup timestamp.
- Packaged or development environment.
- Startup state transitions.
- Duration of each stage.
- Logo asset availability.
- Backend process status.
- Backend stdout and stderr.
- HTTP readiness results.
- Database initialization results.
- Renderer loading errors.
- IPC readiness results.
- Timeout reasons.
- Final startup outcome.

Never log passwords, bearer tokens, Safe Notes content or other confidential information.

Implement log rotation to prevent unlimited growth.

## 14. Add safe startup mode

Implement a recovery launch option such as:

```powershell
Procurator.exe --safe-mode
```

Safe mode must:

- Disable startup videos.
- Disable optional animations.
- Disable nonessential startup integrations.
- Avoid unnecessary background processing.
- Preserve all existing user data.
- Retain authentication and security checks.
- Open the dashboard or lock screen when essential initialization succeeds.
- Display meaningful diagnostics if initialization fails.

Do not interpret safe mode as permission to bypass application security.

## 15. Preserve all existing functionality

Do not remove or damage:

- Notes.
- Academic files.
- Projects.
- Reminders.
- Recurring tasks.
- MCP tools.
- Appearance preferences.
- Custom startup videos.
- Database records.
- Existing application identity.
- Stable Windows data directory.
- Installer and portable executable support.

Do not reset the workspace.

## 16. Mandatory startup regression tests

Test the following scenarios:

1. Normal cold startup.
2. Startup with an existing populated database.
3. Startup without internet access.
4. Startup with the logo missing.
5. Startup with a corrupted logo.
6. Startup with a missing video.
7. Startup with a stalled video.
8. Startup with animation disabled.
9. Startup with animation skipped.
10. Startup when port 3000 is occupied.
11. Startup when the backend process crashes.
12. Startup when the backend readiness endpoint hangs.
13. Startup when the renderer fails to load.
14. Startup when IPC readiness fails.
15. Startup with slow database initialization.
16. Startup with an application lock enabled.
17. Startup after upgrading from an older version.
18. Startup using safe mode.
19. Startup with the Windows installer version.
20. Startup using the portable executable.

For every failure scenario, verify that the application displays a controlled error or recovery screen instead of loading indefinitely.

## 17. Actual Windows verification

Generate a new Windows installer and portable EXE.

Launch the actual packaged application on Windows.

Measure:

- Time until splash screen appears.
- Backend initialization time.
- Database initialization time.
- Renderer initialization time.
- Time until dashboard or lock screen appears.
- Total startup time.

Capture screenshots and startup logs.

Do not use successful compilation or existing backend tests as proof that the packaged application opens correctly.

## 18. Final execution instruction

Implement the actual source-code corrections immediately.

Do not create only a report or implementation plan.

Run all existing tests and the new startup regression tests.

Synchronize the corrected source code to GitHub.

Generate a fresh Windows installer and portable EXE.

Provide:

- Confirmed root cause.
- Modified source files.
- Actual regression test results.
- Startup performance measurements.
- Windows build status.
- Remaining limitations.

The application must never again remain on an infinite loading screen without displaying an actionable error.

---

# COMBINED IMPLEMENTATION AND RELEASE GATE

Apply both prompts together. Correct the startup lifecycle first, then integrate the verified official branding and optional video into that lifecycle. Do not create duplicate startup controllers or duplicate recovery screens.

The normal Electron multiprocess architecture must be preserved. A count of five processes alone does not establish a fault. Diagnose process roles, backend readiness, and renderer readiness instead of forcing the application into a single process.

Before modifying the application, inspect the current source and preserve the existing database and managed assets. Use disposable workspaces for failure injection and upgrade tests. Ensure retry does not start duplicate backends or interrupt active migrations unsafely. Preserve all previous packaging corrections and the stable application identity.

Run a fresh Windows build against the final synchronized commit. If the development environment cannot launch the packaged Windows EXE, explicitly report that Windows runtime verification is pending; do not claim the freeze is fixed based solely on compilation, a generated installer, or a documentation report. Provide the actual commit SHA, test evidence, build artifacts, and any unresolved blockers.
