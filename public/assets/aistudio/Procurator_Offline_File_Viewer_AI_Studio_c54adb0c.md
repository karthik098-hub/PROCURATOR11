# Procurator | Repair the in-app file viewer and extend format support

Work directly in the existing Procurator project. Implement and test the changes in this session. My priority is to click a file I already saved, read it inside Procurator while offline, close it and return to the same folder. No re-import, external app, download or internet connection should be required for supported formats. Preserve the existing design, themes, file IDs, attachments, database, bookmarks and reading history.

## 1. Reproduce the PDF failure first

My screenshot shows the viewer toolbar and file metadata but the content area says “Preview unavailable”.

- Filename displayed as “DSP SOLUTIONS PROAKIS.pdf” (6.6 MB)
- Exact exception — `this._requestsByChunk.getOrInsertComputed is not a function`

Read the project's AGENTS.md and confirm the following paths against the working tree. The GitHub version of Procurator 2.10.0 declares pdfjs-dist ^6.5.438 and bun.lock resolves 6.5.438. Its electron-builder.json selects Electron 35.1.5. In src/client/components/AuthenticatedPdfViewer.tsx the modern PDF.js API and worker are imported. Files larger than 2 MiB use AuthorizedPdfRangeTransport when the server honours the range probe. This case exercises code a small PDF may never reach.

Treat an unavailable Map method in the PDF.js worker as the leading hypothesis. Reproduce with a valid multipage PDF around 6.6 MiB, plus a small control. Use the original only if available. Record the installed PDF.js version, worker URL and version, actual renderer and worker runtime, stack trace and availability of Map.prototype.getOrInsertComputed in both contexts. Avoid logging file contents, tokens or private paths. A successful download or a passing server test alone cannot establish that a page rendered.

## 2. Repair the renderer and the worker together

- First try the matching compatibility builds from the same installed release. Verify both paths exist and that the pair works in the target runtime. For the current Vite component, the intended import pair is

```ts
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
```

- Use the same module for PDFDataRangeTransport, getDocument, TextLayer and all other PDF.js consumers. Keep TypeScript checks enabled. Confirm the emitted worker actually starts offline in the packaged app. Bundle required fonts, CMaps and WASM locally. Check asset paths, MIME types, CSP, stale cached bundles and API/worker version mismatches.
- If compatibility gaps remain, use a tested compatible runtime or a standards-compliant compatibility dependency loaded before PDF.js in each affected context, including the worker. A window-only patch cannot repair a worker. Do not edit node_modules, disable security, blindly downgrade, or permanently disable large-file streaming. If upgrading Electron, test startup, preload, SQLite and packaging.
- Validate every authenticated byte response. Check 206, Content-Range bounds and total, actual byte count and end-exclusive conversion. Never pass an error body or a whole 200 response as a partial chunk. Validate a complete 200 separately. On recoverable transport failure only, dispose of the failed task and retry once via authorized full bytes for a known, bounded size such as up to 32 MiB. Enforce this limit while reading. Never retry access denials, user cancellation or password errors as transport failures. Keep bigger files streamed.
- In PdfPageSlot, surface real canvas render failures currently swallowed by the catch block. Distinguish cancellation from failure. If only text extraction fails, keep the rendered page visible. Mark the viewer ready after the first requested page paints. Give each open/retry its own lifecycle so stale async results cannot replace a newer file.
- Retain scroll, page jump, fit width, zoom, fullscreen, outline, find, text selection, bookmarks, password prompts, printing and resume. Scans should display even when they have no searchable text.

## 3. Route every file through one working viewer

Trace clicks from Study Hub, semester and GATE materials, projects, ordinary note attachments, search, recents and every other file list. Reuse AuthenticatedFileViewerModal.tsx, src/shared/filePreview.ts, src/client/services/authenticatedFiles.ts, src/server/routes.ts and src/server/documentReaderService.ts. Fix divergent classification or click handlers. Keep selection and context menus working.

Resolve a stable file ID to authorized metadata and bytes. Handle uppercase extensions, Unicode, spaces, missing or generic MIME types and renamed files. Check signatures or container contents where useful. Prefer a safe passive view on conflicts. Support previously imported and newly added files equally. Lazy-load readers so a PDF dependency error cannot break HTML, images or text.

