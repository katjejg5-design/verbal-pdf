# VerbalPDF (Paperline PDF Editor)

**VerbalPDF** is a 100% local, offline, privacy-first browser PDF studio for **format-preserving in-place text & paragraph editing**, **Word & Image ↔ PDF format conversion**, **PDF merge, split & page rotation**, **non-destructive offline OCR text extraction**, **font unification**, **interactive form filling**, **signatures**, **resume/document format auditing**, and **offline voice/natural-language commands**.

> **100% Client-Side & Offline Processing:** Your PDF/Word/image files and microphone audio never leave your device. The local server only serves static files (`localhost` / `127.0.0.1`), while all PDF rendering, PDFium WebAssembly text rewriting, paragraph reflow, format conversion, merge/split, Tesseract WASM OCR text extraction, Whisper WASM speech recognition, form filling, signing, and exporting run directly inside your browser with **zero external network or CDN requests**.

---

## Repository Overview & Branches (`main` / `codex` vs `Antigravity`)

This repository is built on a self-hosted **PDF.js** + **PDFium WebAssembly** (`pdfium.wasm`) + **pdfcanvas** runtime under `public/vendor/original-edit/` and maintains two interfaces:

### `codex` & `main` Branches — Original Green Paperline Editor (100% Offline)
- Provides the original lightweight green Paperline shell (`public/index.html`, `public/styles.css`, `public/app.js`).
- Focused on direct PDFium line editing, find-and-replace, basic font unification, movable text boxes, and drawn/typed signatures.
- Launched with Node.js 18+ (`node server.js` or `start-paperline.ps1` on `http://127.0.0.1:4173`).

### `Antigravity` Branch *(Current Branch)* — VerbalPDF Studio, Format-Preserving Reflow, Offline Voice & Forms
Preserves `server.js`, `package.json`, `start-paperline.ps1`, `public/original-text-demo.html`, and `public/vendor/original-edit/` while upgrading the main application (`public/index.html`, `public/styles.css`, `public/js/*`, `serve.ps1`, `launch.bat`) into the full **VerbalPDF** 2-column studio:

- **Format-Preserving Line & Paragraph Engine:** Commits inline text edits directly onto the PDF canvas (no floating HTML preview shift) while preserving exact vertical point sizes, multi-line paragraph word-wrap, flush justified margins, inline superscripts/siblings (`[1]`, `8th`, `R²`, `°C`), and vector underlines.
- **Bidirectional Format Converter (`🔄 Convert`):** Converts **Word (`.docx`, `.txt`, `.md`, `.html`) ↔ PDF** and **Images (`.png`, `.jpg`, `.webp`, `.bmp`, `.svg`) ↔ PDF** completely offline, with automatic JPEG EXIF photo orientation normalization, per-image pre-rotation, and multi-page `.zip` image export.
- **PDF Merge, Split, Extract, Page Delete & Rotation (`📑 Merge / Split` & `↺` / `↻ Rotate`):** Combines multiple PDFs/Word/images with drag-free reordering and per-file page ranges, extracts custom page subsets, splits every *N* pages or by custom ranges into `.zip`, deletes selected pages, and rotates single or all pages (`90° CW` / `90° CCW` / `180°`, fully undoable).
- **Non-Destructive Offline Text Extraction (`📋 Extract Text`):** Extracts clean text from native PDF pages and runs vendored **Tesseract.js v5 SIMD WASM OCR** (`English`, `中文 + English`, `中文`) on images and scanned pages without modifying the page visually—ready to copy or download as `.txt` or editable `.docx`.
- **Layout-Preserving Font Unification:** Converts all editable text runs to **Arial**, **Times**, or **Courier** style without breaking justified margins, superscript positions, point sizes, or title underlines.
- **100% Offline Bilingual Voice & Smart Fuzzy Matching (`🎙️ Speak · EN | 中文 | Auto`):** Bundled quantized multilingual `whisper-base` + multi-threaded ONNX SIMD WASM (`public/vendor/local-speech/`), lossless `AudioWorklet` raw PCM capture with a 360 ms pre-speech buffer, and live PDF-vocabulary fuzzy target snapping (plus a 1-click confirmation pill for medium-confidence matches).
- **Interactive AcroForm Filling & Flattening:** Bidirectional editing of fillable text inputs, checkboxes, radio buttons, and dropdowns directly on the PDF page and in the **Forms** drawer, with optional **Lock / flatten fields**.
- **Signatures & Scanned-PDF Overlay Tools:** Draw, type (3 styles), or upload PNG/JPG signatures (with white-background removal), plus **Text Box**, **Check ✓**, **Today's Date**, **Whiteout**, and **Highlight** sub-tools.
- **VMock / ATS Format Check & Auto-Fix:** One-click audit and auto-repair for pure `#000000` ink, uniform body/heading font sizes, section heading spacing, orphaned `|` delimiters, bullet punctuation, and margins/fill.
- **Zero-Dependency Windows PowerShell Server:** Includes `serve.ps1` (with running-instance reuse and automatic free-port fallback `8766..8785`) and one-click `launch.bat` — no Node.js or Python installation required.

