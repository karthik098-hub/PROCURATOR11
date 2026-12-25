# PROCURATOR — COMBINED IMPLEMENTATION PROMPT

## Navigation order, full-screen Notes, image manipulation, high-fidelity export and infinite writing canvas

**Target:** The existing Procurator application developed using Google AI Studio and synchronized with the GitHub repository `thinesh-1115C/Overall-dashboard-for-college-students-`.

Implement all four sections below as one coordinated upgrade. Inspect the current repository and reuse any functionality already implemented. Do not create duplicate editors, export engines, routes or database records. Preserve the existing application identity, user data, managed files, security boundaries and Windows update compatibility. Do not overwrite newer GitHub corrections with stale AI Studio files.

The four sections reproduce the requirements of the last four implementation prompts. Implement the expandable Notes layout and image geometry before completing the shared export renderer, so the export reflects the final editor layout. The numbering below preserves the original prompt order.

---

# PART 1 — PRIMARY NAVIGATION ORDER CORRECTION

Reorganize the primary navigation bar in Procurator.

The exact navigation order must be:

Home → Planner → Reminders → Notes → Academics → Projects → Future Plans → Resources → Tools & Components → Study Log → Money Manager → Other Skills → Revision & Review → Progress → Settings.

Requirements:

- Move Progress to the second-last position.
- Always keep Settings as the final navigation tab.
- Include the previously requested dedicated Reminders module immediately after Planner. If that module has not yet been implemented, identify the missing prerequisite rather than adding a nonfunctional placeholder tab.
- Update the centralized navigation configuration.
- Preserve all existing routes, icons, functionality and Quick Access history.
- Ensure the navigation bar supports horizontal scrolling without clipping or overlapping.
- Automatically bring the selected tab into view when necessary.
- Maintain compatibility with all themes and window sizes.
- Do not modify existing user data or unrelated functionality.
- Update navigation regression tests to verify the exact order.

---

# PART 2 — NOTES FULL-SCREEN MODE AND IMAGE MANIPULATION

Implement the following improvements in the existing Procurator Notes editor without redesigning or removing existing functionality.

## 2.1 Full-screen Notes editor

Add a Full Screen button to the Notes editor toolbar.

When activated:

- Expand the Notes writing canvas to occupy the available application window.
- Hide primary navigation, folder navigation, sidebars and unrelated controls.
- Retain essential editing and formatting tools.
- Provide an optional distraction-free mode that hides unnecessary editing controls.
- Provide a visible Exit Full Screen button.
- Support Escape to exit full-screen mode.
- Provide a configurable keyboard shortcut that does not conflict with existing shortcuts.
- Optionally support native Electron window full-screen mode.
- Preserve cursor position, selection, scroll position, zoom level and unsaved content.
- Continue autosaving normally.
- Restore the previous interface layout when exiting.

Support full-screen mode in General Notes, individual notes and child notes.

## 2.2 Image selection and resizing

Currently, images can be dragged but cannot be resized.

Implement a complete image manipulation system.

When an image is selected, display a selection outline with eight resize handles:

- Top-left.
- Top-centre.
- Top-right.
- Middle-left.
- Middle-right.
- Bottom-left.
- Bottom-centre.
- Bottom-right.

Requirements:

- Corner handles must preserve the aspect ratio by default.
- Side handles must support independent dimension adjustment when aspect ratio locking is disabled.
- Display current width and height while resizing.
- Update the image dimensions smoothly during dragging.
- Prevent accidental image movement while resizing.
- Support mouse and trackpad interaction.
- Ensure resizing remains accurate at different editor zoom levels and Windows display scaling settings.

## 2.3 Image properties and context menu

Provide the following image controls through a compact floating toolbar or right-click menu:

- Resize.
- Width and height.
- Lock or unlock aspect ratio.
- Restore original size.
- Fit to available canvas width.
- Crop.
- Rotate.
- Replace image.
- Copy image.
- Download original image.
- Open full-resolution preview.
- Text wrapping.
- Delete with confirmation.

Keep advanced controls hidden until the image is selected.

## 2.4 Text wrapping and canvas integration

Integrate image resizing with the existing geometry-aware Notes writing system.

Support:

- Inline with text.
- Square text wrapping.
- Top and bottom wrapping.
- Free positioning.
- Left, centre and right alignment.

