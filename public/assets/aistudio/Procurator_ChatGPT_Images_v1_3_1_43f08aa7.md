# Google AI Studio | Integrate ChatGPT Copy with Images v1.3.1 into Procurator Notes

Work in my existing Procurator desktop project. Implement and test this change in regular Notes. I want to copy a conversation once with my ChatGPT extension, press Ctrl+V once inside a note, edit the text, reopen the note offline and copy any single picture into Paint, Word or another note. Preserve the image order and surrounding text. Keep the existing editor, canvas, themes, math handling, notes and attachments intact. Do not change Safe Notes isolation.

## Start with the actual implementation

## Extension format and priority

The supplied Antigravity source inspection covers ChatGPT Copy with Images v1.3.1. This prompt is self-contained. Live clipboard delivery is unverified. Do not change the extension in this task. Support Copy w/ Images, intercepted native Copy, Copy Last Response and Copy Entire Chat through the same paste path, including the extension's legacy copy fallback. Do not require a special import button, custom MIME type or extension detection.

The primary case is text/html with ordinary nested markup in a div. The received clipboard may also offer text/plain or file data. The key test has ZERO clipboard files. The extension replaces captured images, canvas, SVG and other visuals with ordinary raster img elements in document order. Example structure only, with abbreviated bytes:

```html
<div><p>Before</p><img src="data:image/png;base64,..." width="320" alt="A" style="max-width:100%;height:auto;display:block;margin:10px 0;border-radius:8px;"><p>Between</p><img src="data:image/jpeg;base64,..." alt="B"><p>After</p></div>
```

The extension removes transient data-cgpt-cwi-vid markers, classes and IDs. No image index or remote download is required. Treat img elements inside links, figures, tables and nested wrappers as ordered content. Do not assume all visuals use one MIME type. Preserve available math source and readable math text without inventing missing TeX. The extension may have stripped annotations and assistive MathML.

## Required implementation sequence

- Intercept the HTML before any step that could remove data URLs, flatten HTML to plain text, run a regex over base64 or apply Markdown/math conversion. Use a non-fetching HTML parser such as a compatible existing AST parser. Never attach the raw fragment to a live DOM. Ignore literal escaped image tags in code samples.
- Walk the parsed tree in order. Extract each real image source into an in-memory job and replace that occurrence with a unique, internally generated placeholder. Keep its structural location, safely bounded display dimensions and alt text. Ignore incoming styles and untrusted attachment IDs. Maintain the mapping through preview, sanitization and formatting. Ensure only valid placeholders created for this paste can resolve. Rebuild trusted editor nodes after validation. Do not globally allow arbitrary data URLs in the sanitizer.
- For base64 PNG/JPEG, check encoded length before decoding, verify magic bytes, MIME, dimensions and decode success. Store received binary bytes directly, with no extra JPEG compression. Resolve each job into its own original slot even if uploads finish in reverse order. Keep the editor responsive with bounded concurrency and progress for large imports. Protect the managed upload route as well as the client. Avoid sending a whole base64 chat through a note-save endpoint.
- The extension can shrink images at 4 or more visuals, force JPEG at 12 visuals or 6 in full-chat mode, tighten compression near 10 MiB and skip further images around its 16 MiB base64 budget. Test these sizes plus markup overhead. Check per-file, IPC, request body and storage limits. Do not weaken global limits. Where an image is present but invalid, keep its slot and explain recovery. If the sender omitted a visual entirely, do not invent an image or claim to know how many were lost. “Original” means the highest quality bytes actually received.
- On a rich paste, prefer the HTML tree for ordering. Never insert the plain fallback a second time. If just one image is copied back from Procurator as PNG with no accompanying rich text, accept it in the active note. Ensure the new note has a durable attachment independent of the source note.
- If debugging is needed, add a development-only opt-in summary of received MIME types, HTML length, file count, img count, source scheme counts, imported count and failure categories. Never log text, raw HTML, data URLs, image bytes, sensitive links or credentials. Do not monitor the clipboard outside explicit paste.

## Existing code to inspect

Check the current checkout before editing. In the desktop repository I inspected, these are the starting points.

- src/client/modules/NotesModule.tsx has handlePasteUniversal, uploadAndInsertNoteImage, insertManagedImageObject and copyImageToClipboard. The paste path finds the first image file and returns before reading HTML or text. The copy helper can fall back to writing a URL. Fix both behaviors.
- src/shared/intelligentPaste.ts has processPastedClipboard. Trace sanitization, editor insertion, preview confirmation, autosave, serialization, reload, authenticated image rendering and export. Reuse the existing managed upload route POST /api/notes/{noteId}/images and protected file resolution where appropriate. Separate uploading from canvas insertion so inline imports do not create duplicate floating objects.

## Paste once in the correct place

