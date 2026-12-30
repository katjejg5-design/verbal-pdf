import { PdfCanvas } from "../vendor/original-edit/core.bundle.js";
import { VENDOR_PATHS, exportHybridPdf } from "./pdf-engine.js";
import { createZipArchive } from "./format-converter.js";

/**
 * 100% Local, Offline Text Extraction Engine (PDF Vector Text + Tesseract.js v5 SIMD WASM OCR)
 *
 * Extracts clean, readable text from native PDFs, scanned PDFs, and uploaded images
 * WITHOUT altering or repainting the PDF/image visually:
 * - Native PDF pages: extracts exact vector text (including VerbalPDF edits, filled forms,
 *   and placed text boxes) sorted in natural top-to-bottom, left-to-right reading order.
 * - Image / scanned pages (or Force OCR mode): renders the page at high DPI (~2.4x) and
 *   runs offline LSTM OCR in English, Chinese, or Bilingual (中文 + English).
 */

const OCR_VENDOR = {
  scriptUrl: "./vendor/local-ocr/tesseract.min.js",
  workerPath: "./vendor/local-ocr/worker.min.js",
  corePath: "./vendor/local-ocr",
  langPath: "./vendor/local-ocr/lang-data",
};

function cleanExtractedLine(str) {
  return String(str || "")
    .replace(/\r?\n/g, " ")
    .replace(/\s{2,}/g, " ")
    // Collapse spurious spaces inserted by Tesseract between adjacent CJK characters/punctuation
    .replace(
      /([\u3000-\u9fff\uf900-\ufaff\uff00-\uffef])\s+(?=[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef])/gu,
      "$1"
    )
    .trim();
}

let tesseractScriptPromise = null;
function ensureTesseractScript() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractScriptPromise) return tesseractScriptPromise;

  tesseractScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = OCR_VENDOR.scriptUrl;
    script.async = true;
    script.onload = () => {
      if (window.Tesseract) resolve(window.Tesseract);
      else reject(new Error("Local Tesseract runtime loaded without window.Tesseract."));
    };
    script.onerror = () => {
      tesseractScriptPromise = null;
      reject(new Error("Could not load local offline OCR engine (vendor/local-ocr/tesseract.min.js)."));
    };
    document.head.appendChild(script);
  });

  return tesseractScriptPromise;
}

let cachedWorker = null;
let cachedWorkerLang = null;
let activeProgressHook = null;

async function getOrCreateOcrWorker(lang = "eng", onProgress = null) {
  const Tesseract = await ensureTesseractScript();
  const normalizedLang = lang || "eng";
  activeProgressHook = onProgress;

  if (cachedWorker && cachedWorkerLang === normalizedLang) {
    return cachedWorker;
  }

  if (cachedWorker) {
    try {
      await cachedWorker.terminate();
    } catch {}
    cachedWorker = null;
    cachedWorkerLang = null;
  }

  const langName =
    normalizedLang === "eng"
      ? "English"
      : normalizedLang === "chi_sim"
      ? "Chinese"
      : "English + Chinese";

  onProgress?.({
    stage: "loading",
    progress: 0.05,
    message: `Loading offline OCR model (${langName})...`,
  });

  const workerUrl = new URL(OCR_VENDOR.workerPath, window.location.href).href;
  const coreUrl = new URL(OCR_VENDOR.corePath, window.location.href).href;
  const langUrl = new URL(OCR_VENDOR.langPath, window.location.href).href;

  const worker = await Tesseract.createWorker(normalizedLang, 1, {
    workerPath: workerUrl,
    corePath: coreUrl,
    langPath: langUrl,
    gzip: true,
    workerBlobURL: false,
    cacheMethod: "none",
    logger: (m) => {
      if (!activeProgressHook || !m) return;
      if (m.status === "recognizing text") {
        activeProgressHook({
          stage: "recognizing",
          progress: typeof m.progress === "number" ? m.progress : 0,
          message: `Recognizing text (${Math.round((m.progress || 0) * 100)}%)...`,
        });
      } else if (m.status && /loading|initializing/i.test(m.status)) {
        activeProgressHook({
          stage: "loading",
          progress: typeof m.progress === "number" ? m.progress * 0.3 : 0.1,
          message: `Initializing offline OCR (${m.status})...`,
        });
      }
    },
  });

  cachedWorker = worker;
  cachedWorkerLang = normalizedLang;
  return worker;
}

/**
 * Reconstructs natural lines & paragraphs from PDF.js `getTextContent()` items.
 */
