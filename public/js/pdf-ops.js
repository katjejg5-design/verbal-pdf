import { PdfCanvas } from "../vendor/original-edit/core.bundle.js";
import { VENDOR_PATHS, exportHybridPdf } from "./pdf-engine.js";
import { createZipArchive, convertIncomingFilesToPdf } from "./format-converter.js";

/**
 * 100% Local, Offline PDF Merge, Split, Extract & Page Deletion Engine:
 * - Merge multiple PDFs (plus optional .docx / image files!) with per-file page ranges & reordering
 * - Extract selected pages (e.g. "1-3, 5") into a single PDF
 * - Split by custom range groups ("1-2, 3-4, 5") or every N pages into a .zip bundle
 * - Delete selected pages from the active PDF (with Undo support)
 * - Automatic 2x high-DPI unlock fallback for permissions-encrypted PDFs
 */

/**
 * Parses a 1-based page range string like "1-3, 5, 8-10" into an ordered array of
 * 0-based page indices. Supports reverse/custom page order (e.g. "3, 1, 2").
 */
export function parsePageRangeSpec(spec, totalPages) {
  const maxP = Math.max(1, Number(totalPages) || 1);
  const clean = String(spec || "").trim();
  if (!clean || /^all|\*$/i.test(clean)) {
    return Array.from({ length: maxP }, (_, i) => i);
  }

  const indices = [];
  const parts = clean.split(/[,;，；\s]+/).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*[-–—~至到]\s*(\d+)$/u);
    if (rangeMatch) {
      const a = parseInt(rangeMatch[1], 10);
      const b = parseInt(rangeMatch[2], 10);
      if (a < 1 || b < 1 || a > maxP || b > maxP) {
        throw new Error(`Page range "${part}" is out of bounds (document has ${maxP} page${maxP > 1 ? "s" : ""}).`);
      }
      const step = a <= b ? 1 : -1;
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) {
        indices.push(p - 1);
      }
    } else if (/^\d+$/.test(part)) {
      const p = parseInt(part, 10);
      if (p < 1 || p > maxP) {
        throw new Error(`Page ${p} is out of bounds (document has ${maxP} page${maxP > 1 ? "s" : ""}).`);
      }
      indices.push(p - 1);
    } else {
      throw new Error(`Invalid page token "${part}". Example valid syntax: 1-3, 5`);
    }
  }

  if (!indices.length) {
    throw new Error("Please specify at least one valid page number.");
  }
  return indices;
}

/**
 * Parses comma- or semicolon-separated range groups (e.g. "1-2, 3-5, 6") into
 * separate output PDF definitions: `[{ label: "p1-2", indices: [0, 1] }, ...]`.
 */
export function parseSplitGroupsSpec(spec, totalPages) {
  const maxP = Math.max(1, Number(totalPages) || 1);
  const rawGroups = String(spec || "")
    .split(/[,;，；]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!rawGroups.length) {
    throw new Error("Enter one or more page ranges separated by commas (e.g. 1-2, 3-4).");
  }

  return rawGroups.map((grp) => {
    const indices = parsePageRangeSpec(grp, maxP);
    const label =
      indices.length === 1
        ? `p${indices[0] + 1}`
        : `p${indices[0] + 1}-${indices[indices.length - 1] + 1}`;
    return { label, indices };
  });
}