Surrounding text must automatically reflow when an image is moved, resized, cropped or deleted, according to its selected wrapping mode.

Prevent unintended overlap between images, paragraphs, mathematical equations, tables and text boxes.

Do not break the existing drag-and-drop functionality.

## 2.5 Image quality and storage

Preserve the original uploaded image at its original resolution.

Store display properties separately from the original image data, including:

- Display width.
- Display height.
- Position.
- Aspect ratio lock.
- Rotation.
- Crop boundaries.
- Text wrapping mode.

Resizing must not permanently resample, compress or degrade the original image.

Cropping must be non-destructive.

All image properties must survive saving, reopening, application restart, backup and restoration.

## 2.6 Universal image support

Apply these features to images added through:

- File uploads.
- Clipboard paste.
- Screenshots.
- Drag-and-drop from Windows File Explorer.
- Drag-and-drop from other Procurator modules.
- General Notes.
- Text boxes.
- Free writing regions.
- Child notes.

Preserve the existing Safe Notes security and storage isolation.

## 2.7 Undo and redo

Support undo and redo for image movement, resizing, cropping, rotation, alignment and deletion.

A continuous resize gesture should produce one undo operation rather than hundreds of individual history entries.

## 2.8 Document export

Preserve image dimensions, positions, aspect ratios, cropping and text wrapping during supported exports, including PDF, HTML, DOCX and native Procurator files.

Where an export format cannot reproduce a particular layout exactly, provide the closest supported representation without losing the original image. Integrate with the shared export engine in Part 3.

## 2.9 Mandatory testing

Verify:

- Entering and exiting full-screen mode without losing content.
- Editing and autosaving in full-screen mode.
- All eight image resize handles.
- Proportional and independent resizing.
- Image dragging after resizing.
- Multiple images in a single note.
- Resizing at different zoom levels.
- Automatic text reflow.
- Persistence after restarting the application.
- Undo and redo.
- Original image quality preservation.
- PDF and native note export.
- Compatibility with light and dark themes.

Test these features in the actual Electron Windows application, not only the browser preview.

Preserve all existing functionality, mathematical formatting, user data, application identity and database compatibility.

Implement the actual changes, update the regression tests and verify that the Windows EXE build succeeds.

---

# PART 3 — HIGH-FIDELITY NOTES EXPORT ENGINE

## 3.1 Critical existing defect

When I upload four images into a Procurator note and export it as an image, the exported PNG contains only the note title, empty text-box rectangles and large blank spaces.

None of the uploaded images appear.

Inspect the existing implementation in:

- `src/client/modules/NotesModule.tsx`
- `src/shared/noteLayout.ts`
- `src/client/components/NoteWritingSurface.tsx`
- Existing image storage and attachment utilities.
- Electron main and preload processes.
- Existing export tests.

The previously inspected PNG exporter in NotesModule.tsx manually reconstructs a simplified canvas using `fillText()`, `fillRect()` and `strokeRect()`.

It strips HTML formatting, truncates text, uses fixed text-box heights and does not render uploaded images.

The SVG exporter has similar limitations.

Verify the current implementation and replace any remaining incomplete export architecture.

## 3.2 High-fidelity rendering

Implement a shared export rendering system that reproduces the actual Notes document.

The exported output must preserve:

- Uploaded images.
- Pasted screenshots.
- Images inside text boxes.
- Mathematical equations rendered through KaTeX.
- Matrices, fractions, integrals and mathematical symbols.
- Tables.
- Headings and paragraphs.
- Bold, italic and underlined text.
- Font sizes and colours.
- Text boxes and their complete contents.
- Free writing regions.
- Object positions and dimensions.
- Text wrapping.
- Image cropping and rotation.
- Hyperlink labels.
- Background colours.
- Borders and alignment.
- Shared child-note content where displayed.

Do not reconstruct complex documents using simplified canvas text and rectangle drawing.

Use a dedicated, high-fidelity document rendering surface that shares the actual Notes layout and styling system.

Evaluate Electron offscreen rendering, Chromium capture and print rendering, or another reliable DOM-based export architecture.

## 3.3 Image loading and preservation

Before exporting:

