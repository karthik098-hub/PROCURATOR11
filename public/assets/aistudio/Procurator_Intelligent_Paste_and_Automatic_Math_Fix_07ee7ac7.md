# PROCURATOR — INTELLIGENT PASTE AND AUTOMATIC MATHEMATICAL FORMATTING

## 1. Objective

The existing Notes application is satisfactory in its general design. However, the mathematical equation insertion and clipboard processing functionality do not match my requirements.

Currently, the editor provides a separate Math button that opens an Insert KaTeX Equation dialog. This dialog also fails to render some valid LaTeX expressions.

This is not the workflow I want.

I want mathematical expressions to be automatically detected, interpreted and rendered whenever I paste content into the Notes editor.

Correct the existing implementation without redesigning unrelated Notes functionality.

## 2. Fundamental requirements

The mathematical rendering system must be integrated directly into normal editing and clipboard processing.

When I copy an explanation from ChatGPT, another AI assistant, a website, a textbook or another document and paste it into Procurator, the application must automatically recognize the mathematical expressions within that content.

I must not be required to:

- Click a separate Math button.
- Open an equation insertion dialog.
- Copy each equation individually.
- Manually remove LaTeX delimiters.
- Select mathematical content before pasting.
- Separate mathematical equations from ordinary text.
- Manually convert every mathematical expression.

The default Ctrl+V operation must handle these requirements.

Remove the separate Math insertion button from the primary editor toolbar.

Retain the underlying mathematics rendering functionality and an appropriate way to edit existing equations.

## 3. Universal intelligent paste engine

Implement one shared intelligent paste engine used by every editable Notes surface.

It must operate inside:

- The normal continuous document editor.
- Independent text boxes.
- Free-positioned writing regions.
- Shared child notes.
- Nested child notes.
- Other rich-text editing surfaces within Notes.

Do not implement mathematical detection exclusively in the main document editor.

Do not maintain different incompatible clipboard-processing systems for each editor.

Pasting identical content into a normal document and a text box must produce equivalent formatting.

## 4. Automatic content detection

Whenever clipboard content is pasted, inspect the available clipboard representations.

Recognize:

- Plain text.
- HTML.
- Markdown.
- Rich text.
- LaTeX.
- MathML.
- KaTeX-generated HTML.
- MathJax-generated HTML.
- Unicode mathematical notation.
- Tables.
- Lists.
- Code blocks.
- Hyperlinks.
- Images.

The system must recognize mixed content containing ordinary text, headings, mathematical expressions, tables and other supported formatting.

Do not treat the entire pasted explanation as a single mathematical equation.

## 5. Mathematical delimiter recognition

Automatically recognize mathematical expressions enclosed in the following delimiters:

```latex
$ ... $

$$ ... $$

\( ... \)

\[ ... \]
```

Also support recognized mathematical environments where the rendering engine permits them:

```latex
\begin{aligned}
...
\end{aligned}

\begin{cases}
...
\end{cases}

\begin{matrix}
...
\end{matrix}

\begin{pmatrix}
...
\end{pmatrix}
```

Support multiline mathematical expressions.

Do not use simplistic regular expressions that fail on escaped characters, nested braces, multiline expressions or adjacent mathematical content.

Use an appropriate parser or robust tokenization strategy.

## 6. Correct the existing KaTeX rendering failure

The existing equation insertion dialog fails to render an expression similar to:

```latex
\(\int x^{n}\,dx=\frac{x^{n+1}}{n+1}+C\quad \implies \quad \int x^{2}\,dx=\frac{x^{3}}{3}+C\)
```

Investigate the actual root cause.

One possible cause is that the renderer receives the outer mathematical delimiters instead of the underlying LaTeX expression.

For example, when using the KaTeX rendering API, the normalized equation source should be:

```latex
\int x^{n}\,dx=\frac{x^{n+1}}{n+1}+C\quad \implies \quad \int x^{2}\,dx=\frac{x^{3}}{3}+C
```