async function unlockPdfBytesViaRaster(pdfBytes, onProgress = null) {
  const { PDFDocument } = window.PDFLib;
  const host = document.createElement("div");
  host.style.cssText =
    "position:fixed;left:-9999px;top:-9999px;width:400px;height:400px;visibility:hidden;pointer-events:none;";
  document.body.appendChild(host);
  const tmpCore = new PdfCanvas(host, {
    workerSrc: VENDOR_PATHS.workerSrc,
    initialZoom: 1,
  });

  try {
    await tmpCore.load(pdfBytes, { fileName: "unlock.pdf" });
    const pdfJsDoc = tmpCore.pdf;
    const unlocked = await PDFDocument.create();

    for (let i = 0; i < pdfJsDoc.numPages; i++) {
      onProgress?.(`Unlocking restricted page ${i + 1} of ${pdfJsDoc.numPages}...`);
      const page = await pdfJsDoc.getPage(i + 1);
      const unscaled = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.92));
      const jpgBytes = new Uint8Array(await blob.arrayBuffer());
      const embedded = await unlocked.embedJpg(jpgBytes);
      const outPage = unlocked.addPage([unscaled.width, unscaled.height]);
      outPage.drawImage(embedded, { x: 0, y: 0, width: unscaled.width, height: unscaled.height });
    }
    return unlocked;
  } finally {
    try {
      tmpCore.destroy();
    } catch {}
    host.remove();
  }
}

async function loadCopyablePdfLibDoc(pdfBytes, onProgress = null) {
  if (!window.PDFLib) throw new Error("Local pdf-lib is required.");
  const { PDFDocument } = window.PDFLib;
  try {
    const doc = await PDFDocument.load(pdfBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });
    if (doc.isEncrypted) {
      // Test whether copyPages succeeds or throws due to encryption
      const probe = await PDFDocument.create();
      try {
        await probe.copyPages(doc, [0]);
        return doc;
      } catch {
        return await unlockPdfBytesViaRaster(pdfBytes, onProgress);
      }
    }
    return doc;
  } catch {
    return await unlockPdfBytesViaRaster(pdfBytes, onProgress);
  }
}

/**
 * Inspects an uploaded file (PDF, DOCX, or Image) for the Merge queue and returns
 * `{ bytes, name, pageCount }`, converting non-PDF inputs automatically to PDF bytes.
 */
export async function prepareMergeItemFromFile(file, { onProgress } = {}) {
  const isPdf =
    file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  let pdfBytes;
  let displayName = file.name || "document.pdf";

  if (isPdf) {
    pdfBytes = new Uint8Array(await file.arrayBuffer());
  } else {
    onProgress?.(`Converting "${file.name}" to PDF pages...`);
    const conv = await convertIncomingFilesToPdf([file], { onProgress });
    pdfBytes = conv.bytes;
    displayName = `${file.name} (converted)`;
  }

  const doc = await loadCopyablePdfLibDoc(pdfBytes, onProgress);
  return {
    name: displayName,
    baseName: (file.name || "document").replace(/\.[^.]+$/, ""),
    bytes: pdfBytes,
    pageCount: doc.getPageCount(),
    rangeSpec: "", // "" means all pages
  };
}

/**
 * Merges an ordered list of `{ name, bytes, pageCount, rangeSpec }` items into a single PDF.
 */
export async function mergePdfItems(items, { onProgress } = {}) {
  if (!window.PDFLib) throw new Error("Local pdf-lib is required.");
  if (!items || items.length < 1) {
    throw new Error("Add at least one file to merge.");
  }

  const { PDFDocument } = window.PDFLib;
  const mergedDoc = await PDFDocument.create();
  let totalMergedPages = 0;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    onProgress?.(`Merging "${item.name}" (${i + 1} of ${items.length})...`);
    const srcDoc = await loadCopyablePdfLibDoc(item.bytes, onProgress);
    const count = srcDoc.getPageCount();
    const indices = parsePageRangeSpec(item.rangeSpec || "all", count);
    const copied = await mergedDoc.copyPages(srcDoc, indices);
    for (const p of copied) {
      mergedDoc.addPage(p);
      totalMergedPages += 1;
    }
  }

  const firstBase = (items[0].baseName || items[0].name || "merged")
    .replace(/\s*\(converted\)\s*$/i, "")
    .replace(/\.pdf$/i, "");
  const outName = items.length > 1 ? `${firstBase}_merged.pdf` : `${firstBase}_selected.pdf`;

  return {
    bytes: await mergedDoc.save(),
    fileName: outName,
    pageCount: totalMergedPages,
  };
}