- Resolve all local image and attachment references.
- Resolve supported data URLs, blob URLs and managed image files.
- Wait for every image to finish loading and decoding.
- Wait for fonts and mathematical rendering to complete.
- Wait for document layout to stabilize.
- Preserve image aspect ratios.
- Preserve the original image files without modification.
- Apply the current displayed dimensions, crop and rotation.

Never silently omit an image.

If an image cannot be loaded, identify the affected image and allow the user to retry or explicitly continue with a placeholder.

Do not disable browser security or bypass file-access restrictions to resolve image loading problems.

## 3.4 Complete canvas export

Export the entire note, including content outside the visible viewport.

Support long notes, wide notes and freely positioned objects.

Calculate the export boundaries using the actual rendered document geometry.

Do not use arbitrary fixed heights, text-length limits or viewport dimensions.

Support automatic cropping of unused outer whitespace while preserving intentional spacing between objects.

For extremely large notes, support tiled rendering or splitting into multiple images to avoid Chromium canvas-size and memory limitations.

## 3.5 Export configuration dialog

Before exporting, display a preview and provide the following options.

### Export area

- Entire note.
- Visible area.
- Selected area.
- Selected objects.

### File format

- PNG.
- JPEG.
- WebP.
- SVG.
- PDF.
- HTML.
- Native Procurator format.

### Resolution

- Standard: 1x.
- High: 2x.
- Ultra: 4x.
- Custom resolution.

### Background

- Current note theme.
- White.
- Black.
- Transparent, where supported.
- Custom colour.

### Additional settings

- Include note title.
- Include text-box headings.
- Automatically crop outer blank space.
- Preserve original canvas spacing.
- Include page numbers for paginated exports.
- Custom margins.
- Export filename.
- Estimated output dimensions.

Provide an accurate export preview. Apply settings only where relevant to the selected format; for example, JPEG does not support transparency.

## 3.6 Remove editing controls from exported documents

Do not include:

- Resize handles.
- Selection borders.
- Drag handles.
- Settings buttons.
- Delete buttons.
- Editing toolbars.
- Cursor or caret.
- Empty editor placeholders.
- Navigation bars.
- Scrollbars.

Only export the actual document content.

## 3.7 PDF and HTML export improvements

Inspect and correct the existing PDF and HTML exporters.

PDF export must preserve:

- Selectable text wherever possible.
- High-quality mathematical equations.
- Uploaded images.
- Clickable hyperlinks.
- Tables.
- Proper page breaks.
- Text-box content.

Provide both continuous-canvas and paginated A4 export modes, subject to PDF page-size limits.

HTML exports should be self-contained wherever practical, including required image assets and mathematical styles.

Do not create exported HTML documents that depend on temporary blob URLs or unavailable local application endpoints.

## 3.8 Native note export

Verify that native `.procurator` note packages include all necessary image assets, attachment metadata, mathematical source and document geometry.

A native note package must be restorable on another Procurator installation without depending on the original computer's temporary files.

Maintain backward compatibility with existing note packages.

## 3.9 Export original images separately

Add an option to export all original images contained in a note.

Allow individual image downloads and bulk export.

Preserve the original file bytes, dimensions and quality.

Do not confuse original-image export with the rendered note snapshot.

## 3.10 Performance and security

- Display export progress.
- Allow cancellation.
- Prevent application freezing during large exports.
- Clean up temporary rendering surfaces and files.
- Do not modify the original note during export.
- Do not upload note content to external services.
- Preserve offline functionality.
- Preserve Safe Notes authentication and isolation.
- Do not expose private attachment paths or credentials.

## 3.11 Mandatory regression tests

Create an actual note containing:

- Four uploaded images.
- Two text boxes.
- Multiple paragraphs.
- A mathematical integration solution.
- A matrix.
- A comparison table.
- A clickable hyperlink.
- An image resized from its original dimensions.
- An image positioned outside the initial viewport.

Export the note as PNG, SVG, PDF, HTML and native Procurator format.

Verify that every expected image and document object is present.

Test actual rendered output using screenshot comparisons and image-region validation. Do not consider a test successful merely because an export file was generated.

Also test:

- Long notes.
- Light and dark themes.
- Transparent backgrounds.
- High-resolution exports.
- Full-screen Notes mode.
- Resized and repositioned images.
- Offline exports.
- Export immediately after uploading an image.
- Export after restarting the application.
- Native note restoration on a separate disposable workspace.