The outer delimiters determine whether the expression is inline or displayed as a block. They should not be passed as part of the expression when the rendering API expects delimiter-free LaTeX.

Inspect and correct:

- Delimiter extraction.
- Backslash escaping.
- Clipboard serialization.
- JSON encoding and decoding.
- Multiline expression handling.
- KaTeX configuration.
- KaTeX stylesheet loading.
- Mathematical editor node serialization.
- Rendering error handling.

Do not blindly remove all backslashes.

Commands such as `\frac`, `\int`, `\sqrt` and `\alpha` require their backslashes.

Do not change the mathematical meaning of the original expression.

## 7. Inline mathematical expressions

When pasted content contains an inline expression, render it within the surrounding sentence.

Example input:

```latex
The angular frequency is \(\omega=2\pi f\), where \(f\) is the frequency.
```

Expected behaviour:

- Preserve the complete sentence.
- Render both mathematical expressions.
- Keep them inline with the surrounding text.
- Maintain normal paragraph wrapping.
- Do not create separate text boxes for the equations.
- Do not insert unnecessary line breaks.

## 8. Display mathematical expressions

When pasted content contains display mathematics, render the expression as a separate mathematical block.

Example:

```latex
The Fourier transform is defined as:

\[
X(\omega)=\int_{-\infty}^{\infty}x(t)e^{-j\omega t}\,dt
\]

This converts a time-domain signal into a frequency-domain representation.
```

The definition, equation and explanation must remain in their original sequence.

The displayed equation should be centered by default.

The user must be able to change its alignment where supported.

Do not place the equation inside a separate movable text box unless the user explicitly requests that operation.

## 9. Automatic conversion and confirmation

Implement three levels of mathematical detection confidence.

### High confidence

Automatically convert clearly identified and successfully validated mathematical expressions.

Examples:

```latex
\frac{a}{b}
```

```latex
\[
\frac{dy}{dx}=3x^2
\]
```

```latex
\(\omega=2\pi f\)
```

No confirmation dialog is necessary.

### Medium confidence

If content appears mathematical but lacks clear delimiters or contains ambiguous formatting, paste it normally and display a small, non-blocking suggestion.

Example:

```text
Mathematical expressions detected.

[Convert equations] [Preview] [Keep original]
```

The suggestion should appear near the pasted content or in a compact notification.

Do not open a large modal automatically.

### Low confidence

Preserve the original content without modification.

Do not convert ordinary text merely because it contains numbers, operators or special characters.

## 10. Mathematical correction

Implement safe, deterministic normalization of common formatting problems.

Examples include:

- Removing recognized outer mathematical delimiters.
- Correcting serialization-related escaping problems.
- Normalizing supported mathematical whitespace.
- Recognizing mathematical source embedded in copied HTML.
- Repairing unambiguous delimiter formatting.
- Recognizing supported multiline equation environments.

Do not automatically invent missing mathematical terms.

Do not change signs, coefficients, exponents, variables or integration limits.

Do not silently modify an equation merely because the application believes it is mathematically incorrect.

If an expression cannot be rendered safely, preserve the original source and offer correction.

## 11. Copying content from AI assistants

This is a primary use case.

I frequently copy complete engineering explanations from AI assistants.

Such content may include:

- Definitions.
- Headings.
- Derivations.
- Mathematical equations.
- Matrices.
- Tables.
- Circuit-related formulas.
- Worked examples.
- Code.
- Lists.
- Explanatory paragraphs.

When I paste an entire explanation, Procurator must preserve its structure.

For copied HTML containing KaTeX or MathJax elements, extract the original mathematical source where available.

For example, mathematical source may be available in MathML annotations or other supported metadata.

Do not insert both the visible rendered equation and its hidden accessibility representation as duplicate content.

Do not convert mathematical equations into permanent screenshots when editable source is available.

If HTML contains incomplete mathematical metadata, inspect the plain-text clipboard representation as a possible fallback.

