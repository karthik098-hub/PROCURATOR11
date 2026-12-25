# PROCURATOR — Fix automatic formatting of complete technical explanations

## 1. Objective and observed regression

Fix the existing General Notes intelligent paste system. A standalone LaTeX matrix formats correctly, but copying a complete electronics explanation containing headings, bold labels, nested lists, inline equations, display equations and a formula comparison table does not format correctly.

Normal Ctrl+V must automatically produce a properly formatted, editable technical note. The user must not need to copy equations individually, manually clean Markdown, add delimiters, or open a separate math dialog.

Apply the fix to the existing Google AI Studio project linked to the `thinesh-1115C/Overall-dashboard-for-college-students-` GitHub repository. Do not rebuild the app or replace its note editor. Preserve the working matrix conversion.

## 2. Inspect the current implementation before editing

Inspect `src/shared/intelligentPaste.ts`, `src/client/modules/NotesModule.tsx`, the shared HTML sanitizer, note serialization, editor styles, exports and existing tests. Recheck the latest source in AI Studio because it may be ahead of GitHub.

The inspected GitHub version contains these concrete weaknesses:

- `tokenizeTextWithMath` and `normalizeLatexSource` primarily expect standard single-backslash delimiters. The reported input includes escaped Markdown/LaTeX representations such as `\\(Z\_{in}\\)` and `\\[...\\]`. A regex can match from the second opening backslash, leaving stray characters or passing an incorrectly escaped formula to KaTeX.
- `formatInlineMarkdownAndMath` tokenizes math first and applies bold/italic Markdown separately to each remaining text fragment. Thus bold spans containing math, such as `**Input Impedance (\(Z_{in}\)):**`, can lose their formatting.
- `parseMarkdownExplanationToHtml` is a line-oriented parser. It flattens nested list indentation, has limited multiline math handling, and splits table rows using `.split('|')` without accounting for escaped pipes, code or mathematical expressions. It also needs correct handling of horizontal rules and unmatched fences.
- `extractAndPreprocessHtmlMath` uses regular expressions to replace nested KaTeX/MathML/MathJax HTML. A match can terminate at an inner closing span and leave duplicate or malformed markup.
- `processPastedClipboard` returns early when HTML appears to contain rendered math, even when extraction is incomplete. It needs to evaluate both clipboard representations and choose a high-fidelity result rather than assume one format is always better.
- `handlePasteUniversal` only intercepts certain results. The medium-confidence branch allows native paste, then `applyMathSuggestion` inserts another copy rather than reliably replacing the original pasted range. Preserve mode and ordinary rich content also need explicit safe handling.

These are source-code findings, not a confirmed diagnosis of the actual Windows clipboard payload. Reproduce the issue and verify the actual failing path before changing it.

## 3. One shared clipboard conversion pipeline

Implement a unified pipeline for the main note flow, free writing regions, text boxes, and shared child notes. Reuse the existing KaTeX renderer and note model wherever possible.

1. Read both `text/html` and `text/plain` from the same paste event.
2. Identify HTML, Markdown, plain prose, explicit math and mixed content without treating an entire document as one equation.
3. Protect code fences, inline code, literal paths, URLs and currency from math conversion.
4. Extract structured math from HTML using a DOM parser, including outer KaTeX nodes and their `application/x-tex` annotations, MathML and supported MathJax source. Replace each outer equation exactly once. Do not use regex to match arbitrary nested HTML.
5. Normalize confirmed escaped mathematical regions only, then parse Markdown and math together using a robust syntax-aware parser or a properly tested token/AST pipeline. Preserve nesting and formatting around equations.
6. Validate each equation separately with KaTeX. Render valid formulas, preserve invalid or unsupported ones as editable original source, and continue formatting the rest of the document.
7. Sanitize untrusted HTML and generated markup using a strict allowlist compatible with the existing math nodes. Preserve only safe attributes and links; disable active content, unsafe URLs and external execution. Use safe KaTeX settings, including `trust: false`.
8. Insert the resulting structured content exactly once at the active caret or selected range. Update the note model, layout measurement, dirty state and autosave. Restore a usable caret after insertion.