async function getActiveEditedPdfBytes(core, { formFields = [], formValues = {} } = {}) {
  const res = await exportHybridPdf(core, {
    formFields,
    formValues,
    flattenForms: false,
  });
  return res.bytes;
}

/**
 * Extracts a subset (or reordered sequence) of 0-based `pageIndices` from `pdfBytes` into 1 PDF.
 */
export async function extractPdfPagesFromBytes(pdfBytes, pageIndices, { onProgress } = {}) {
  const { PDFDocument } = window.PDFLib;
  const srcDoc = await loadCopyablePdfLibDoc(pdfBytes, onProgress);
  const outDoc = await PDFDocument.create();
  const copied = await outDoc.copyPages(srcDoc, pageIndices);
  for (const p of copied) outDoc.addPage(p);
  return await outDoc.save();
}

/**
 * Extracts selected pages from the currently open VerbalPDF document.
 */
export async function extractPagesFromCore(
  core,
  rangeSpec,
  { formFields = [], formValues = {}, fileName = "document.pdf", onProgress } = {}
) {
  const totalPages = core.getState().pageCount || 0;
  if (!totalPages) throw new Error("No PDF is currently open.");
  const indices = parsePageRangeSpec(rangeSpec, totalPages);

  onProgress?.(`Extracting ${indices.length} page(s)...`);
  const activeBytes = await getActiveEditedPdfBytes(core, { formFields, formValues });
  const outBytes = await extractPdfPagesFromBytes(activeBytes, indices, { onProgress });

  const base = String(fileName || "document.pdf").replace(/\.pdf$/i, "");
  const label =
    indices.length === 1
      ? `page${indices[0] + 1}`
      : `pages_${String(rangeSpec || "selected").replace(/[^0-9a-zA-Z_-]+/g, "_")}`;

  return {
    bytes: outBytes,
    fileName: `${base}_${label}.pdf`,
    pageCount: indices.length,
  };
}

/**
 * Deletes the specified pages (`rangeSpec`, e.g. "2, 4-5") from the open PDF and returns
 * the remaining pages as a new PDF.
 */
export async function deletePagesFromCore(
  core,
  rangeSpec,
  { formFields = [], formValues = {}, fileName = "document.pdf", onProgress } = {}
) {
  const totalPages = core.getState().pageCount || 0;
  if (!totalPages) throw new Error("No PDF is currently open.");
  const toDelete = new Set(parsePageRangeSpec(rangeSpec, totalPages));
  if (toDelete.size >= totalPages) {
    throw new Error("Cannot delete all pages of a PDF (at least 1 page must remain).");
  }

  const keepIndices = [];
  for (let i = 0; i < totalPages; i++) {
    if (!toDelete.has(i)) keepIndices.push(i);
  }

  onProgress?.(`Removing ${toDelete.size} page(s)...`);
  const activeBytes = await getActiveEditedPdfBytes(core, { formFields, formValues });
  const outBytes = await extractPdfPagesFromBytes(activeBytes, keepIndices, { onProgress });

  return {
    bytes: outBytes,
    fileName,
    deletedCount: toDelete.size,
    remainingCount: keepIndices.length,
  };
}

/**
 * Splits the active PDF into multiple PDFs bundled in a single `.zip` archive:
 * - `mode === "every"`: splits every `everyN` pages (default 1 = one PDF per page)
 * - `mode === "ranges"`: splits by comma-separated range groups (e.g. "1-2, 3-5, 6")
 */