See [ORIGINAL-TEXT-DEMO.md](ORIGINAL-TEXT-DEMO.md) for notes on the standalone minimal demo route (`/original-text-demo.html`).

---

## Core Functions in Detail

### 1. Format-Preserving Direct Text & Paragraph Editing (`✏️ Edit Text`)
- **Direct Canvas Commit & Focus Stability:** Click any sentence to open the inline editor. Click, double-click words, or drag-select characters freely inside the line, toggle **Bold (`B`)**, **Italic (`I`)**, or ink swatches without losing focus, and press **`Enter`** (or click outside the line) to commit directly into the PDF while preserving exact zoom, scroll position, and full **Undo / Redo** (`↩` / `↪`).
- **Exact Font Metrics & Clean Glyph Spacing:** Computes true vertical font height from `|mat.d|` (preventing `±30%` fallback size jumps), creates fresh spec-valid PDF text objects (preventing Word `TJ`-kerning character collisions and reload blanking), and normalizes CJK composite unit glyphs (`℃` → `°C`, `℉` → `°F`).
- **Automatic Paragraph Word-Wrap Reflow:** Short word additions fit smoothly within justified margins; longer multi-word additions (`>1.055×` column width) automatically wrap across subsequent lines of the same paragraph—and if an extra line is needed, shift lower body content down cleanly while keeping bottom-margin page numbers pinned.
- **Multi-Run Sibling & Superscript Isolation:** Automatically isolates shared `BT...ET` multi-chunk lines and shifts inline siblings and superscripts (`[1]`, `8th`, `R²`, `26.5°C`, pipe-separated columns) sequentially without overlapping, while keeping right-aligned dates and tab columns anchored.
- **Line Deletion Compaction:** Clearing an entire line removes its PDF text object and shifts following aligned lines (and nearby vector bullets) upward within the same paragraph block.

### 2. Layout-Preserving Document Font Unification
- Available under **`Edit` tab → `More: Unify all document fonts`** (or via command `unify font to Arial` / `Times` / `Courier`).
- Rewrites every editable text run across all pages to a consistent typeface (**Arial style** via bundled `Liberation Sans`, **Times style**, or **Courier style**) while preserving each run's exact point size, bold/italic weight, superscript offsets, flush justified right edges, right-margin bounds, and horizontal vector underlines.

### 3. Interactive Forms, Flat-Form Overlays & Signatures
- **AcroForms (`Forms` Tab & On-Page Inputs):** Auto-detects interactive PDF fields on load and syncs values live between on-page widgets and the **Forms** sidebar. Preserves the `/AcroForm` dictionary across PDFium text edits and export (check **Lock / flatten fields** in the top bar before saving if you want read-only flattened fields).
- **Flat & Scanned PDFs (`📝 Fill & Mark`):** Switch sub-tools to **Select / Move**, **Text Box**, **Check ✓** (high-DPI vector PNG checkmark), **📅 Today's Date** (fills an empty date form field if present, or stamps `YYYY-MM-DD`), **Whiteout**, or **Highlight**.
- **Signatures (`✒️ Sign`):** Draw smoothly on a canvas, type your name in **Script / Formal / Modern** calligraphy styles, or upload a signature photo/scan with automatic white-background removal. Saved signatures stay in your session list for one-click placement and corner resizing.