Prefer a mature Markdown parser with compatible math support over extending fragile regular expressions indefinitely. Keep processing local and offline. No paid API or LLM call should be necessary.

## 4. Escape normalization and supported syntax

Support ordinary LaTeX and escaped Markdown representations when the context and validation establish that conversion is intended:

- Inline: `\( ... \)` and `$ ... $`.
- Display: `\[ ... \]` and `$$ ... $$`, including multiline blocks.
- Escaped delimiters: `\\( ... \\)` and `\\[ ... \\]` where these are literal clipboard characters rather than JSON serialization artifacts.
- Markdown-escaped subscripts such as `Z\_{in}` and `r\_\pi` inside confirmed math spans, when the intended subscript can be recovered reliably.
- Fractions, subscripts, superscripts, Greek letters, parallel resistance, roots, integrals, sums, limits, inequalities, text in math, matrices, aligned equations and cases.

Do not globally remove backslashes or underscores. Preserve intentional literal underscores (`\_`), LaTeX row separators (`\\`), escaped braces, literal currency, code and Windows paths. Distinguish serialization escaping from actual clipboard text. Keep the original source available for recovery. If a normalization is ambiguous, preserve the original or offer a nonblocking preview rather than silently changing mathematical meaning.

## 5. Preserve complete document structure

Normal paste must retain headings, bold and italic text (including emphasis spanning math nodes), nested ordered and unordered lists, paragraphs, horizontal rules, links, code blocks, and tables containing equations. Decode HTML entities in the appropriate text context without double decoding or introducing executable markup.

Inline math stays within its sentence. Display equations occupy their own properly structured block, including when a formula follows a bold list label. Do not place invalid block elements inside paragraphs. Keep list nesting, table column counts, row order and every formula intact. Use local horizontal scrolling for wide tables or equations rather than clipping the entire note canvas. Preserve readable spacing in light and dark themes.

Do not rewrite, correct, simplify, or invent the user's mathematical content. This is a formatting feature, not an electronics answer checker.

## 6. Reproduction fixture

Use this representative excerpt of the user's failing amplifier notes as a literal plain-text clipboard fixture. The doubled backslashes before delimiters are intentional in this fixture; also test an equivalent version with standard single-backslash delimiters and ordinary LaTeX subscripts. Test the full original BJT/MOSFET explanation supplied by the user when available.

```text
Here are the mathematical formulas for **Input Impedance (\\(Z\_{in}\\))**, **Output Impedance (\\(Z\_{out}\\))**, **Voltage Gain (\\(A_v\\))**, and **Current Gain (\\(A_i\\))** using small-signal Hybrid-\\(\pi\\) parameters.

---

### **Small-Signal Device Parameters Reference**

- **BJT:**&#x20;
  - Transconductance: \\(g_m = \frac{I\_{CQ}}{V_T}\\) (where \\(V_T \approx 26\text{ mV}\\) at room temperature).
  - Base input resistance: \\(r\_\pi = \frac{\beta V_T}{I\_{CQ}} = \frac{\beta}{g_m}\\).
  - Transistor output resistance: \\(r_o = \frac{V_A}{I\_{CQ}}\\).
- **MOSFET:**
  - Transconductance: \\(g_m = \sqrt{2 \mu_n C\_{ox} \frac{W}{L} I\_{DQ}}\\).

### **1. BJT Configurations**

#### **A. Common Emitter (CE)**

- **With Bypassed Emitter (\\(C_E\\)) / Without \\(R_E\\):**
  - **Input Impedance (\\(Z\_{in}\\)):** \\[Z\_{in} = (R_1 \parallel R_2) \parallel r\_\pi\\]
  - **Voltage Gain (\\(A_v = v_o / v_i\\)):** \\[A_v = -g_m (r_o \parallel R_C \parallel R_L) \cdot \left(\frac{Z\_{in}}{Z\_{in} + R_S}\right)\\]

### **Quick Formula Lookup Summary**

| Metric | CE (BJT) | CC (BJT) | CS (MOSFET) |
| --- | --- | --- | --- |
| **\\(Z\_{in}\\)** | \\(r\_\pi\\) | \\(r\_\pi + (1+\beta)R_E\\) | \\(\infty\\) |
| **\\(A_v\\)** | \\(-g_m (R_C \parallel r_o)\\) | \\(\approx \frac{g_m R_E}{1 + g_m R_E}\\) | \\(-g_m (R_D \parallel r_o)\\) |
```

