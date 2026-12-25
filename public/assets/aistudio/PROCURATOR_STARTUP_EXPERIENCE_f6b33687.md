# PROCURATOR — CINEMATIC STARTUP EXPERIENCE

## 1. Primary objective

Implement a professional, cinematic startup splash screen and customizable opening video in the existing Procurator application.

Modify the existing application without rebuilding it from scratch. Preserve all existing functionality, database records, notes, attachments, themes, preferences and managed storage.

Inspect the current architecture before implementing any changes.

## 2. Startup sequence

Whenever Procurator is launched, execute the following sequence:

1. Launch a lightweight startup screen.
2. Play the selected startup video or logo animation.
3. Initialize the application simultaneously in the background.
4. Verify that essential application services are ready.
5. Smoothly fade out the startup screen.
6. Display the main dashboard or configured startup page.

The startup animation must play only once per application launch, not when navigating between modules.

The main application must never flash behind the startup screen.

## 3. Visual design

Create a premium cinematic experience inspired by professional desktop applications.

### Design requirements

- Premium dark background.
- Existing original Procurator logo.
- Smooth logo fade-in animation.
- Subtle lighting and glow effects.
- Professional typography.
- Minimal indeterminate loading indicator.
- Smooth fade-out transition.
- Optional application version at the bottom.

Display the following branding when appropriate:

**PROCURATOR**

**One Workspace. Complete Control.**

Do not redesign, regenerate, recolour or replace the existing Procurator logo.

If a startup video is selected, treat it as a self-contained cinematic experience by default. Do not unnecessarily overlay the application name, tagline or logo.

## 4. Custom startup video

Support locally stored videos in the following formats:

- MP4 — preferably H.264.
- WebM — preferably VP8 or VP9.

Use a dedicated default asset location such as:

`public/assets/startup/procurator-intro.mp4`

Adapt this path to the actual repository structure.

### Video playback requirements

- Offline playback.
- Hardware acceleration wherever supported.
- Preserve the original aspect ratio.
- Responsive video scaling.
- No playback controls.
- No looping.
- Muted by default.
- No external hosting dependencies.
- No visible distortion.
- No unnecessary black borders.
- No duplicate branding.

Support a replaceable default video that can be changed in future application builds without modifying the playback logic.

Include the default video in both the Windows installer and portable EXE when the video asset is available.

## 5. Background initialization

Use the startup video playback period to perform essential application initialization.

Initialize:

- SQLite database.
- Database schema compatibility and migrations.
- Backend server and essential services.
- User preferences.
- Custom themes.
- Application settings.
- Security and application-lock status.
- Dashboard data.
- Essential metadata and indexes.
- Recently accessed workspace information, where required.

Do not unnecessarily preload every module, textbook, attachment, image or PDF.

Respect the existing application-lock security boundary. Never load protected workspace information before successful authentication.

Do not use artificial percentage-based loading indicators.

Instead, display accurate initialization status messages such as:

- Initializing workspace...
- Connecting to local database...
- Checking database compatibility...
- Loading preferences...
- Restoring your workspace...
- Preparing dashboard...
- Workspace ready.

Only display messages corresponding to actual initialization operations.

## 6. Startup synchronization

Implement two independent readiness conditions:

- Startup animation completed or skipped.
- Essential application initialization completed successfully.

The main application should become visible only when both conditions are satisfied.

If the video finishes before initialization, display its final frame or the static Procurator loading screen.

If initialization finishes before the video, allow the video to finish normally unless the user skips it.

Do not allow skipping the video to bypass database initialization.

Prevent:

- Duplicate startup windows.
- Startup race conditions.
- Repeated initialization.
- Multiple backend processes.
- Duplicate dashboard windows.
- Premature dashboard visibility.

If initialization genuinely fails, display a meaningful error with appropriate recovery options rather than opening a partially initialized workspace.

## 7. Electron integration

Inspect the existing Electron architecture and desktop packaging configuration.

If Electron is used:

- Create a lightweight splash BrowserWindow.
- Keep the primary application window hidden during initialization.
- Initialize the backend while the splash window is active.
- Wait for the renderer to confirm essential initialization.
- Show the primary window only when ready.
- Close and destroy the splash window.
- Release all associated video playback resources.

