# Security Policy

## Overview & 100% Offline Privacy Architecture

**VerbalPDF** is engineered from the ground up as a **100% local, client-side, air-gapped-capable PDF studio**:

- **Zero Cloud Uploads or Telemetry:** Your PDFs, Word documents, images, signatures, and microphone audio never leave your computer. All processing (PDF.js rendering, PDFium WASM text editing, `pdf-lib` export, Whisper Base ONNX WASM speech recognition, and Tesseract WASM OCR text extraction) executes strictly inside your local browser sandbox.
- **Zero External CDN Dependencies:** Every runtime script, Web Worker, WebAssembly binary, font, speech model, and OCR language pack is self-hosted under `public/vendor/`.
- **Hardened Local Static Servers (`serve.ps1` & `server.js`):**
  - Bind strictly to loopback (`127.0.0.1` / `localhost`) — never exposed to `0.0.0.0` or LAN interfaces by default.
  - Enforce canonical root-prefix checks to block directory/path traversal outside `public/`.
  - Send strict isolation headers (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: same-origin`, `X-Content-Type-Options: nosniff`).
- **Protected Repository & Immutable Releases:**
  - Permanent branches (`Antigravity`, `main`, `codex`) are protected by GitHub Rulesets requiring Pull Requests and blocking force-pushes and unauthorized deletions.
  - Official GitHub Releases enforce **Release Immutability** so published tags and source archives cannot be tampered with retroactively.

---

## Supported Versions

Security updates are applied to the latest release on the default **`Antigravity`** branch:

| Version / Branch | Supported | Notes |
| --- | --- | --- |
| **`v1.1.x` (`Antigravity`)** | ✅ Yes | Active flagship VerbalPDF Studio release |
| **`v1.0.x`** | ⚠️ Critical fixes via upgrade to `v1.1.x` | Upgrade to latest immutable release recommended |
| **`main` / `codex`** | ⚠️ Reference / Legacy shell | Preserved lightweight Paperline baseline |

---

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub Issues.

Instead, report suspected vulnerabilities privately using GitHub's built-in **Private Vulnerability Reporting**:

1. Go to [**Report a vulnerability**](https://github.com/katjejg5-design/verbal-pdf/security/advisories/new) under the **Security and quality → Advisories** tab.
2. Include:
   - A clear description of the issue and potential impact (e.g., XSS via crafted PDF metadata/text, local server path traversal, prototype pollution, or WASM memory safety issue).
   - Minimal steps or a non-sensitive sample file to reproduce the behavior.
   - Affected branch / release tag (e.g., `v1.1.0` on `Antigravity`) and browser/OS version.

### Response Timeline
- **Initial Acknowledgment:** Within **48 hours** of submission.
- **Triage & Remediation Plan:** Within **7 days**, followed by a coordinated fix and a new immutable release if confirmed.

---

## User Security Best Practices

- **Keep Backups of Sensitive Documents:** Always retain a backup of original legal, academic, or financial PDFs and verify exported files before distribution.
- **Visual Signatures Notice:** Drawn, typed, or uploaded signatures in VerbalPDF are visual image overlays, not cryptographic X.509/PKI digital certificates.
- **Keep Local Server Loopback-Only:** Do not expose `serve.ps1` or `server.js` to untrusted public networks without TLS and authentication.