## 12. Supported mathematical notation

Ensure reliable rendering of:

- Fractions.
- Integrals.
- Multiple integrals.
- Derivatives.
- Partial derivatives.
- Differential equations.
- Summations.
- Products.
- Matrices.
- Determinants.
- Vectors.
- Limits.
- Greek symbols.
- Subscripts.
- Superscripts.
- Complex numbers.
- Laplace transforms.
- Fourier transforms.
- Z-transforms.
- Trigonometric functions.
- Piecewise functions.
- Aligned derivations.
- Probability expressions.
- Logic expressions.
- Electrical engineering formulas.

Use locally bundled KaTeX or another appropriate mathematical rendering engine.

No internet connection, external AI model or paid API must be required for standard mathematical rendering.

## 13. Prevent incorrect mathematical detection

The paste engine must not mistakenly convert:

- Currency values.
- Programming code.
- Windows file paths.
- URLs.
- Markdown code fences.
- Inline code.
- Ordinary numbered lists.
- Regular expressions.
- Shell commands.
- Normal text containing mathematical-looking characters.

For example:

```text
The component costs $10 and the sensor costs $20.
```

This must remain ordinary text.

Likewise:

```javascript
const result = x ** 2 + 10;
```

This must remain code.

Math detection must respect the surrounding content structure.

## 14. Editable mathematical expressions

After conversion, equations must remain editable.

When I double-click an existing rendered equation, display its original LaTeX source and a live preview.

Allow:

- Editing the source.
- Switching between inline and display mode.
- Copying the LaTeX source.
- Restoring the original pasted expression.
- Deleting the equation.
- Cancelling changes.

This contextual editing interface is acceptable.

However, a separate manual equation insertion dialog must not be required for ordinary pasting.

## 15. Automatic detection during typing

In addition to paste detection, support mathematical recognition during normal typing.

For example, when I finish typing:

```latex
$\frac{a}{b}$
```

The editor should recognize the completed mathematical expression.

Convert it automatically or provide a small conversion suggestion according to the selected preferences.

Do not interrupt the user while an expression is incomplete.

Do not continuously move the cursor or replace text while the user is still entering a mathematical command.

## 16. Intelligent paste settings

Add mathematical detection preferences to the existing Notes & Editor settings.

Provide the following modes:

### Automatic — default

Convert clearly recognized mathematical expressions automatically.

Ask only when the expression is ambiguous.

### Ask before converting

Display a compact conversion suggestion whenever mathematical content is detected.

### Preserve original

Paste content without automatic mathematical conversion.

The user can subsequently select content and convert it through a contextual command.

Also preserve a Paste as Plain Text operation.

These settings must apply consistently across all Notes editing surfaces.

## 17. Undo and recovery

Automatic mathematical conversion must participate in the editor's normal undo history.

Pressing Ctrl+Z after pasting must behave predictably.

Provide a way to restore the original pasted representation if the automatic conversion is incorrect.

Never discard the original mathematical source.

An unsuccessful mathematical conversion must not cause the surrounding pasted explanation to disappear.

If one equation fails to render, the other valid equations and ordinary text must still be inserted successfully.

## 18. Persistence

Save mathematical expressions as structured editable content.

Preserve:

- Original mathematical source.
- Normalized rendering source.
- Inline or display mode.
- Alignment.
- Position within the document.
- Relevant formatting.
- Conversion state where necessary.

Verify that equations remain correctly rendered after:

- Closing and reopening a note.
- Restarting Procurator.
- Opening a text box as a separate note.
- Editing shared child-note content.
- Exporting and importing a native note.
- Restoring a backup.

Do not store only the rendered HTML if doing so prevents reliable editing or restoration.

## 19. Integration with existing document flow

Preserve the previously implemented writing and layout corrections.

Mathematical expressions must:

