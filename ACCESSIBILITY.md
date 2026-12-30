# Accessibility Statement

**VerbalPDF** is committed to providing an accessible, keyboard-friendly, and hands-free-capable PDF editing experience that runs 100% locally in your browser.

---

## Accessibility Features Built Into VerbalPDF

### 1. Hands-Free Offline Voice & Natural-Language Control
- **100% Local Speech Recognition (`🎙️ Speak`):** Users can edit text, fill form fields, check boxes, add signatures, rotate/merge/split pages, convert formats, extract OCR text, navigate pages, zoom, and undo/redo using spoken English or Chinese (`EN | 中文 | Auto`) commands without needing cloud connectivity.
- **Natural-Language Command Bar:** Every voice command can also be typed directly into the top command input (`#verbal-command-input`) and triggered with `Enter`.

### 2. Keyboard Navigation & Shortcuts
- `Tab` / `Shift + Tab`: Navigate across header actions, command input, page pager, zoom controls, right-drawer tabs, and modal dialogs.
- `Enter`: Run typed verbal command or commit an active inline PDF line edit (`Shift + Enter` inserts a line break inside multi-line boxes).
- `Ctrl + F` / `Cmd + F`: Open Find & Replace modal.
- `Ctrl + Z` / `Cmd + Z` & `Ctrl + Y` / `Cmd + Y`: Undo and Redo document and object edits.
- `Escape`: Dismiss open popovers/modals or cancel an active inline edit.

### 3. Screen Reader & Semantic Markup
- Landmark elements (`<header>`, `<nav>`, `<section>`, `<main>`, `<aside>`) and explicit `aria-label` / `aria-labelledby` attributes on icon buttons, modal dialogs (`role="dialog"`, `aria-modal="true"`), tab lists (`role="tablist"`, `role="tab"`), and status banners (`role="status"`, `aria-live="polite"`).
- **Offline OCR Text Extraction (`📋 Extract Text`):** Makes text locked inside raster images and scanned PDFs accessible to screen readers, copy/paste, `.txt`, and editable `.docx` export completely offline.

### 4. Visual Readability & Contrast
- Zoom controls (`−`, `+`, `Fit`) and collapsible right inspector (`◨ Panel`) to maximize document reading area.
- Built-in **Format Guard** encouraging pure `#000000` high-contrast body text on white document backgrounds and consistent readable point sizes.

---

## Known Limitations & Feedback

- Complex multi-column PDF canvases rendered via `<canvas>` rely on overlaid interactive hit boxes, form inputs, or **`📋 Extract Text`** for assistive-technology text reading.
- If you encounter an accessibility barrier or screen-reader issue, please open an issue using our [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.yml) with `[Accessibility]` in the title so we can prioritize a fix.