Expected: a structured note with nested bullets, bold headings and labels, rendered inline and display math, and an intact four-column table. There must be no unintended visible Markdown delimiters, stray escape backslashes, duplicate equations or missing text. The complete original explanation has six amplifier configurations and a seven-column lookup table; all must survive when pasted in one operation.

## 7. Paste modes and editing

Default to automatic rich formatting for high-confidence content. Keep the existing Auto / Ask / Preserve preferences meaningful. Ask mode must offer a real preview of the formatted result; if raw content has already been inserted, conversion must replace precisely that range, not append a duplicate. Alternatively defer insertion until the user chooses, preserving the selection. Preserve mode must insert the original text safely without conversion. Keep the original clipboard source accessible through undo or a source-recovery action.

Provide optional Paste as Plain Text (Ctrl+Shift+V) where compatible with the editor. Do not require a new button for normal formatting. Keep math nodes editable through the existing equation-edit interaction. Ensure one paste is one coherent undo operation and does not alter surrounding content or note layout.

## 8. Mandatory regression tests

Add automated fixtures for all of the following and assert the resulting document structure and math-node counts, not merely the presence of a KaTeX CSS class:

- The complete mixed technical explanation and representative escaped fixture above, standard delimiters, and clipboard HTML plus plain text together.
- Bold text containing inline math, nested lists, display equations after list labels, multiline display equations, horizontal rules and math inside table cells.
- Escaped pipes and math containing vertical bars in tables; malformed table rows must not silently lose content.
- Standalone matrix `\begin{bmatrix}1&2\\3&4\end{bmatrix}`, aligned equations and cases; preserve row separators.
- Intentional literal underscores, escaped braces, ordinary subscripts, currency `$10 and $20`, Windows paths, inline code and fenced code containing math-like syntax.
- Realistic nested KaTeX and MathJax clipboard HTML, with annotations, duplicated visual/accessibility representations and surrounding prose; exactly one editable node per equation.
- Mixed valid and invalid equations, unmatched delimiters, unsupported commands, and a long document; no silent loss of source text.
- Malicious HTML and unsafe URLs; sanitization must not be weakened.
- Auto, Ask, Preserve, cancel suggestion, undo, caret placement, selection replacement, and no duplicate insertion.
- Main note, text box, free writing region and shared child note; save, reload, reopen and edit the equations. Verify supported PDF, HTML and native note exports preserve content and formatting to the extent supported by each format.
- Actual Ctrl+V from ChatGPT or another AI response in the AI Studio preview and in the packaged Windows app. Inspect the clipboard MIME types locally if necessary; do not log or upload private clipboard content.

Use disposable notes and test workspaces. Run the existing test suite, type checks, lint and production build. Report native Windows testing separately if it cannot be performed in AI Studio.

## 9. Completion requirements

Implement the fix, not merely a plan. Preserve the existing note layout, theme system, shared-note identity, autosave, file attachments, database, security restrictions and Windows update infrastructure. Do not change unrelated modules or create a second paste engine. Keep GitHub synchronization compatible with the linked AI Studio project.

Report the reproduced root cause, changed files, parser approach, actual automated test results, manual paste results and any remaining limitations. Do not claim the full amplifier document works until the full mixed-content paste has been tested. A successful matrix test alone is insufficient.
