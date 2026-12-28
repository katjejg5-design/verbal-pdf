# Original Text Editing & Standalone Demo

This repository provides two local browser interfaces built on the self-hosted **PDF.js** + **PDFium WebAssembly** (`pdfium.wasm`) + **pdfcanvas** runtime under `public/vendor/original-edit/`, with **zero runtime CDN requests** and **zero server-side PDF uploads**.

---

## 1. Main Application (`/`)

### On the `Antigravity` Branch (VerbalPDF 2-Column Studio)
Start the local server using either:
- **Windows PowerShell (no Node.js needed):** Double-click `launch.bat` (or run `powershell -ExecutionPolicy Bypass -File .\serve.ps1 -OpenBrowser`) → opens `http://localhost:8765/`
- **Node.js 18+:** Run `node server.js` (or `start-paperline.ps1` on Windows) → opens `http://127.0.0.1:4173/`

**Direct editing flow:**
1. Open a PDF (or click **✨ Sample** to load the built-in 2-page fillable agreement).
2. Keep **`✏️ Edit Text`** selected, click any existing PDF text line (or press and drag across characters to select a substring), and edit it directly in place.
3. Alternatively, use **`🔍 Replace`**, type a natural-language command, or click **`🎙️ Speak`** (offline local Whisper WASM speech-to-text) to rewrite text across pages.
4. Click **`⬇ Save PDF`** to export your modified PDF.

### On the `main` & `codex` Branches (Original Green Paperline Layout)
Start with `node server.js` or `start-paperline.ps1`, open `http://127.0.0.1:4173/`, choose **Select & edit**, click a text line to edit it in place, and click **Save edited PDF**.

---

## 2. Standalone Minimal Demo (`/original-text-demo.html`)

A lightweight standalone page mounting the full `PdfCanvasEditor` shell directly is available at:
- `http://localhost:8765/original-text-demo.html` *(when running `serve.ps1` / `launch.bat`)*
- `http://127.0.0.1:4173/original-text-demo.html` *(when running `node server.js` / `start-paperline.ps1`)*

**Demo steps:** Click **打开 PDF** → click **编辑原文** → click existing text on the page to modify it → click **导出 PDF**.

> **Local HTTP server required:** Do not open `index.html` or `original-text-demo.html` directly via `file://`. Browser security rules block ES modules, Web Workers (`pdf.worker.min.js`), and `pdfium.wasm` over `file://` URLs.

---

## 3. PDF Structure Limits & Branch Fallbacks

- **How direct PDFium rewriting works:** Supported PDF text objects are updated directly inside PDFium WASM. When an edit introduces characters missing from the original embedded subset font, the run is rewritten with bundled `Liberation Sans` or `Work Sans` fallback TTF fonts so typefaces stay consistent within the line. Deleting a full line compacts following aligned lines (and nearby vector bullets) upward within the same paragraph block.
- **Structural limits of direct rewriting:** Scanned/image-only pages have no PDF text objects, and certain rotated text runs, Form XObjects, or specialized embedded encodings cannot be modified directly by PDFium.
  - In `/original-text-demo.html` (and on `main` / `codex`), bulk replacement reports any matches that PDFium could not update directly.
  - In the `Antigravity` VerbalPDF studio (`/`), bulk replacements and verbal `replace`/`delete` commands **automatically fall back** to placing a clean whiteout cover + replacement text layer when PDFium cannot rewrite a match, preserve interactive AcroForm fields, provide **Whiteout / Text Box / Check / Sign** tools for scanned pages, and offer a 2× rasterized unlocked export fallback for permissions-restricted PDFs.