## 3.12 Final implementation requirements

Preserve all existing application features, user data, note contents, managed files, application identity and database compatibility.

Update `AGENTS.md` with a permanent rule requiring high-fidelity export rendering and regression tests for uploaded images.

Run TypeScript checks, automated tests, Electron integration tests and Windows installer packaging.

Implement the actual correction. Do not merely produce another implementation plan.

Report actual test results, exported sample files and remaining limitations.

---

# PART 4 — INFINITE NOTES CANVAS AND UNLIMITED WRITING SYSTEM

Upgrade the existing Procurator Notes editor into a dynamically expandable, effectively unlimited writing canvas.

Combine the continuous document-writing experience of Microsoft Word with the free-positioned infinite canvas experience of Microsoft OneNote.

Do not replace or remove the existing Notes editor functionality.

## 4.1 Unlimited continuous writing

Remove artificial restrictions on:

- Note length.
- Number of paragraphs.
- Number of lines.
- Canvas height.
- Number of text boxes.
- Number of images.
- Number of writing regions.
- Number of mathematical equations.
- Number of tables.

The user must be able to continue typing indefinitely without manually extending the canvas or creating another note.

Retain practical storage, security and memory safeguards, but do not impose arbitrary document-length limits.

## 4.2 Automatic vertical canvas expansion

The canvas must automatically expand downward whenever:

- The user continues typing near the bottom.
- A paragraph grows.
- The user presses Enter.
- An image is inserted.
- A text box expands.
- An object is dragged beyond the existing canvas boundary.
- Large formatted content is pasted.
- A table increases in size.

Maintain sufficient blank writing space below the last occupied region.

Automatically scroll to keep the active cursor visible.

Do not require the user to click an Add Page or Expand Canvas button.

## 4.3 Automatic horizontal expansion

Support horizontal expansion when the user:

- Drags an object beyond the existing right boundary.
- Creates a wide table.
- Inserts a large circuit diagram.
- Creates a writing region outside the current content area.
- Resizes an image beyond the current canvas width.

Normal continuous paragraphs should wrap within their configured writing width rather than extending horizontally forever.

Provide horizontal scrolling when necessary.

## 4.4 Click anywhere and start typing

Allow the user to click any unoccupied canvas location and immediately begin writing.

The writing region must:

- Have no unnecessary visible borders.
- Require no title.
- Require no manual text-box creation.
- Automatically expand as the user types.
- Support all existing rich-text formatting.
- Support mathematical equations, tables and images.
- Integrate with the existing geometry-aware writing system.

Preserve the distinction between ordinary writing regions and intentionally created text boxes.

## 4.5 Automatically expandable text boxes

Text boxes must support two sizing modes:

### Automatic height — default

- Expand vertically as content increases.
- Display all content without clipping.
- Reflow surrounding text.
- Avoid unnecessary internal scrollbars.

### Fixed size — optional

- Allow manually controlled dimensions.
- Support internal scrolling when necessary.
- Allow switching back to automatic height.

Support automatic growth when pasting large mathematical explanations into a text box.

## 4.6 Intelligent text reflow

Preserve and improve the existing geometry-aware text wrapping system.

Recalculate writing positions when:

- Images are moved or resized.
- Text boxes expand or collapse.
- Objects are inserted or deleted.
- Tables increase in size.
- Writing regions grow.
- Canvas dimensions change.

Prevent unintended overlap between paragraphs, images, equations, tables and text boxes.

Preserve deliberately positioned objects.

## 4.7 Large-document performance

The application must remain responsive even when notes contain very large amounts of content.

Implement appropriate performance optimizations:

- Viewport-based rendering where compatible with editing.
- Lazy image loading.
- Incremental layout calculations.
- Efficient document updates.
- Debounced autosaving.
- Batched database operations.
- Efficient undo and redo history.
- Background processing for expensive operations where appropriate.

Do not re-render or rewrite the entire document unnecessarily after every keystroke.

Avoid losing cursor position during autosaving or layout updates.

Do not allocate one enormous bitmap to represent the entire infinite canvas.

## 4.8 Canvas navigation

Add useful navigation controls for large notes:

