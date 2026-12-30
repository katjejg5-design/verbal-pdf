# Contributing to VerbalPDF

Thank you for your interest in contributing to **VerbalPDF**! VerbalPDF is a 100% local, offline, privacy-first browser PDF studio.

---

## Core Architectural Principles

Before submitting changes, please keep these non-negotiable project guarantees in mind:

1. **100% Offline & Air-Gapped Runtime:**
   - Never add external runtime CDN `<script>`, `<link>`, font, model, or `fetch()` calls (e.g., `unpkg.com`, `jsdelivr.net`, `cdnjs`, `huggingface.co`, `fonts.googleapis.com`).
   - All WebAssembly binaries, Web Workers, fonts, speech models, and OCR models must live locally under `public/vendor/` (with each individual file `< 100 MB` for standard Git compatibility).
   - Our CI workflow (`.github/workflows/quality.yml`) automatically audits all HTML, CSS, and JS files to enforce zero external CDN references.
2. **Format-Preserving PDF Editing:**
   - In-place PDFium text edits (`public/js/pdf-engine.js`) must preserve true vertical point sizes (`|mat.d|`), justified margins, sibling/superscript offsets, multi-line paragraph word-wrap, and `/AcroForm` interactive fields.
3. **Zero-Install Local Servers:**
   - Both `serve.ps1` (Windows PowerShell 5.1 zero-dependency server) and `server.js` (Node.js 18+ static server) must remain functional, bind to loopback (`127.0.0.1` / `localhost`), block path traversal outside `public/`, and send `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` headers so multi-threaded WASM works.

---

## Repository Branches

- **`Antigravity` *(Default / Active Development)*:** Full VerbalPDF 2-column studio (format-preserving PDFium reflow, Word/Image ↔ PDF format converter, Merge/Split/Rotate, offline OCR text extraction, AcroForms, VMock format guard, and bilingual Whisper Base voice commands).
- **`main` & `codex`:** Preserved lightweight baselines / snapshots. Target **`Antigravity`** for new feature and bug-fix Pull Requests unless specifically patching a legacy branch.

---

## Local Development Setup

### Option A: Windows (No Node.js or Python Needed)
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\serve.ps1 -OpenBrowser
```
Opens `http://localhost:8765/`.

### Option B: macOS / Linux / Windows with Node.js 18+
```bash
node server.js
```
Opens `http://127.0.0.1:4173/`.

---

## Pull Request Workflow

Direct pushes to `Antigravity`, `main`, and `codex` are blocked by repository protection rules.

1. Fork the repository (or create a short-lived topic branch `pr/<topic>` if you are a maintainer).
2. Make focused changes and test locally in a Chromium/Firefox/Edge browser over `localhost`.
3. Verify syntax and offline compliance before pushing:
   ```bash
   node --check server.js
   ```
4. Open a Pull Request targeting **`Antigravity`**, fill out the Pull Request template, and ensure **Quality & Offline Security Audit** and **CodeQL** checks pass green.
5. Delete temporary topic branches once the Pull Request is merged.

---

## Security Vulnerabilities

Please **do not** open public Issues for security vulnerabilities. Report them privately via [**Private Vulnerability Reporting**](https://github.com/katjejg5-design/verbal-pdf/security/advisories/new) as described in [SECURITY.md](SECURITY.md).