Maintain Electron security best practices, including context isolation, sandboxing, restricted IPC and disabled renderer Node.js integration.

Preserve the existing single-instance application behaviour.

If the application is running in a browser-based development environment, implement an equivalent startup overlay without requiring Electron-specific APIs.

## 8. Startup Experience settings

Add a dedicated section under:

**Settings → General → Startup Experience**

Include the following controls:

| Setting | Available options |
|---|---|
| Startup animation | Enabled / Disabled |
| Startup style | Cinematic video / Animated logo / Static logo |
| Startup video | Choose or replace local video |
| Preview | Preview current startup experience |
| Restore default | Restore original startup configuration |
| Startup audio | Enabled / Disabled |
| Skip button | Enabled / Disabled |
| Reduced motion | Respect operating-system accessibility preferences |
| Video scaling | Fit / Fill |
| Branding overlay | Automatic preference / Show / Hide |
| Application version | Show / Hide |

Make the settings interface consistent with Procurator's existing design system and custom theme engine.

### Video information

When a video is selected, display available metadata:

- Filename.
- File format.
- File size.
- Duration.
- Resolution.
- Preview thumbnail, where available.

Allow the user to replace or remove the selected custom video.

Changes must be saved permanently and applied during the next application launch.

## 9. Video preview

Implement a startup preview that allows the user to experience the complete selected animation directly from Settings.

The preview must:

- Not restart Procurator.
- Not reload the database.
- Not close the current workspace.
- Not interrupt an active study timer.
- Support closing and replaying the preview.
- Respect configured audio and accessibility settings.
- Release video resources when closed.

Do not simulate fake database initialization during preview mode.

## 10. Permanent video storage

Do not store user-imported startup videos inside the application installation directory.

Use the existing permanent application data directory with a dedicated subdirectory such as:

`procurator-data/startup/`

Example structure:

```text
procurator-data/
    database/
    attachments/
    notes/
    startup/
        preferences.json
        custom-intro.mp4
```

This is an illustrative structure. Preserve the application's actual existing data directory and database paths.

When a user selects a video, copy it into managed application storage.

The video must remain available even if the original video is renamed, moved or deleted.

### Import validation

- Accept MP4 and WebM only.
- Validate file extensions and actual file signatures.
- Validate playback compatibility where possible.
- Reject empty or invalid files.
- Set a reasonable maximum file size, initially 50 MB.
- Prevent unsafe file paths.
- Preserve the previous valid video if replacement fails.
- Never delete unrelated files.

## 11. Startup modes

### Mode A — Cinematic video

Play the selected custom or default video once while initializing Procurator.

Recommended duration: approximately three seconds.

### Mode B — Animated logo

When no video is available, provide a professional animation using the original Procurator logo.

Suggested animation timeline:

- 0–500 ms: Dark background fades in.
- 500–1,200 ms: Original logo smoothly appears.
- 1,200–1,800 ms: Application name appears.
- 1,800–2,200 ms: Tagline fades in.
- 2,200 ms onward: Loading indicator remains until initialization finishes.
- Final 250–350 ms: Transition into the application.

### Mode C — Static logo

Display the existing Procurator logo, tagline and loading indicator without unnecessary animations.

### Mode D — Animation disabled

Launch the application as quickly as possible without an artificial animation delay.

Keep essential initialization and security checks fully operational.

## 12. Skip functionality

Provide a minimal skip button in the bottom-right corner when skipping is enabled.

Support keyboard skipping using:

- Escape.
- Space.

Skipping must immediately stop video playback and release unnecessary playback resources.

If the application is still initializing, display the static loading screen until initialization finishes.

## 13. Failure handling

Provide reliable fallback behaviour for:

- Missing video.
- Corrupted video.
- Unsupported codec.
- Video decoding failure.
- Playback failure.
- Missing asset.
- Interrupted video import.
- Slow database initialization.
- Backend startup failure.
- Unexpected renderer failure.

If video playback fails, immediately switch to the static Procurator logo.