### 4. VMock / Resume Format Check & Auto-Fix (`Format` Tab)
- **Check:** Audits pure `#000000` ink color (allowing blue ink on explicit email/web links), body & heading point-size uniformity, vertical spacing before/after uppercase section headings, bullet-ending period consistency, and page margins/fill density.
- **Auto-Fix:** Normalizes off-black slate/charcoal text to `#000000`, snaps minor body font-size drift to the dominant body size, evens out section heading gaps, and cleans up orphaned `|` separators after text deletions.

### 5. Bidirectional Format Converter, Merge / Split / Rotate & Offline OCR Text Extraction
- **Format Converter (`🔄 Convert` or Direct File Open/Drop):**
  - **Word / Images → PDF:** Drop `.docx`, `.png`, `.jpg`, `.webp`, `.bmp`, `.svg`, `.txt`, `.md`, or `.html` directly onto VerbalPDF or into **`🔄 Convert`**. JPEG EXIF camera orientation tags (`Orientation 1..8`) are automatically normalized upright, with optional per-image `↻` pre-rotation, page size (`Auto` / `A4` / `Letter`), orientation, and margin presets.
  - **Current PDF → Word / Images:** Export your edited PDF (including filled AcroForms and signatures) to an editable Microsoft Word **`.docx`** (or exact visual-layout `.docx`) or crisp `150 DPI` / `300 DPI` **PNG / JPG** images (bundled as a single `.zip` for multi-page exports).
- **Merge, Split, Extract, Delete & Rotate Pages (`📑 Merge / Split` & `↺` / `↻ Rotate`):**
  - **Merge:** Queue multiple `.pdf`, `.docx`, and image files (plus **`+ Include Current Open PDF`**), reorder with `↑`/`↓`, set optional per-file page ranges (`1-3, 5`), and open directly in VerbalPDF or download.
  - **Split / Extract / Delete:** Click visual page chips (`1..N`) or enter ranges to extract selected pages into 1 PDF, split every *N* pages into `.zip`, split by custom range groups (`1-2, 3-5`) into `.zip`, or delete pages (undoable via `↩` / `Ctrl+Z`).
  - **Page Rotate:** Click **`↺`** or **`↻ Rotate`** beside the page selector to rotate the current page `90°` left or right (`Shift+Click` rotates all pages), or batch-rotate custom ranges inside **`📑 Merge / Split`**.
- **Offline Text Extraction (`📋 Extract Text`):**
  - Extracts vector PDF text (including your live VerbalPDF edits and filled forms) on native pages and automatically runs local offline Tesseract WASM OCR (`English`, `中文 + English`, or `中文`) on scanned or image pages **without modifying or repainting the document**. Review/edit the extracted text and click **`📋 Copy Text`**, **`⬇ Save .txt`**, or **`⬇ Save .docx`**.

---

## Run Locally

### Option 1: Windows PowerShell (Zero Dependencies — No Node.js Required)
Double-click **`launch.bat`**, or run in PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\serve.ps1 -OpenBrowser
```

Opens [http://localhost:8765](http://localhost:8765). If VerbalPDF is already running on port `8765`, `serve.ps1` reuses the running server and opens the browser cleanly; if another app holds `8765`, it automatically binds the next available port (`8766..8785`).

### Option 2: Node.js 18+ (macOS / Linux / Windows)
No `npm install` step is required:

```bash
node server.js
```

Opens on [http://127.0.0.1:4173](http://127.0.0.1:4173) (on Windows, you can also run `.\start-paperline.ps1`).

> **Why `localhost` is required:** Opening `public/index.html` directly over `file://` triggers browser security blocks on ES modules, Web Workers (`pdf.worker.min.js`, `speech-worker.js`), and WebAssembly (`pdfium.wasm`, ONNX WASM), and disables microphone access. If opened via `file://`, VerbalPDF displays an inline instructions banner.

---

## Step-by-Step Usage Guide

1. **Open a PDF (or Load the Sample):**
   - Click **`📂 Open PDF`**, drag-and-drop any `.pdf` onto the workspace, or click **`✨ Sample`** to generate a 2-page fillable employment agreement in your browser.
