# VerbalPDF (Paperline PDF Editor)

**VerbalPDF / Paperline PDF Editor** is a local, 100% offline, privacy-first browser PDF editor for direct in-place text editing, text placement, form filling, and signatures.

> **100% Client-Side Processing:** PDF files stay on your device and are never uploaded to any server. The local server only serves static files, while all PDF rendering, PDFium WebAssembly text rewriting, placement, and exporting run directly inside your browser.

---

## How the Core Editor Works

Paperline bundles **PDF.js**, the **PDFium WebAssembly** engine (`pdfium.wasm`), **pdfcanvas**, and local **Liberation Sans / Work Sans** fallback fonts under `public/vendor/original-edit/`:

- Edit supported existing PDF text objects directly in place, or press and drag within a text line to select specific characters before editing.
- When an edit introduces a character that was not in the original text run, Paperline rewrites the full run with one font so the new character does not appear in a different typeface from the rest of its line.
- Deleting a full line moves following lines and nearby vector bullets in the same aligned text block up to close the gap, while stopping at larger paragraph or section breaks.
- Find and replace supported text objects directly throughout a document.
- Optionally **Unify document font** to apply Arial, Times, or Courier style to every supported text run while preserving size, bold/italic style, and color; Undo restores the prior document.

See [ORIGINAL-TEXT-DEMO.md](ORIGINAL-TEXT-DEMO.md) for the direct editing flow and standalone demo route (`/original-text-demo.html`).

---

## Branches: `main` / `codex` vs `Antigravity`

This repository maintains two complementary 100% offline interfaces built on the same local `public/vendor/original-edit/` PDFium core:

### `main` & `codex` Branches *(Current Branch: `codex`)* — Original Paperline Editor (100% Offline)
- Uses the original green Paperline layout (`public/index.html`, `public/styles.css`, `public/app.js`).
- Focused on direct PDFium text editing, find-and-replace, font unification, movable text placement, and drawn/typed signatures.
- **Zero runtime CDN dependencies:** all runtime scripts, WASM binaries, and fonts are served locally from `public/vendor/original-edit/`.
- Launched via Node.js 18+ (`node server.js` or `start-paperline.ps1` on `http://127.0.0.1:4173`).

### `Antigravity` Branch — VerbalPDF Studio, Format-Preserving Reflow, Offline Voice & Forms
Branched off `codex` on the same PDFium core, expanding the main app into the 2-column **VerbalPDF** studio (`switch to the Antigravity branch for full usage docs`):
- **Format-Preserving Line & Paragraph Engine:** Commits inline text edits directly onto the PDF canvas while preserving exact vertical point sizes, multi-line paragraph word-wrap, justified margins, inline superscripts/siblings (`[1]`, `8th`, `R²`, `°C`), and vector underlines, plus layout-preserving **Unify all document fonts**.
- **100% Offline Voice & Verbal Command Bar (`🎙️ Speak`):** Self-hosted quantized `whisper-tiny.en` + ONNX Runtime WASM running locally inside a Web Worker (zero cloud speech API or internet connection required).
- **Interactive AcroForm Filling & Flattening:** Auto-detects fillable PDF form fields on the page and in the **Forms** drawer, preserves `/AcroForm` fields across text edits and export, and offers an optional **Lock / flatten fields** toggle.
- **Signatures & Difficult-PDF Fallbacks:** Draw, type (3 styles), or upload PNG/JPG signatures (with white-background removal), **VMock / ATS Format Check & Auto-Fix**, automatic whiteout + text fallback for rotated/XObject text, **Whiteout / Text Box / Check / Highlight** tools for scanned PDFs, and 2× unlocked export for permissions-restricted PDFs.
- **Zero-Dependency Windows PowerShell Launcher:** Includes `serve.ps1` (with running-instance reuse and automatic free-port fallback) and `launch.bat` (`http://localhost:8765`).

---

## Run Locally (`codex` Branch)

Requirements: **Node.js 18 or newer**. No `npm install` step is needed.