export async function splitCorePdfToZip(
  core,
  {
    mode = "every",
    everyN = 1,
    rangesSpec = "",
    formFields = [],
    formValues = {},
    fileName = "document.pdf",
    onProgress,
  } = {}
) {
  const totalPages = core.getState().pageCount || 0;
  if (!totalPages) throw new Error("No PDF is currently open.");

  let groups = [];
  if (mode === "ranges") {
    groups = parseSplitGroupsSpec(rangesSpec, totalPages);
  } else {
    const chunk = Math.max(1, Math.min(totalPages, parseInt(everyN, 10) || 1));
    for (let start = 0; start < totalPages; start += chunk) {
      const end = Math.min(totalPages, start + chunk);
      const indices = [];
      for (let k = start; k < end; k++) indices.push(k);
      const label =
        indices.length === 1
          ? `page${String(start + 1).padStart(2, "0")}`
          : `pages${String(start + 1).padStart(2, "0")}-${String(end).padStart(2, "0")}`;
      groups.push({ label, indices });
    }
  }

  onProgress?.("Preparing edited PDF for splitting...");
  const activeBytes = await getActiveEditedPdfBytes(core, { formFields, formValues });
  const srcDoc = await loadCopyablePdfLibDoc(activeBytes, onProgress);
  const { PDFDocument } = window.PDFLib;
  const base = String(fileName || "document.pdf").replace(/\.pdf$/i, "");

  if (groups.length === 1) {
    const singleDoc = await PDFDocument.create();
    const copied = await singleDoc.copyPages(srcDoc, groups[0].indices);
    for (const p of copied) singleDoc.addPage(p);
    return {
      isZip: false,
      bytes: await singleDoc.save(),
      downloadName: `${base}_${groups[0].label}.pdf`,
      mimeType: "application/pdf",
      partCount: 1,
    };
  }

  const zipEntries = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    onProgress?.(`Creating split PDF ${i + 1} of ${groups.length} (${g.label})...`);
    const partDoc = await PDFDocument.create();
    const copied = await partDoc.copyPages(srcDoc, g.indices);
    for (const p of copied) partDoc.addPage(p);
    const partBytes = await partDoc.save();
    zipEntries.push({
      name: `${base}_${String(i + 1).padStart(2, "0")}_${g.label}.pdf`,
      data: partBytes,
      compress: true,
    });
  }

  onProgress?.(`Packaging ${zipEntries.length} split PDFs into ZIP archive...`);
  const zipBytes = await createZipArchive(zipEntries);
  return {
    isZip: true,
    bytes: zipBytes,
    downloadName: `${base}_split_${groups.length}_parts.zip`,
    mimeType: "application/zip",
    partCount: groups.length,
  };
}

/**
 * Rotates one or more pages in the currently open VerbalPDF document by `deltaDegrees`
 * (e.g. +90 clockwise, -90 counter-clockwise, or 180) and returns the updated PDF bytes.
 */
export async function rotatePagesInCore(
  core,
  {
    rangeSpec = "",
    deltaDegrees = 90,
    formFields = [],
    formValues = {},
    fileName = "document.pdf",
    onProgress,
  } = {}
) {
  const totalPages = core.getState().pageCount || 0;
  if (!totalPages) throw new Error("No PDF is currently open.");

  const effectiveSpec = String(rangeSpec || "").trim() || String((core.getCurrentPage() || 0) + 1);
  const targetIndices = Array.from(new Set(parsePageRangeSpec(effectiveSpec, totalPages)));

  onProgress?.(`Rotating ${targetIndices.length} page(s)...`);
  const activeBytes = await getActiveEditedPdfBytes(core, { formFields, formValues });
  const doc = await loadCopyablePdfLibDoc(activeBytes, onProgress);
  const { degrees } = window.PDFLib;

  for (const idx of targetIndices) {
    const page = doc.getPage(idx);
    const curAngle = page.getRotation()?.angle || 0;
    const nextAngle = (((curAngle + deltaDegrees) % 360) + 360) % 360;
    page.setRotation(degrees(nextAngle));
  }

  return {
    bytes: await doc.save(),
    fileName,
    rotatedCount: targetIndices.length,
    targetIndices,
    deltaDegrees,
  };
}