- Participate in normal document flow.
- Remain inside their intended writing region.
- Respect text-box boundaries.
- Respect object wrapping.
- Reflow appropriately when a text box is resized.
- Avoid appearing behind text, link or file boxes.
- Remain compatible with expandable canvas functionality.

For equations wider than the available region, provide appropriate overflow handling without hiding mathematical terms.

## 20. Export integration

Ensure mathematical expressions remain correctly rendered in supported exports.

Prioritize:

- PDF.
- HTML.
- Native Procurator format.
- DOCX where practical.

Preserve the mathematical appearance and surrounding document arrangement.

Native exports must retain editable LaTeX source.

Markdown exports should retain appropriate mathematical delimiters.

Do not silently replace mathematical expressions with unreadable raw commands in visual exports.

## 21. Mandatory acceptance tests

Test actual clipboard operations in the running Electron application.

Do not rely exclusively on isolated KaTeX rendering tests.

### Test 1

Paste:

```latex
\(\int x^{n}\,dx=\frac{x^{n+1}}{n+1}+C\)
```

Verify that the expression renders correctly.

### Test 2

Paste:

```latex
$$
X(\omega)=\int_{-\infty}^{\infty}x(t)e^{-j\omega t}\,dt
$$
```

Verify correct display mathematics.

### Test 3

Paste:

```latex
The bandwidth is \(BW=f_H-f_L\), where \(f_H\) is the upper cutoff frequency.
```

Verify correct inline mathematics.

### Test 4

Paste:

```latex
\[
A=
\begin{bmatrix}
1 & 2 \\
3 & 4
\end{bmatrix}
\]
```

Verify correct matrix rendering.

### Test 5

Paste a complete AI-generated explanation containing headings, paragraphs, tables and multiple mathematical expressions.

Verify that the complete structure is preserved.

### Test 6

Repeat the previous tests inside an independent text box.

### Test 7

Repeat the tests inside a shared child note.

### Test 8

Paste HTML containing rendered KaTeX or MathJax mathematics.

Verify that equations are not duplicated.

### Test 9

Paste malformed mathematical content.

Verify that the original source remains available and a correction suggestion appears.

### Test 10

Paste currency values, code blocks, file paths and URLs.

Verify that false mathematical conversions do not occur.

### Test 11

Undo a mathematical paste operation.

Verify that document history behaves correctly.

### Test 12

Restart Procurator.

Verify that all inserted equations remain rendered and editable.

### Test 13

Export the note as PDF.

Verify that mathematical expressions are rendered correctly.

### Test 14

Verify that no separate Math insertion button or mandatory equation insertion dialog is required to complete any of the paste workflows.

## 22. Preserve existing functionality

Do not damage:

- Normal continuous typing.
- Click-to-type writing regions.
- Independent text boxes.
- Direct object dragging and resizing.
- Automatic text wrapping.
- Embedded links.
- File boxes.
- PDF viewers.
- Shared child notes.
- Internal note linking.
- Autosave.
- Existing saved notes.
- Native note import and export.
- Theme customization.
- Existing document arrangement.

This task concerns intelligent paste and mathematical formatting, not a complete Notes redesign.

## 23. Final execution instructions

Inspect the existing Notes editor, clipboard handlers, mathematical rendering components, editor extensions and document serialization.

Identify why the current mathematical rendering fails.

Implement a shared intelligent paste pipeline.

Integrate it into every rich-text editing surface.

Remove the separate Math button from the primary toolbar.

Make automatic mathematical detection the default behaviour.

Use contextual suggestions for ambiguous expressions.

Run the actual application and execute the acceptance tests.

Run type checking, linting, existing tests and production builds.

Fix all introduced regressions.

Do not stop after repairing the existing KaTeX dialog.

Do not stop after adding another mathematical insertion button.

Do not merely provide an implementation plan.

The required result is an intelligent Notes editor that automatically recognizes and renders mathematical expressions whenever I paste ordinary educational content into it.

Report the actual root cause, implementation changes, executed tests and remaining limitations.