1. In the user paste event, synchronously capture clipboard types, HTML, plain text, relevant custom data and image files from items/files before awaiting anything. Capture the note ID, editor or text box, selection and insertion point. Respect plain-text paste first and reset its one-shot flag. Avoid nested handlers inserting the same event twice. Do not hijack unrelated inputs.
2. For rich mixed content, use the most complete verified ordered representation. Parse safely without executing pasted code or triggering remote requests. Preserve paragraphs, headings, roles, tables, lists, code, links, equations, captions and image positions. Keep existing math detection, plain paste, preview and cancel behavior. Preserve image markers through formatting and sanitization. A standalone screenshot should still use the existing image workflow. Handle multiple image files as well.
3. Build an ordered sequence of text fragments and image occurrences. Match files to occurrences using the verified extension mapping or reliable evidence. Avoid duplicating fallback representations or adding a chat screenshot as an extra picture. Preserve intentional repeated images even when they share stored bytes. When order is unknowable, keep the text and offer to append unmatched files in clipboard order. Never silently discard them or invent a match.
4. Prefer valid embedded image bytes and file items. Decode supported PNG, JPEG and WebP locally. Validate real format, size, dimensions, total decoded pixels and image count using reasonable documented limits. Use safe decoding for other supported formats. Reject unsafe active content. Strip scripts, event handlers, unsafe URLs and tracking elements. Never load arbitrary file paths, receive privileged commands via HTML or forward credentials to remote sources.
5. If a blob URL, private link or expired image cannot be recovered, preserve the text and put a visible placeholder at that exact position with Retry and Attach image. Never automatically fetch external links. Explain when the extension must embed bytes. A flattened screenshot alone cannot supply the original editable text and separate pictures.

## Persist images and support editing

Store each imported picture through Procurator’s managed attachment system. Save a stable authorized attachment reference and escaped alt text in the note model. Use inline image nodes or equivalent ordered blocks that move with the text. Keep the note editable and prevent overlap or images gathering at the bottom. Use responsive sizing with original aspect ratio. Preserve full source resolution independently of display size. Never persist temporary object URLs, browser session links or huge base64 strings inside note HTML. Recreate display URLs on reopen and release them when unused. Verify ownership of all attachment references.

Commit a paste as a single undoable edit. Preserve selection during asynchronous work and prevent a delayed import landing in a different note. Handle cancellation, partial failures, autosave races and cleanup without deleting shared or undoable attachments. Preserve existing notes, canvas image editing, resize, crop, links, sub-notes and exports. Avoid destructive migrations.

## Copy an individual image

Give every imported inline picture and existing canvas image a right-click Copy Image action and an accessible image menu. Ctrl+C on a selected image copies that picture. Leave text selections and normal editing shortcuts alone. Use the managed original through the existing authorized file helper. Write actual image/png bytes via ClipboardItem and navigator.clipboard.write where supported. Preserve transparency and natural pixel dimensions. Respect the current crop and offer Copy Original for cropped images. Avoid copying the displayed thumbnail, surrounding text or entire note.

If necessary on packaged Electron, use a narrow validated preload/main IPC action for native clipboard image writing. Validate the sender, attachment access and decoded data. Keep context isolation and existing protections. Do not expose generic filesystem or IPC access. If unavailable or denied, show a clear error and offer Save Image. Never silently replace image data with a URL or base64 text. Show success only after a successful image write.

## Verify and deliver

- Generate real fixture bytes in tests, for example using a tiny transparent PNG and a JPEG. Do not use the abbreviated strings above as test data. Assert valid managed references after serialization, no saved data URLs, stable order with reversed completion, exact imported file hashes and no duplicate canvas objects. Check the copied PNG by decoding it and comparing with the received raster, allowing JPEG decoder rounding. Test an intentional repeat twice.
- In Windows Chrome or Edge, test one response and an entire chat separately. If available, use Antigravity’s synthetic_fixture.html and paste_inspector.html locally. Compare the same clipboard contents in the inspector and Notes before copying anything else. Record outcomes for each mode. If HTML with valid data images reaches Notes but import fails, fix Procurator. If missing at both targets, investigate the sender or clipboard transport. If only Notes misses it, trace Electron and editor handling. Never silently fall back to a screenshot of the whole response.

- Test “Before → red square → Between → blue circle → After” with rich HTML alone, HTML plus a fallback image, multiple files, a repeated image, a screenshot alone, text only and plain-text override. Include equations and code. Confirm one insertion, correct order and no duplication.
- Test cancellation, undo/redo, switching notes mid-upload, a broken source, malicious markup, oversized inputs and denied clipboard access. Check old notes and existing image controls.
- Close the ChatGPT tab, fully restart Procurator offline and reopen the note. Copy each picture separately into Paint and a second note. Check pixels, dimensions and transparency where supported. Verify the second note retains its image after the first note is removed using disposable test data only.
- Run relevant automated tests, type checks and build. Report changed files, test results, limitations and exact manual steps for any Windows or real-extension checks you could not run. Do not claim end-to-end success from mocks alone. Implement the working feature, not just a plan.