2. **Edit Existing Sentences & Paragraphs (`✏️ Edit Text`):**
   - Click **`✏️ Edit Text`** in the top bar, then click any line on the PDF.
   - Type new words or characters, double-click a word to replace it, or clear the line completely.
   - Press **`Enter`** (or click blank page margin) to commit the change directly onto the PDF with automatic sibling/paragraph reflow. Use **`↩`** (`Ctrl+Z`) and **`↪`** (`Ctrl+Y`) anytime to undo or redo.
3. **Find & Replace Across the Document (`🔍 Replace`):**
   - Click **`🔍 Replace`** (or press `Ctrl+F`), enter the search text and replacement text (leave replacement empty to delete), optionally toggle **Match case**, and click **Replace All**.
4. **Unify All Document Fonts:**
   - In the right panel (**`Edit`** tab), click **`▸ More: Unify all document fonts`**, choose **Arial style**, **Times style**, or **Courier style**, and click **`Apply`**.
5. **Fill Forms, Mark Up & Sign (`📝 Fill & Mark`, `Forms`, `✒️ Sign`):**
   - For fillable PDFs, type or check directly inside the blue-tinted fields on the page (or in the **`Forms`** tab).
   - For flat or scanned PDFs, click **`📝 Fill & Mark`** and choose **Whiteout**, **Text Box**, **Check ✓**, **Today's Date**, or **Highlight**; drag or resize placed items using **`Select / Move`**.
   - Click **`✒️ Sign`** (or **`+ New Signature`** in the **`Edit`** tab) to create a signature, then click anywhere on the page to place it.
6. **Audit & Auto-Fix Formatting (`Format` Tab):**
   - Open the **`Format`** tab in the right drawer and click **`Check`** to inspect typography/spacing, or **`Auto-Fix`** to normalize colors, font sizes, and section gaps in one click.
7. **Use Offline Voice or Typed Commands (`🎙️ Speak` & Command Bar):**
   - **Voice:** Pick **`EN`**, **`中文`**, or **`Auto`** beside **`🎙️ Speak`**, click **`🎙️ Speak`**, speak a command clearly, and pause ~1 second (or click **`Stop`**) — local multi-threaded Whisper Base transcribes offline and automatically snaps spoken target phrases to matching words/fields in your open PDF.
   - **Typed:** Type any command in the bar (or pick a template from **`Examples ▾`**) and press **`Run`** (`Enter`).
8. **Export Your PDF (`⬇ Save PDF`):**
   - Optionally check **`Lock / flatten fields`** to bake fillable form inputs permanently into the page, then click **`⬇ Save PDF`** to download `<filename>_edited.pdf`.

---

## Voice & Verbal Command Reference

- **Edit, Insert, Delete & Highlight Text**
  - `replace "old phrase" with "new phrase"` *(or `change "old" to "new"`)*
  - `replace "draft" with "final" on page 2`
  - `insert "Effective immediately." after "Section 1"` *(or `before "..."`)*
  - `delete "unwanted text"` *(or `remove "..."`)*
  - `highlight "important clause"`
  - `unify font to Arial` *(also `Times` or `Courier`)*
