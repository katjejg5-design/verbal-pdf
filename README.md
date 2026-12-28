# Paperline PDF Editor

**Paperline PDF Editor** is a local, privacy-first browser PDF editor for direct in-place text editing, text placement, form filling, and signatures.

> **100% Client-Side Processing:** PDF files stay on your device and are never uploaded to any server. The local server only serves static files, while all PDF rendering, PDFium WebAssembly text rewriting, form filling, signature placement, and exporting run directly inside your browser.

---

## How the Core Editor Works

Paperline bundles **PDF.js**, the **PDFium WebAssembly** engine (`pdfium.wasm`), **pdfcanvas**, and local **Liberation Sans / Work Sans** fallback fonts under `public/vendor/original-edit/`:

- Edit supported existing PDF text objects directly in place, or press and drag within a text line to select specific characters before editing.
- When an edit introduces a character that was not in the original text run, Paperline rewrites the full run with one font so the new character does not appear in a different typeface from the rest of its line.
- Deleting a full line moves following lines and nearby vector bullets in the same aligned text block up to close the gap, while stopping at larger paragraph or section breaks.
- Find and replace supported text objects directly throughout a document.
- Optionally **Unify document font** to apply Arial, Times, or Courier style to every supported text run while preserving size, bold/italic style, and color. Font width changes can affect spacing, and scanned pages or text in unsupported PDF structures cannot be normalized; Undo restores the prior document.

See [ORIGINAL-TEXT-DEMO.md](ORIGINAL-TEXT-DEMO.md) for the direct editing flow and standalone demo route (`/original-text-demo.html`).

---

## Branches: `codex` vs `Antigravity`

This repository maintains two complementary interfaces built on the same local `public/vendor/original-edit/` PDFium core:

### `codex` Branch — Original Green Paperline Editor (100% Offline)
- Uses the original green Paperline layout (`public/index.html`, `public/styles.css`, `public/app.js`).
- Focused on direct PDFium text editing, find-and-replace, font unification, movable text placement, and drawn/typed signatures.
- **Zero runtime CDN dependencies:** all runtime scripts, WASM binaries, and fonts are served locally from `public/vendor/original-edit/`.
- Launched via Node.js 18+ (`node server.js` or `start-paperline.ps1` on `http://127.0.0.1:4173`).

### `Antigravity` Branch *(Current Branch)* — VerbalPDF Studio, Offline Voice & Forms
Branched off `codex` while keeping `server.js`, `package.json`, `start-paperline.ps1`, `public/original-text-demo.html`, and `public/vendor/original-edit/` intact, and expanding the main app (`public/index.html`, `public/styles.css`, `public/js/*`) with:
- **100% Local Offline Voice & Verbal Command Bar (`🎙️ Speak`):** Bundled quantized `whisper-tiny.en` + ONNX Runtime WebAssembly (`public/vendor/local-speech/`) running inside a Web Worker with automatic silence detection—transcribes spoken commands completely offline with zero cloud speech dependency.
- **Streamlined 2-Column Studio UI:** Spacious PDF stage with 4 top tools (`Edit Text`, `Fill & Mark`, `Sign`, `Replace`), contextual sub-tools, `Examples ▾` popover, and a collapsible right panel (`Edit`, `Forms`, `Format`).
- **Interactive AcroForm Filling & Flattening:** Auto-detects PDF form fields (text inputs, checkboxes, radio groups, dropdowns) on the page and in the **Forms** tab, preserves AcroForm data across text edits and export, and offers an optional **Lock / flatten fields** toggle.
- **Signature Pad + Image Upload:** Draw, type in 3 styles, or upload PNG/JPG signatures with automatic white-background removal.
- **VMock / Resume Format Check & Auto-Fix:** Audits pure `#000000` ink, uniform body/heading font sizes, section heading spacing, bullet endings, and margins/fill, with one-click **Auto-Fix** (`check format` / `fix format`).
- **Fallback Tiers for Difficult PDFs:** Automatic whiteout + text overlays when PDFium cannot rewrite rotated/XObject text, **Whiteout / Check / Highlight** tools for scanned PDFs, and 2× rasterized unlocked export for permissions-restricted PDFs.
- **No-Node.js Windows Launcher:** Includes `serve.ps1` (with running-instance reuse & automatic free-port fallback) and `launch.bat`.