```powershell
node server.js
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). You can also start the app with `start-paperline.ps1` on Windows. *(On the `Antigravity` branch, you can also run without Node.js via `launch.bat` / `serve.ps1`.)*

> **Why a local HTTP server is required:** Opening `public/index.html` directly over `file://` triggers browser CORS restrictions on ES modules, Web Workers (`pdf.worker.min.js`), and `pdfium.wasm`.

---

## Features & Limitations (`codex` Branch)

- Edit supported existing PDF text objects in place and drag within a text line to select characters.
- Find and replace supported text objects throughout a document.
- Unify all editable document text to Arial, Times, or Courier style (with Undo).
- Add movable text boxes, drawn signatures, and typed signatures.
- **Limitations:** Direct text-object editing does not apply to scanned/image-only pages (no OCR), and some rotated text, Form XObjects, or special embedded fonts may not support a replacement glyph. Bulk replacement reports any matches PDFium could not update. *(Switch to the `Antigravity` branch for format-preserving paragraph reflow, offline Whisper voice commands, interactive AcroForm filling, VMock format auditing, and whiteout/unlocked export fallbacks.)*

---

## Project Structure (`codex` Branch)

```text
verbal-pdf/
├── server.js                    # Node.js static server (serves public/ on 127.0.0.1:4173)
├── start-paperline.ps1          # Windows launcher for server.js
├── package.json                 # Package metadata & npm start script
├── ORIGINAL-TEXT-DEMO.md        # Notes on standalone original-text editing demo
└── public/
    ├── index.html               # Original green Paperline application shell
    ├── styles.css               # Original Paperline styles
    ├── app.js                   # Direct text editing, font unification, text & signature tools
    ├── original-text-demo.html  # Standalone minimal original-text editing demo
    └── vendor/original-edit/    # Self-hosted PdfCanvas, PDF.js worker, PDFium WASM, fonts & licenses
```

---

## Third-Party Libraries & Licenses

Runtime vendor bundles and license notices are included under `public/vendor/original-edit/`:

- **pdfcanvas** (`core.bundle.js`, `editor.bundle.js`) — MIT License ([`PDFCanvas-LICENSE.txt`](public/vendor/original-edit/licenses/PDFCanvas-LICENSE.txt))
- **PDFium / `@embedpdf/pdfium`** (`pdfium.wasm`) — Apache-2.0 / BSD-style License ([`PDFium-LICENSE.txt`](public/vendor/original-edit/licenses/PDFium-LICENSE.txt), [`PDFium-WASM-APACHE-2.0.txt`](public/vendor/original-edit/licenses/PDFium-WASM-APACHE-2.0.txt))
- **PDF.js** (`pdf.worker.min.js`) — Apache-2.0 License ([`PDFjs-LICENSE.txt`](public/vendor/original-edit/licenses/PDFjs-LICENSE.txt))
- **pdf-lib** — MIT License ([`pdf-lib-LICENSE.md`](public/vendor/original-edit/licenses/pdf-lib-LICENSE.md))
- **Fallback Fonts** (`Liberation Sans`, `Work Sans`) — See [`LICENSE-Liberation.txt`](public/vendor/original-edit/fonts/LICENSE-Liberation.txt) and [`LICENSE-WorkSans.txt`](public/vendor/original-edit/fonts/LICENSE-WorkSans.txt)

---

## Disclaimer & Contribution Policy

- **No Warranty ("AS IS"):** This software is provided "as is", without warranty of any kind, express or implied. The authors and contributors are not liable for any data loss, formatting changes, or damages arising from its use. Always keep a backup of your original PDF files and inspect exported PDFs before submitting official, legal, academic, or financial documents.
- **Visual Signatures Only:** Signatures drawn, typed, or uploaded with this tool are embedded as visual images in the PDF and are **not** cryptographic PKI/digital certificates. Confirm with your recipient if a legally certified digital signature is required.
- **Repository Access & Contributions:** This repository is publicly visible for viewing, cloning, and forking. Direct pushes and branch modifications are restricted to authorized repository contributors/maintainers; external contributions must be submitted via Pull Request and are subject to branch protection and maintainer review.