- Go to beginning.
- Go to end.
- Find text within the current note.
- Navigate between headings.
- Zoom in and out.
- Reset zoom.
- Fit content to width.
- Fit entire note.
- Optional document outline.
- Optional canvas minimap.

Preserve the last cursor position, scroll position and zoom level when reopening a note.

## 4.9 Full-screen compatibility

Integrate the infinite canvas with the previously requested full-screen Notes mode in Part 2.

Entering or exiting full-screen mode must not:

- Reset the canvas dimensions.
- Change object positions.
- Lose unsaved content.
- Reset the cursor.
- Break text wrapping.
- Change image dimensions.

## 4.10 Export compatibility

Integrate this system with the corrected high-fidelity Notes export engine in Part 3.

Support exporting:

- Entire note.
- Selected area.
- Visible area.
- Selected objects.
- Paginated A4 PDF.
- Multiple high-resolution images.
- Self-contained HTML.
- Native Procurator packages.

Calculate export boundaries from actual content rather than the potentially unlimited canvas.

For exceptionally large notes, use pagination, tiled rendering or multiple output files to prevent memory exhaustion.

Never silently truncate or omit content.

## 4.11 Data persistence and compatibility

Preserve all existing notes and their:

- Text.
- Images.
- Attachments.
- Mathematical expressions.
- Text boxes.
- Writing regions.
- Object coordinates.
- Shared child notes.
- Formatting.
- Hyperlinks.

Maintain database compatibility and Safe Notes isolation.

Do not reset or recreate the user's existing workspace.

## 4.12 Mandatory performance and regression testing

Test notes containing:

- 100,000 words.
- 1,000 mathematical equations.
- 100 high-resolution images.
- 200 text boxes.
- 100 tables.
- Large pasted educational explanations.
- Objects positioned far beyond the initial viewport.

Test these workloads individually and in representative combinations.

Measure typing responsiveness, scrolling performance, memory consumption, autosave reliability, reopening time and export completeness.

Verify that the user can continue typing beyond every previous canvas boundary.

Test the actual Electron Windows application.

## 4.13 Permanent development rule

Update `AGENTS.md` with the following rule:

> The Procurator Notes editor must use a dynamically expandable canvas. Future changes must never introduce arbitrary writing boundaries, fixed document heights, silent content truncation or artificial note-length restrictions.

Implement the actual functionality, preserve all existing features, run regression tests and verify Windows EXE packaging.

Report measured performance, actual test results and remaining limitations.

---

# COMBINED IMPLEMENTATION AND ACCEPTANCE GATE

The following integration requirements coordinate the four prompts; they do not authorize an unrelated redesign.

1. Inspect the latest synchronized source, current database schema, existing editor and export implementations, navigation configuration and Electron build workflow. Record the starting commit and any already implemented requirements.
2. Apply the navigation correction and implement the shared expandable canvas and persistent image geometry. Integrate full-screen mode with the same editor instance and document model. Implement the high-fidelity exporter against that final layout, rather than maintaining a separate approximate layout.
3. Preserve existing note IDs, attachments, original image bytes, shared child-note relationships, mathematical paste handling, Quick Access history and all unrelated workspace data. Use compatible migrations if required; never test destructive operations against the user's actual workspace.
4. Verify the combined scenario: open an existing note, enter full-screen mode, type beyond the old boundary, insert four images, resize and move them, add equations and text boxes, save, restart, reopen and export the entire note. Confirm that the exported result contains all four images and the complete content with the expected geometry. Verify native restoration in a disposable workspace.
5. Run the existing test suite plus the new regression tests. Preserve previous Windows packaging fixes, security checks and stable application identity. Generate upgrade-compatible Windows installer and portable EXE artifacts through the existing build process where the environment supports it.
6. Do not claim that a test, build or installed Windows runtime check passed unless it actually ran and succeeded. If AI Studio cannot execute Windows-specific checks, identify them as pending and provide the exact verification procedure. Do not bypass tests to obtain a successful build.
7. Report the changed files, implementation status for each of the four parts, migrations, test results, measured performance, export samples, build artifacts and remaining blockers. The task is to implement and verify these features, not merely describe them.

**Definition of done:** Progress is immediately before Settings; Notes supports full-screen writing, non-destructive image resizing and effectively unlimited canvas growth; and high-fidelity export includes every expected image and document object without silent truncation. Existing data and functionality remain intact.
