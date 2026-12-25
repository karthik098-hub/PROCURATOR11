# PROCURATOR — Notes Writing Freedom, Text Wrapping and Duplicate Title Correction

## 1. Objective and scope

Act as a senior Electron, React, TypeScript and rich-text editor engineer. Modify the existing Procurator Notes module directly. The current Notes application is satisfactory in most respects; this is a targeted correction, not a request to rebuild it.

Correct three defects:

1. Normal writing can begin only at the top of the note or within the existing linear text. I want to click anywhere in the available empty canvas and start writing at that position, like OneNote, without manually inserting a text box.
2. Normal document text is being rendered behind independent text boxes, link boxes, file boxes and other embedded objects. Text must avoid the space occupied by these objects, including when they are freely positioned.
3. Boxes display the same name twice. For example, a link box named `GIT REPO` displays `GIT REPO` in its outer header and repeats `GIT REPO` inside its link preview. Show the object's title only once by default.

This prompt supersedes conflicting Notes layout behaviour only. Preserve existing note content, editor capabilities, shared child notes, object controls, themes, exports, navigation, persistence and security. Do not change other Procurator modules.

## 2. Inspect the actual implementation before changing it

Locate the existing editor, canvas, document model, positioned object components, link/file previews, hit testing, drag/resize handlers, persistence and export code. Inspect the actual repository; do not assume particular filenames or editor libraries.

Reproduce the three defects in a disposable test note. Identify whether the current text editor is restricted to one top-anchored flow, whether positioned objects are outside the layout flow without exclusion geometry, and whether both an outer object header and an inner preview component render the same title. These are possible causes, not established facts. Verify them in the code.

Reuse the existing editor and storage model where possible. If the model cannot represent the required behaviour, extend it with a safe, versioned migration. Do not introduce a competing Notes editor or discard existing documents.

## 3. Click anywhere and start writing — OneNote-style interaction

When I create a blank note, I must be able to click in the middle, at the bottom, at the left or at the right of the empty canvas and immediately type there.

When a note already contains text and objects, I must be able to click in any sufficiently large unoccupied region and start a new writing area at that location. I must not be forced to return to the top or append everything to the last paragraph.

### Interaction requirements

- A click on existing text places the caret at the appropriate character, using ordinary editor selection behaviour.
- A click on genuinely empty canvas space places a visible, blinking text caret at or near the clicked logical position, allowing a reasonable baseline and padding adjustment.
- The first typed character or pasted content creates a persistent editable writing region at that location if one does not already exist. A click alone should not leave permanent empty records or visible boxes.
- New writing regions must look like ordinary document text. They must have no visible card, border, title bar, gear icon or mandatory drag handles. They are not the same as explicitly inserted text boxes.
- Pressing Enter creates a normal paragraph in the current writing region. Automatic line wrapping, Backspace, Delete, keyboard navigation, selection, undo/redo, formatting, lists, equations and intelligent paste must continue working.
- Do not simulate click-to-type by inserting dozens of blank lines, spaces or tabs into the document.
- Do not require a separate drawing mode, Insert Text Box command, or double-click to start ordinary writing.
- Keep the original continuous top-to-bottom document available. Existing paragraphs must not be converted into individually visible boxes.
- Support independent writing regions in the same note, with a predictable reading order for search, keyboard navigation and textual export.
- Keep canvas clicks, text selection, object dragging, resizing, scrolling and embedded controls distinct. Clicking a link, file, settings button or resize handle must not create a writing region behind it.
- If the clicked location is occupied by an object, interact with that object normally. If the nearby free area is too narrow for readable text, choose the nearest valid writing position or indicate that the user must click elsewhere.
- Convert pointer coordinates to logical canvas coordinates correctly at different zoom levels and scroll offsets. Use the existing canvas coordinate system rather than storing screen coordinates.
- New writing must expand the canvas as necessary. It must not be clipped at the current viewport boundary.

Example (the dots represent caret locations, not actual UI elements):

```text
+---------------------------------------------------------+
| Existing introduction                                   |
|                                                         |
| . Start writing here      +--------------------------+  |
|                           | Existing text/link/file  |  |
|                           | box                      |  |
|                           +--------------------------+  |
|                                                         |
|                 . Start another paragraph here          |
|                                                         |
| . Or start here                                         |
+---------------------------------------------------------+
```

## 4. Prevent normal text from going behind ANY object

The editor must implement real collision-aware text layout, not just visual layering. Every visible content object must reserve the space it occupies so that ordinary writing remains readable.