- **Forms, Dates & Signatures**
  - `fill "Full Name" with "Jordan Lee"` *(or `set "Email" to "..."`)*
  - `check "Agree to Terms"` / `uncheck "Subscribe"`
  - `select "Engineering" in "Department"`
  - `sign as "Jordan Lee"` *(or `sign` to open the signature pad)*
  - `add date` *(fills an empty date form field or stamps today's date)*
- **Format Check, Conversion, Text Extraction & Page Operations**
  - `convert to word` · `convert to png` · `convert to jpg` · `open converter`
  - `merge pdf` · `split pdf` · `split every 2 pages` · `extract pages 1-3` · `delete page 2`
  - `rotate page` · `rotate left` · `rotate all pages` · `rotate page 2`
  - `extract text` · `extract all text` · `ocr chinese`
  - `check format` · `fix format`
- **Navigation, Zoom, History & Export**
  - `go to page 2` · `next page` · `previous page`
  - `zoom in` · `zoom out`
  - `undo` · `redo` · `export pdf`

- **中文语音与指令 (Chinese Voice & Text Commands)**
  - `把 "February 1" 改成 "March 15"` · `删除 "草稿"` · `高亮 "重要条款"`
  - `在 "Section 1" 后面 插入 "立即生效"` · `统一字体为 Arial` *(或 `Times` / `Courier`)*
  - `填写 "Full Name" 为 "张三"` · `勾选 "Agree to Terms"` · `签名 "张三"` · `添加日期`
  - `转为 Word` · `导出图片` · `合并 pdf` · `拆分 pdf` · `提取第 1 到 3 页` · `删除第 2 页`
  - `旋转页面` · `向左旋转` · `旋转所有页面` · `提取文字` · `提取全文`
  - `检查格式` · `修复格式` · `跳转到第 2 页` · `撤销` · `重做` · `保存 PDF`

**Keyboard Shortcuts:** `Enter` (Commit active line edit / Run command) · `Shift+Enter` (Line break in box) · `Ctrl+F` (Find & Replace) · `Ctrl+Z` (Undo) · `Ctrl+Y` (Redo) · `Esc` (Cancel inline edit / Close modals)

---

## How Difficult PDFs Are Handled & Known Limitations

| PDF Type / Scenario | Behavior & Fallback |
| --- | --- |
| **Standard, Word & Subsetted-Font PDFs** | Rewrites text via PDFium WASM using clean standalone fonts (`Liberation Sans` / `Work Sans` CID TrueType for sans-serif, PDF Standard 14 `Times` / `Courier` for serif/mono) at exact vertical point sizes, with shared-object sibling isolation, justified right-edge preservation, and multi-line paragraph word-wrap. |
| **Rotated Text, Form XObjects, or Non-Editable Glyphs** | When PDFium cannot rewrite a text object directly, **Find & Replace** and verbal `replace`/`delete` commands automatically fall back to placing a clean whiteout cover + replacement text layer at the PDF.js coordinates. |
| **Scanned / Image-Only PDFs & Photos** | Auto-detected on load (never repainted or altered automatically; JPEG EXIF camera orientation is auto-corrected upright on import). Click **`📋 Extract Text`** anytime to extract text via 100% offline English/Chinese OCR (Copy / `.txt` / `.docx`), and use **Whiteout**, **Text Box**, **Check ✓**, **Highlight**, **Rotate**, and **Sign** to annotate visually. |
| **Permissions-Restricted PDFs** | PDFs with an empty open-password and copy/edit restrictions load for editing; if standard export is blocked by encryption flags, export automatically composites your edits onto 2× high-DPI unlocked pages. Password-locked PDFs requiring a user open-password cannot be opened without the password. |
| **100% Air-Gapped / Offline Operation** | Zero runtime CDN calls: PDF.js, PDFium WASM, `pdf-lib`, fallback TTF fonts, Transformers.js, multi-threaded ONNX SIMD WASM, quantized multilingual `whisper-base`, and Tesseract.js v5 SIMD WASM + `eng`/`chi_sim` OCR models all load locally from `public/vendor/`. |

---

## Project Structure

```text
verbal-pdf/
├── server.js                    # Node.js static server (serves public/ on 127.0.0.1:4173)
├── start-paperline.ps1          # Windows launcher for server.js
├── serve.ps1                    # Zero-dependency PowerShell static server (localhost:8765+)
├── launch.bat                   # Windows one-click launcher for serve.ps1
├── package.json                 # Package metadata & npm start script
├── ORIGINAL-TEXT-DEMO.md        # Guide for direct text editing & standalone demo route
└── public/
    ├── index.html               # VerbalPDF 2-column studio shell (codex/main use original green shell)
    ├── styles.css               # Studio layout, toolbar, drawer, modals & inline editor styles
    ├── original-text-demo.html  # Standalone minimal PdfCanvasEditor demo
    ├── js/
    │   ├── app.js               # Studio UI controller, live inline commit, converter, merge/split & voice
    │   ├── pdf-engine.js        # Format-preserving PDFium edit/reflow/unify, AcroForm & fallback export
    │   ├── format-converter.js  # Offline Word (.docx)/Image <-> PDF converter, EXIF normalizer & ZIP engine
    │   ├── pdf-ops.js           # Offline PDF merge, split (.zip), page extract, page delete & page rotate
    │   ├── local-ocr.js         # Non-destructive PDF text & offline Tesseract WASM OCR text extractor
    │   ├── format-guard.js      # VMock / ATS color, font-size, delimiter & section-spacing audit/auto-fix
    │   ├── local-speech.js      # Lossless AudioWorklet PCM capture, 360ms pre-roll & 16 kHz resampler
    │   ├── pcm-capture-worklet.js # AudioWorkletProcessor streaming raw Float32 microphone blocks
    │   ├── speech-worker.js     # Offline Web Worker running multi-threaded quantized whisper-base
    │   ├── speech-matcher.js    # Live PDF-vocabulary & AcroForm fuzzy/phonetic target snapping
    │   ├── verbal-parser.js     # Bilingual (English & Chinese) natural-language command parser
    │   ├── signature-pad.js     # Drawn, typed, uploaded signature & vector checkmark PNG renderer
    │   └── sample-pdf.js        # In-browser 2-page fillable Sample PDF generator
    └── vendor/
        ├── pdf-lib.min.js       # Self-hosted pdf-lib 1.17.1
        ├── local-ocr/           # Self-hosted Tesseract.js v5, SIMD LSTM WASM & eng/chi_sim OCR models
        ├── local-speech/        # Self-hosted Transformers.js, threaded ONNX WASM & quantized whisper-base
        └── original-edit/       # Self-hosted PdfCanvas, PDF.js worker, PDFium WASM, TTF fonts & licenses
```

---

## Third-Party Libraries & Licenses

Runtime vendor bundles and license notices are included under `public/vendor/`:

- **pdfcanvas** (`core.bundle.js`, `editor.bundle.js`) — MIT License ([`PDFCanvas-LICENSE.txt`](public/vendor/original-edit/licenses/PDFCanvas-LICENSE.txt))
- **PDFium / `@embedpdf/pdfium`** (`pdfium.wasm`) — Apache-2.0 / BSD-style License ([`PDFium-LICENSE.txt`](public/vendor/original-edit/licenses/PDFium-LICENSE.txt), [`PDFium-WASM-APACHE-2.0.txt`](public/vendor/original-edit/licenses/PDFium-WASM-APACHE-2.0.txt))
- **PDF.js** (`pdf.worker.min.js`) — Apache-2.0 License ([`PDFjs-LICENSE.txt`](public/vendor/original-edit/licenses/PDFjs-LICENSE.txt))
- **pdf-lib** (`pdf-lib.min.js`) — MIT License ([`pdf-lib-LICENSE.md`](public/vendor/original-edit/licenses/pdf-lib-LICENSE.md))
- **Transformers.js (`@xenova/transformers`)** — Apache-2.0 License; **ONNX Runtime Web** & **OpenAI Whisper (`whisper-base`)** — MIT License
- **Tesseract.js & `tesseract.js-core` (`tessdata` `eng` / `chi_sim`)** — Apache-2.0 License (`vendor/local-ocr/`)
- **Fallback Fonts** (`Liberation Sans`, `Work Sans`) — See [`LICENSE-Liberation.txt`](public/vendor/original-edit/fonts/LICENSE-Liberation.txt) and [`LICENSE-WorkSans.txt`](public/vendor/original-edit/fonts/LICENSE-WorkSans.txt)

---

## Disclaimer & Contribution Policy

- **No Warranty ("AS IS"):** This software is provided "as is", without warranty of any kind, express or implied. The authors and contributors are not liable for any data loss, formatting changes, or damages arising from its use. Always keep a backup of your original PDF files and inspect exported PDFs before submitting official, legal, academic, or financial documents.
- **Visual Signatures Only:** Signatures drawn, typed, or uploaded with this tool are embedded as visual images in the PDF and are **not** cryptographic PKI/digital certificates. Confirm with your recipient if a legally certified digital signature is required.
- **Repository Access & Contributions:** This repository is publicly visible for viewing, cloning, and forking. Direct pushes and branch modifications are restricted to authorized repository contributors/maintainers; external contributions must be submitted via Pull Request and are subject to branch protection and maintainer review.