function formatNativePdfTextItems(items, pageHeightPt) {
  const valid = [];
  for (const it of items || []) {
    const str = String(it?.str ?? "");
    if (!str.trim() && !it?.hasEOL) continue;
    const tr = it.transform || [1, 0, 0, 1, 0, 0];
    const fontSize = Math.max(6, Math.hypot(tr[2] || 0, tr[3] || 10));
    const x = Number(tr[4] || 0);
    const yTop = Number(pageHeightPt || 800) - Number(tr[5] || 0);
    valid.push({
      str,
      x,
      yTop,
      w: Math.max(0, Number(it.width || 0)),
      fontSize,
      hasEOL: Boolean(it.hasEOL),
    });
  }

  if (!valid.length) return "";

  valid.sort((a, b) => {
    const yTol = Math.max(3, Math.min(a.fontSize, b.fontSize) * 0.45);
    if (Math.abs(a.yTop - b.yTop) <= yTol) return a.x - b.x;
    return a.yTop - b.yTop;
  });

  const lines = [];
  let curLine = null;

  for (const tok of valid) {
    const yTol = curLine ? Math.max(3.2, Math.min(curLine.fontSize, tok.fontSize) * 0.48) : 0;
    if (!curLine || Math.abs(tok.yTop - curLine.yTop) > yTol) {
      if (curLine) lines.push(curLine);
      curLine = {
        yTop: tok.yTop,
        fontSize: tok.fontSize,
        endX: tok.x + tok.w,
        parts: [tok.str],
      };
    } else {
      const gap = tok.x - curLine.endX;
      const prevStr = curLine.parts[curLine.parts.length - 1] || "";
      const needsSpace =
        gap > tok.fontSize * 0.18 &&
        !/\s$/.test(prevStr) &&
        !/^\s/.test(tok.str);
      if (needsSpace) curLine.parts.push(" ");
      curLine.parts.push(tok.str);
      curLine.endX = Math.max(curLine.endX, tok.x + tok.w);
    }
  }
  if (curLine) lines.push(curLine);

  const outLines = [];
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].parts.join("").replace(/[ \t]{2,}/g, " ").trim();
    if (!text) continue;
    if (i > 0) {
      const vGap = lines[i].yTop - lines[i - 1].yTop;
      if (vGap > Math.max(lines[i].fontSize, lines[i - 1].fontSize) * 1.85) {
        outLines.push("");
      }
    }
    outLines.push(text);
  }

  return outLines.join("\n").trim();
}