Apply this to independent text boxes, link/bookmark cards, local file/attachment boxes, PDF viewers, images, videos, embedded web resources, note cards, child-note previews and other existing positioned content objects.

### Required wrapping behaviour

- Text flows beside an object wherever sufficient horizontal space remains.
- When the object occupies the left side, text can flow on its right; when it occupies the right side, text can flow on its left.
- When multiple objects occupy the same vertical range, consider their combined occupied areas. Use remaining readable space in a predictable order.
- When no suitable space remains, continue below the obstruction instead of rendering text behind it or squeezing words into an unreadably narrow column.
- After passing an object's bottom edge, text should regain the available writing width.
- Include a small consistent clearance around objects (for example, 8–12 logical pixels, adjusted for existing editor density). Include the visible header, border and body in the exclusion rectangle.
- Existing and newly created writing regions must respect object geometry. Separate ordinary writing regions should also avoid unintentionally covering each other's text.
- Do not silently hide, clip, truncate or delete text to avoid an overlap. Reflow it and keep all content editable.

```text
INCORRECT:                        CORRECT:
Text continues behind box         Text wraps   +-------------+
Text continues +---------+        beside the   | Link/File   |
Hidden text    | Object  |        object.      | or Text Box |
Hidden text    +---------+        More text.   +-------------+
                                  Full-width text resumes below.
```

### Preserve the three existing positioning modes

- Inline: the object occupies space in the normal document flow. Text before and after it remains readable.
- Wrap Text: text flows around the object's occupied area, with appropriate clearance.
- Free Positioning: the user can drag the object to arbitrary supported coordinates. Its position remains independent of ordinary text edits. Normal text must still avoid its occupied area by default.

Free Positioning means freedom to arrange an object; it must not mean that ordinary text becomes hidden behind it. Preserve deliberate object-to-object layering where already supported. Do not introduce an automatic behind-text mode. If an explicit intentional text-overlap mode already exists, keep it opt-in and clearly distinguish it from normal free positioning.

### Dynamic reflow

Recalculate the occupied geometry and affected text layout when an object is inserted, moved, resized, deleted, restored, expanded, made compact, collapsed or changes positioning mode. Reflow after content changes that affect object height, including asynchronously loaded previews. Reclaim space after an object is removed or shrunk.

During dragging/resizing, provide responsive visual feedback; the final settled layout must be overlap-free. Preserve caret position and selection as far as practical. Avoid unnecessary whole-editor remounts, layout loops and excessive database writes.

### Implementation guidance — not a prescribed architecture

Use the existing editor's supported layout mechanisms. Inline nodes and CSS floats may be sufficient for simple inline or left/right wrapping, but an arbitrary free-positioned rectangle is not automatically a text-flow exclusion area. An absolutely positioned overlay, a z-index change, transparency or overflow:hidden alone is not a valid solution.

If needed, maintain logical writing anchors and object exclusion rectangles in a shared layout engine, calculate available horizontal intervals at each line/region, and use editor-compatible flow regions or equivalent layout primitives. Keep the canonical rich-text content separate from derived visual line breaks. Do not split and rewrite stored paragraphs every time an object moves. Preserve selection mapping, rich-text semantics, accessibility, IME input, clipboard behaviour and undo history. Use a conservative below-object flow when the available geometry cannot safely support side wrapping; do not silently claim unsupported arbitrary wrapping works.

## 5. Remove duplicate names from boxes

The current link-box screenshot shows this structure:

```text
+-----------------------------------------------+
| Move  GIT REPO                 Collapse  Gear |
+-----------------------------------------------+
| GIT REPO                                      |  <-- redundant title
| Resource URL                       [Open]     |
+-----------------------------------------------+
```

I want this structure instead:

```text
+-----------------------------------------------+
| Move  GIT REPO                 Collapse  Gear |
+-----------------------------------------------+
| Resource URL                       [Open]     |
+-----------------------------------------------+
```

The outer header is the single primary display location for the object's name. Preserve its move handle, expand/collapse control and settings gear. The body contains useful content, not another copy of the header title.