---

## Run Locally

### Option 1: Node.js (macOS / Linux / Windows)
Requirements: **Node.js 18 or newer**. No `npm install` step is needed.

```bash
node server.js
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). On Windows, you can also start this server with `start-paperline.ps1`.

### Option 2: Windows PowerShell (No Node.js required)
Double-click `launch.bat`, or run:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1 -OpenBrowser
```

This starts a local static server and opens [http://localhost:8765](http://localhost:8765).

> **Why a local HTTP server is required:** Opening `public/index.html` directly over `file://` triggers browser CORS restrictions on ES modules, Web Workers (`pdf.worker.min.js`), and `pdfium.wasm`. Running on `localhost` / `127.0.0.1` also enables microphone permissions for voice commands.

---

## How Difficult PDFs Are Handled & Known Limitations

| PDF Type / Scenario | Behavior & Fallback |
| --- | --- |
| **Standard & Subsetted-Font PDFs** | Rewrites original PDF text objects directly via PDFium WASM, substituting bundled `Liberation Sans` / `Work Sans` TTF fonts when new characters are missing from the embedded font. |
| **Rotated Text, Form XObjects, or Unsupported Glyphs** | When `PdfiumTextEngine` cannot modify a text object directly, bulk **Find & Replace** and verbal `replace`/`delete` commands automatically fall back to placing a whiteout rectangle + replacement text layer at the PDF.js text coordinates. |
| **Scanned / Image-Only PDFs** | Detected automatically on load (no OCR is performed). Use **Whiteout**, **Add Text**, **Check**, **Highlight**, and **Sign** to edit visually anywhere on the page. |
| **Permissions-Restricted PDFs** | PDFs with an empty open-password and editing/copying restrictions load for editing; if standard export is blocked by encryption flags, export falls back to 2× page rasterization with placed edits composited onto an unlocked PDF. PDFs requiring a user open-password cannot be opened without the password. |
| **Offline Usage Note** | Both `codex` and `Antigravity` run **100% offline with zero runtime CDN requests** — PDF.js, PDFium WASM, `pdf-lib`, fallback TTF fonts, and the quantized `whisper-tiny.en` ONNX/WASM speech engine are all self-hosted under `public/vendor/`. |
| **Offline Voice Recognition** | **🎙️ Speak** captures microphone audio locally (`getUserMedia` + `OfflineAudioContext` 16 kHz resampling) and transcribes English commands offline in-browser via Whisper WASM (`whisper-tiny.en`) with automatic silence stop (~1.15s). |

---

## Verbal & Voice Commands (`Antigravity` Branch)

Click **Speak Command** or type into the command bar and press **Apply** (`Enter`):

- **Edit Words & Sentences**
  - `replace "old phrase" with "new phrase"` (or `change ... to ...`)
  - `replace "draft" with "final" on page 2`
  - `delete "unwanted sentence"` (or `remove "..."`)
  - `insert "Effective immediately." after "Section 1"` (or `before "..."`)
  - `unify font to Arial` (also `Times` or `Courier`)
- **Fill Forms & Sign**
  - `fill "Full Name" with "Jordan Lee"` (or `set "Email" to "..."`)
  - `check "Agree to Terms"` / `uncheck "Subscribe"`
  - `select "Engineering" in "Department"`
  - `sign as "Jordan Lee"` (generates and places a signature)
  - `add date` (fills an empty date field or stamps today's date)
- **Navigation & Controls**
  - `go to page 2` · `next page` · `previous page`
  - `zoom in` · `zoom out`
  - `undo` · `redo` · `export pdf`

**Keyboard Shortcuts:** `Ctrl+F` (Find & Replace) · `Ctrl+Z` (Undo) · `Ctrl+Y` (Redo) · `Esc` (Close modals)

---

## Project Structure

```text
verbal-pdf/
├── server.js                    # Node.js static server (serves public/ on 127.0.0.1:4173)
├── start-paperline.ps1          # Windows launcher for server.js
├── serve.ps1                    # Zero-dependency PowerShell static server (localhost:8765)
├── launch.bat                   # Windows one-click launcher for serve.ps1
├── package.json                 # Package metadata & npm start script
├── ORIGINAL-TEXT-DEMO.md        # Notes on standalone original-text editing demo
└── public/
    ├── index.html               # VerbalPDF 2-column studio shell (codex uses original green shell)
    ├── styles.css               # Studio layout & component styles
    ├── original-text-demo.html  # Standalone minimal original-text editing demo
    ├── js/
    │   ├── app.js               # UI controller, PdfCanvas integration, live form & voice wiring
    │   ├── pdf-engine.js        # PDFium bulk edit/unify, PDF.js fallback, AcroForm & encrypted export
    │   ├── format-guard.js      # VMock / resume color, font-size, and section-spacing audit & auto-fix
    │   ├── local-speech.js      # Local microphone recorder, VAD silence detector & 16 kHz resampler
    │   ├── speech-worker.js     # Offline Web Worker running quantized whisper-tiny.en WASM
    │   ├── verbal-parser.js     # Natural-language & spoken transcript command parser
    │   ├── signature-pad.js     # Drawn, typed, uploaded signature & vector checkmark PNG generator
    │   └── sample-pdf.js        # In-browser fillable 2-page Sample PDF generator
    └── vendor/
        ├── pdf-lib.min.js       # Self-hosted pdf-lib 1.17.1
        ├── local-speech/        # Self-hosted Transformers.js, ONNX WASM & quantized whisper-tiny.en
        └── original-edit/       # Self-hosted PdfCanvas, PDF.js worker, PDFium WASM, fonts & licenses
```

---

## Third-Party Libraries & Licenses

Runtime vendor bundles and license notices are included under `public/vendor/`:

- **pdfcanvas** (`core.bundle.js`, `editor.bundle.js`) — MIT License ([`PDFCanvas-LICENSE.txt`](public/vendor/original-edit/licenses/PDFCanvas-LICENSE.txt))
- **PDFium / `@embedpdf/pdfium`** (`pdfium.wasm`) — Apache-2.0 / BSD-style License ([`PDFium-LICENSE.txt`](public/vendor/original-edit/licenses/PDFium-LICENSE.txt), [`PDFium-WASM-APACHE-2.0.txt`](public/vendor/original-edit/licenses/PDFium-WASM-APACHE-2.0.txt))
- **PDF.js** (`pdf.worker.min.js`) — Apache-2.0 License ([`PDFjs-LICENSE.txt`](public/vendor/original-edit/licenses/PDFjs-LICENSE.txt))
- **pdf-lib** (`pdf-lib.min.js`) — MIT License ([`pdf-lib-LICENSE.md`](public/vendor/original-edit/licenses/pdf-lib-LICENSE.md))
- **Transformers.js (`@xenova/transformers`)** — Apache-2.0 License; **ONNX Runtime Web** & **OpenAI Whisper (`whisper-tiny.en`)** — MIT License
- **Fallback Fonts** (`Liberation Sans`, `Work Sans`) — See [`LICENSE-Liberation.txt`](public/vendor/original-edit/fonts/LICENSE-Liberation.txt) and [`LICENSE-WorkSans.txt`](public/vendor/original-edit/fonts/LICENSE-WorkSans.txt)
---

## Disclaimer & Contribution Policy

- **No Warranty ("AS IS"):** This software is provided "as is", without warranty of any kind, express or implied. The authors and contributors are not liable for any data loss, formatting changes, or damages arising from its use. Always keep a backup of your original PDF files and inspect exported PDFs before submitting official, legal, academic, or financial documents.
- **Visual Signatures Only:** Signatures drawn, typed, or uploaded with this tool are embedded as visual images in the PDF and are **not** cryptographic PKI/digital certificates. Confirm with your recipient if a legally certified digital signature is required.
- **Repository Access & Contributions:** This repository is publicly visible for viewing, cloning, and forking. Direct pushes and branch modifications are restricted to authorized repository contributors/maintainers; external contributions must be submitted via Pull Request and are subject to branch protection and maintainer review.