function formatOcrPageResult(ocrData) {
  const paragraphs = ocrData?.paragraphs;
  if (Array.isArray(paragraphs) && paragraphs.length > 0) {
    const paraBlocks = [];
    for (const p of paragraphs) {
      const pLines = (p.lines || [])
        .map((ln) => cleanExtractedLine(ln.text))
        .filter(Boolean);
      if (pLines.length > 0) {
        paraBlocks.push(pLines.join("\n"));
      }
    }
    if (paraBlocks.length > 0) {
      return paraBlocks.join("\n\n").trim();
    }
  }

  const lines = (ocrData?.lines || [])
    .map((ln) => cleanExtractedLine(ln.text))
    .filter(Boolean);
  if (lines.length > 0) {
    return lines.join("\n").trim();
  }

  return String(ocrData?.text || "")
    .split(/\r?\n/)
    .map((ln) => cleanExtractedLine(ln))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extracts text from the active VerbalPDF document (`scope`: `"current"` | `"all"`,
 * `mode`: `"auto"` | `"ocr"`, `lang`: `"eng"` | `"chi_sim+eng"` | `"chi_sim"`).
 * Never modifies the open PDF or image.
 */
export async function extractDocumentText(
  core,
  {
    scope = "current",
    mode = "auto",
    lang = "eng",
    formFields = [],
    formValues = {},
    onProgress = null,
  } = {}
) {
  const state = core.getState();
  const totalPages = state.pageCount || 0;
  if (!totalPages) {
    throw new Error("Open a PDF or image first before extracting text.");
  }

  const curPageIdx = core.getCurrentPage() || 0;
  const targetIndices =
    scope === "all"
      ? Array.from({ length: totalPages }, (_, i) => i)
      : [curPageIdx];

  onProgress?.({ stage: "preparing", message: "Reading active document pages..." });

  // Export hybrid snapshot into an offscreen PDF.js instance so live VerbalPDF text edits,
  // filled AcroForm fields, and placed text boxes are all included in text extraction!
  const activeExport = await exportHybridPdf(core, {
    formFields,
    formValues,
    flattenForms: true,
  });

  const host = document.createElement("div");
  host.style.cssText =
    "position:fixed;left:-9999px;top:-9999px;width:400px;height:400px;visibility:hidden;pointer-events:none;";
  document.body.appendChild(host);
  const tmpCore = new PdfCanvas(host, {
    workerSrc: VENDOR_PATHS.workerSrc,
    initialZoom: 1,
  });

  const pageSections = [];
  let nativePagesCount = 0;
  let ocrPagesCount = 0;
  let worker = null;

  try {
    await tmpCore.load(activeExport.bytes, { fileName: "extract.pdf" });
    const pdfDoc = tmpCore.pdf;

    for (let idx = 0; idx < targetIndices.length; idx++) {
      const pageIdx = targetIndices[idx];
      const pageNum = pageIdx + 1;
      const pdfPage = await pdfDoc.getPage(pageNum);
      const unscaledVp = pdfPage.getViewport({ scale: 1 });

      let pageText = "";
      let usedOcr = false;

      if (mode !== "ocr") {
        onProgress?.({
          stage: "native",
          message: `Extracting PDF text from Page ${pageNum} of ${totalPages}...`,
        });
        try {
          const tc = await pdfPage.getTextContent();
          const candidate = formatNativePdfTextItems(tc.items || [], unscaledVp.height);
          const nonSpaceLen = candidate.replace(/\s+/g, "").length;
          if (nonSpaceLen >= 12) {
            pageText = candidate;
            nativePagesCount += 1;
          }
        } catch {}
      }

      if (!pageText) {
        usedOcr = true;
        worker = await getOrCreateOcrWorker(lang, onProgress);

        const maxSidePt = Math.max(unscaledVp.width, unscaledVp.height, 1);
        const renderScale = Math.min(2.6, Math.max(1.8, 2200 / maxSidePt));
        const renderVp = pdfPage.getViewport({ scale: renderScale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await pdfPage.render({ canvasContext: ctx, viewport: renderVp }).promise;

        activeProgressHook = (info) => {
          onProgress?.({
            ...info,
            message:
              targetIndices.length > 1
                ? `Page ${pageNum}/${totalPages}: ${info.message}`
                : info.message,
          });
        };

        const ocrResult = await worker.recognize(
          canvas,
          {},
          { blocks: true, text: true, hocr: false, tsv: false }
        );
        pageText = formatOcrPageResult(ocrResult?.data);
        ocrPagesCount += 1;
      }

      pageSections.push({
        pageNumber: pageNum,
        method: usedOcr ? "ocr" : "native",
        text: pageText,
      });
    }
  } finally {
    activeProgressHook = null;
    try {
      tmpCore.destroy();
    } catch {}
    host.remove();
  }

  const combinedText =
    pageSections.length === 1
      ? pageSections[0].text
      : pageSections
          .map(
            (sec) =>
              `--- Page ${sec.pageNumber} ---\n${sec.text || "(No text detected on this page)"}`
          )
          .join("\n\n")
          .trim();

  const charCount = combinedText.length;
  const lineCount = combinedText ? combinedText.split(/\r?\n/).filter((l) => l.trim()).length : 0;

  return {
    text: combinedText,
    pages: pageSections,
    pagesProcessed: pageSections.length,
    nativePagesCount,
    ocrPagesCount,
    charCount,
    lineCount,
  };
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Packages extracted plain text into a clean, editable Microsoft Word `.docx` file offline.
 */
export async function buildDocxFromPlainText(text, { fileName = "extracted.pdf" } = {}) {
  const lines = String(text || "").split(/\r?\n/);
  const bodyParagraphs = lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return "<w:p><w:pPr><w:spacing w:after=\"120\"/></w:pPr></w:p>";
      }
      const isPageDivider = /^---\s*Page\s+\d+\s*---$/i.test(trimmed);
      if (isPageDivider) {
        return `<w:p><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="2563EB"/></w:rPr><w:t>${escapeXml(trimmed)}</w:t></w:r></w:p>`;
      }
      return `<w:p><w:pPr><w:spacing w:after="100"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`;
    })
    .join("");

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyParagraphs}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const docxBytes = await createZipArchive([
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: relsXml },
    { name: "word/document.xml", data: documentXml },
  ]);

  const base = String(fileName || "extracted").replace(/\.[^.]+$/, "");
  return {
    bytes: docxBytes,
    downloadName: `${base}_extracted.docx`,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
}