| File group | Required in-app behaviour |
| --- | --- |
| PDF | Real pages, including scanned, large and password-protected PDFs |
| HTML, HTM, XHTML | Rendered View and Source View as described below |
| DOCX, ODT, RTF, DOC | Read text, headings, tables, images and equations where available. Label simplified legacy output |
| XLSX, ODS, XLS, CSV, TSV | Sheet tabs, windowed rows, scrolling, search and stored values. Never execute formulas or macros |
| PPTX, ODP, PPT | Slide navigation, readable content and images. Indicate layout limitations |
| TXT, Markdown, JSON, XML, YAML, logs, source code, LaTeX | Search, copy, wrap, line numbers and safe formatted/source views where appropriate |
| ECE files | Show MATLAB .m, Arduino .ino, Verilog .v/.sv, VHDL, SPICE netlists, LTspice .asc and text-based KiCad schematic/PCB files as searchable source. Label source clearly. Never run code or claim a graphical circuit preview from raw text |
| PNG, JPG, WebP, GIF, BMP, SVG and other images | Fit, zoom, pan and rotate. Isolate or rasterize SVG safely. Detect unsupported decoders |
| Audio and video | Local playback, seek, volume and fullscreen for supported codecs. Use authorized streaming for large media instead of loading huge blobs |
| ZIP and EPUB | List ZIP contents safely. Read DRM-free EPUB chapters as sanitized local documents with navigation. Bound entry counts, inflated bytes and nesting. Reject traversal |
| Other formats, proprietary binaries and unsupported codecs | Show metadata and a bounded, paged hex or plain-text view when safe. Offer a suitable external application for permitted formats and Save a Copy. Never auto-launch executables, installers, shortcuts or scripts |

## 4. Make HTML useful offline

Repair the existing SandboxedHtmlReader.tsx and /api/files/:id/reader/html route. Open in Rendered View by default. Test actual headings, tables, CSS, embedded images, relative assets and native controls such as details/summary. Resolve only explicitly authorized local assets within the imported folder or bundle. If assets are missing, list them and explain how to import them. Keep original source readable and searchable even when rendering fails.

Retain the empty iframe sandbox, sanitized srcDoc and restrictive CSP. Block scripts, event handlers, forms, remote requests, automatic redirects, unsafe CSS URLs, nested frames, parent navigation and access to IPC, storage or session data. Never insert untrusted HTML into the main app. For a JavaScript-dependent graph or simulation, explain that scripts are blocked in safe preview and offer Source View and an explicit, warned external browser action where permitted. Never silently display a blank page or weaken the sandbox.

## 5. Preserve privacy and give users a way to recover

Use existing authenticated APIs, including range requests. No online converters, CDNs, tokens in URLs or direct unauthenticated file URLs. Keep app lock and Safe Notes isolation. On lock or session expiry cancel requests, clear previews and caches, revoke object URLs and clean temporary copies. Use the existing validated Electron external-open staging flow only after an explicit action. Keep all originals unchanged.

Show loading progress, cancel and a meaningful recovery action. Distinguish missing bytes, expired session, locked workspace, unsupported format, invalid password, corrupt data and viewer compatibility failures. Offer Retry, Unlock, Locate/Relink, Source View, Save a Copy or Open Externally only when appropriate and authorized. Keep technical details in a redacted expandable panel. Restore the prior list position on close.

## 6. Prove it works

1. Extend tests/reader-largefile.test.ts and tests/ui-tokens-and-file-repair.test.ts. Add a real browser/Electron integration test using the production worker and authenticated requests. Exercise a runtime lacking native getOrInsertComputed. Check a known nonblank page visually or by expected canvas pixels and a text marker. Capture worker errors and fail on blank output.
2. Test below, exactly at and above 2 MiB. For the 6.6 MiB case, verify successful range requests, jump to the last page, find text on a middle page, zoom, bookmark, close, restart and resume. Confirm streaming actually succeeds before testing the bounded fallback separately.
3. If the optional sample pack is provided, import its extracted files. Both sample PDFs show “Signal check” on page 1, “Cobalt” on page 3 and “End of record” on page 5. The HTML should show a four-row table and expand a result without scripts. Otherwise generate equivalent fixtures. Never depend on the pack to start work.
4. Test each format group with real files. Test damaged and missing files, denied access, rapid switching, lock during preview, offline restart, renamed files, blocked HTML scripts and unauthorized assets. Verify existing data survives.
5. Run npm run lint, npm test and npm run build:all. Verify the packaged Windows app offline, including installer and portable builds where available. Test web preview and Android if those targets exist. If the environment cannot run Windows, add a repeatable Windows smoke test and explicitly mark the packaged result unverified.

Return the confirmed cause, changes made, commands and results, a format support table separating full, simplified, source-only and external views, and remaining limitations. State whether the actual DSP PDF or a substitute was tested. Do not claim completion from a working toolbar, mocked response or download.