Implement a reasonable playback watchdog so that a broken video cannot indefinitely prevent application startup.

Never bypass essential application initialization merely because the video has failed.

## 14. Application update compatibility

This is a critical requirement.

Future Procurator updates must preserve:

- SQLite database.
- Notes.
- Attachments.
- Projects.
- Study records.
- Themes.
- Settings.
- Startup preferences.
- Imported startup videos.
- Managed application storage.

Never change the application identifier, permanent data directory or database location unnecessarily.

Ensure that Windows installers and portable executables continue using the existing permanent data directory.

Do not introduce destructive database migrations.

Any necessary database migration must be backward-conscious, versioned, validated and non-destructive.

## 15. Performance optimization

Optimize for the following Windows laptop configuration:

- Intel Core i5-13420H.
- 16 GB RAM.
- Integrated Intel graphics.
- Windows 11.

Requirements:

- Use native Chromium/Electron video decoding.
- Avoid heavy animation libraries when CSS is sufficient.
- Avoid unnecessary startup dependencies.
- Avoid repeatedly reading large videos into memory.
- Avoid permanent background video processes.
- Avoid loading every application module during startup.
- Release video resources after playback.
- Avoid unnecessary CPU and GPU usage.
- Avoid artificial startup delays when animation is disabled.

Recommended video specifications:

- Resolution: 1920 × 1080 or lower.
- Aspect ratio: 16:9.
- Frame rate: 30 FPS.
- Duration: 3–5 seconds.
- Recommended size: Below 5 MB.
- Codec: H.264 MP4 or compatible WebM.

## 16. Repository integration

Inspect the current repository and integrate the feature into its actual architecture.

For the existing Electron and React architecture, inspect relevant files such as:

- `desktop/main.cjs`
- `desktop/server.ts`
- `desktop/build.mjs`
- `src/App.tsx`
- `src/client/context/ProcuratorContext.tsx`
- `src/client/modules/SettingsModule.tsx`
- `src/client/components/ProcuratorLogo.tsx`
- `package.json`
- Windows packaging workflows.

Create additional modular files where appropriate.

Do not replace large existing files unnecessarily.

Reuse the existing logo component, settings design system, security architecture, initialization logic and backend services.

Maintain a single source of truth for startup preferences.

## 17. Testing requirements

Perform automated and manual testing for the following scenarios:

- Normal startup.
- Custom MP4 startup.
- Custom WebM startup.
- Offline startup.
- Animated logo startup.
- Static logo startup.
- Animation-disabled startup.
- Missing startup video.
- Corrupted startup video.
- Unsupported video codec.
- Slow database initialization.
- Backend initialization failure.
- Skip functionality.
- Disabled skip functionality.
- Startup audio enabled and disabled.
- Reduced-motion accessibility.
- Video preview.
- Preference persistence after restart.
- Custom video persistence after deleting the original source.
- Custom video persistence after application updates.
- Multiple simultaneous launch attempts.
- Existing application-lock functionality.
- Windows installer compatibility.
- Portable EXE compatibility.
- Existing database and attachment preservation.

Run the repository's available type checks, lint checks, automated tests, production build and desktop packaging tests.

Do not claim a test has passed unless it has actually been executed successfully.

## 18. Final implementation report

After completing the implementation, provide:

1. Implementation summary.
2. Files created.
3. Files modified.
4. Startup architecture.
5. Supported video formats.
6. Permanent storage location.
7. Startup performance measurements.
8. Automated test results.
9. Manual test results.
10. Windows packaging results.
11. Data preservation verification.
12. Remaining limitations.
13. Instructions for replacing the default startup video in future builds.

## 19. Final execution instructions

Do not merely provide an implementation plan, sample code or visual mock-up.

Implement the feature completely in the existing application.

Do not rebuild Procurator from scratch.

Do not remove existing features.

Do not reset existing application data.

Do not redesign the existing logo.

Do not introduce unnecessary dependencies.

If no startup video has been supplied, implement the complete video-selection functionality and use the animated original Procurator logo as the default fallback.

The final result must be a functional, customizable, professional cinematic startup experience integrated into Procurator.