- Link/bookmark boxes: show the title in the header; show the URL/domain, useful distinct description or preview, and existing Open action in the body. Preserve the full original URL and its functionality.
- File boxes: show the name once in the header; show useful metadata (file type, size, preview and open/download actions) in the body. A distinct original filename may remain as secondary metadata when the user has supplied a different custom title.
- Text boxes: show the box title once in the header. Do not automatically inject the title as a body heading. Preserve any heading that the user deliberately wrote in the editable content.
- Other embedded objects: apply the same rule to redundant app-generated labels. Do not remove legitimate headings inside an actual PDF, video, webpage or embedded note.
- Use one canonical display-title resolution rule, such as custom title first, otherwise the existing resource title, filename or appropriate fallback. Preserve the original resource metadata separately. Renaming an object must update its displayed header and relevant accessibility labels without creating inconsistent title copies.
- Expanded and compact states should show one header and the appropriate body. Collapsed state should show the single header only. Preserve all existing controls and object functionality.
- Fix the shared object shell and preview components where appropriate so the issue does not recur for other object types. Do not merely hide every heading in the editor with a global CSS rule.
- Do not delete stored text, resource titles or metadata just to eliminate a duplicated visual label. Existing saved boxes must render correctly after the fix without requiring manual recreation.

## 6. Persistence, export and compatibility

Persist new writing-region anchors, content and reading order using the existing native note model or a compatible extension. Existing documents must reopen with their original content and object positions intact; only their visual text flow and redundant labels should be corrected.

- Preserve autosave, undo/redo, restart recovery and shared parent/child-note editing.
- Keep object presentation properties separate from shared content where the existing architecture does so.
- Avoid stale autosave overwriting newer edits. Moving an object must not duplicate or lose writing regions.
- Ensure native export/import preserves writing anchors, rich-text content, object positions, title metadata and relationships. Maintain compatibility with older native notes through versioned migration where necessary.
- Ensure layout-preserving PDF and HTML exports use the corrected text arrangement and single-title rendering. Retain clickable resource links. Textual formats must retain all writing in a predictable reading order, with format limitations disclosed.
- Do not regress mathematical rendering, intelligent paste, file handling, link opening, child notes, object resizing, colour customization or offline editing.
- Use disposable test workspaces and back up user data before incompatible migrations. Preserve Electron sandboxing, validated IPC and untrusted-content protections.

## 7. Required verification in the running application

A successful TypeScript compilation is not enough. Test actual editor interaction, preferably with Electron UI automation and screenshots where available.

1. Blank note: click near the middle and bottom-right of the canvas and type distinct sentences. Confirm they appear at the chosen locations without visible box chrome or blank-line padding.
2. Existing note: click existing text, edit it, then click unused space and start another paragraph. Confirm both behaviours work naturally.
3. Right-side text box: type enough text to cross its vertical range. Confirm text wraps to the left and resumes full width below it.
4. Left-side link box: confirm text wraps to the right. Open the link and verify no writing region is created behind it.
5. Wide file/PDF box: confirm text continues below it if there is no readable side space.
6. Multiple objects: arrange a text box and link/file box at different horizontal positions on the same vertical band. Confirm no normal text is hidden behind either.
7. Move, resize, collapse, expand and delete objects: confirm reflow updates and all text is retained. Confirm object positions are not unexpectedly changed by typing.
8. Test Inline, Wrap Text and Free Positioning separately. Confirm their existing placement semantics remain distinct and ordinary text remains readable.
9. Test a zoomed and scrolled canvas. Click an empty location and verify caret placement corresponds to the logical position.
10. Recreate the `GIT REPO` link-box example. Verify exactly one app-generated visible title, the resource URL, the Open button and header controls. Repeat for file and text boxes. Rename and collapse/reopen the boxes.
11. Test user-authored headings inside text boxes and legitimate titles inside embedded documents. Confirm they are not removed by the duplicate-title fix.
12. Test formatting, LaTeX paste, selection, undo/redo and child-note editing. Confirm no regressions.
13. Save, navigate away, reopen and restart the application. Confirm all writing, anchors, geometry, titles and links persist. Test native export/import and PDF/HTML output for the corrected layout.

Add regression tests for the layout/geometry logic, title resolution and persistence. Where feasible, measure rendered text fragment bounds against object exclusion rectangles; normal text must not intersect those rectangles except for an explicitly authorized existing overlap mode. Test multiple window sizes and zoom levels. Do not count mocked or unexecuted UI tests as actual verification.

## 8. Final execution instruction

Implement these three corrections directly in the existing application. Do not stop after an audit, a design proposal or CSS suggestions. Do not redesign the rest of Notes. Run the project's existing type-check, lint, test and build commands, launch the app when the environment permits, and fix regressions.

Report the verified root causes, files modified, any migration or new dependency, the implemented behaviour, actual test results, and any remaining limitations. If a genuine environment or editor limitation prevents complete verification or implementation, state exactly which requirement is blocked and what remains; do not claim the feature is complete.

The desired final experience is simple: I can click any available space and start ordinary writing, my writing automatically avoids every text/link/file box, and every box displays its name only once.
