import { PdfCanvas, PdfiumTextEngine } from "../vendor/original-edit/core.bundle.js";
import { VENDOR_PATHS, exportHybridPdf } from "./pdf-engine.js";

/**
 * 100% Local, Offline Bidirectional Format Converter:
 * - Images (.png, .jpg, .jpeg, .webp, .bmp, .gif, .svg) -> PDF
 * - Word (.docx, .txt, .md, .html) -> Vector + High-DPI Hybrid PDF
 * - PDF -> Word (.docx OpenXML package, editable paragraphs + scanned-page image support)
 * - PDF -> Images (.png / .jpg single file or multi-page .zip bundle)
 *
 * Zero external servers, zero CDN calls, zero npm dependencies (uses browser-native
 * DecompressionStream / CompressionStream + pdf-lib + PDFium WASM + PDF.js).
 */

// ---------------------------------------------------------------------------
// 1. Pure-JS ZIP Reader & Writer (CRC32 + Native deflate-raw Streams)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser does not support DecompressionStream required for .docx ZIP archives.");
  }
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function deflateRaw(rawBytes) {
  if (typeof CompressionStream === "undefined") {
    return null;
  }
  try {
    const cs = new CompressionStream("deflate-raw");
    const stream = new Blob([rawBytes]).stream().pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

export async function unzipArchive(zipBytes) {
  const bytes = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 65558);
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid .docx / .zip file (missing ZIP Central Directory).");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder("utf-8");
  const files = new Map();

  let ptr = cdOffset;
  for (let idx = 0; idx < entryCount && ptr + 46 <= bytes.length; idx++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOff = view.getUint32(ptr + 42, true);

    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith("/") || localOff + 30 > bytes.length) continue;
    if (view.getUint32(localOff, true) !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localOff + 26, true);
    const localExtraLen = view.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const compSlice = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      files.set(name, new Uint8Array(compSlice));
    } else if (method === 8) {
      files.set(name, await inflateRaw(compSlice));
    }
  }

  return files;
}

export async function createZipArchive(entries) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes =
      typeof entry.data === "string"
        ? encoder.encode(entry.data)
        : entry.data instanceof Uint8Array
        ? entry.data
        : new Uint8Array(entry.data);

    const crc = crc32(rawBytes);
    let method = 0;
    let payload = rawBytes;

    if (entry.compress !== false && rawBytes.length > 64) {
      const deflated = await deflateRaw(rawBytes);
      if (deflated && deflated.length < rawBytes.length) {
        method = 8;
        payload = deflated;
      }
    }

    // Local file header (30 bytes + filename)
    const localHdr = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHdr.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, rawBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHdr.set(nameBytes, 30);

    // Central directory header (46 bytes + filename)
    const cdHdr = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHdr.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, rawBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdHdr.set(nameBytes, 46);

    localParts.push(localHdr, payload);
    centralParts.push(cdHdr);
    offset += localHdr.length + payload.length;
  }

  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

// ---------------------------------------------------------------------------
// 2. Images -> PDF Converter (Single or Multi-Image Batch, EXIF-Orientation Safe)
// ---------------------------------------------------------------------------

/**
 * Reads JPEG APP1 EXIF Orientation tag (0x0112), returning 1..8 (1 = normal upright).
 * pdf-lib's `embedJpg` embeds raw DCT stream pixels without applying EXIF Orientation,
 * which causes phone photos (often Orientation 6 = 90° CW or 8 = 90° CCW) to appear rotated 90°.
 */
export function readJpegExifOrientation(bytes) {
  if (!bytes || bytes.length < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return 1;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
    const segLen = view.getUint16(offset + 2, false);
    if (segLen < 2 || offset + 2 + segLen > bytes.length) break;

    // APP1 (0xFFE1) starting with "Exif\0\0"
    if (
      marker === 0xe1 &&
      segLen >= 14 &&
      bytes[offset + 4] === 0x45 &&
      bytes[offset + 5] === 0x78 &&
      bytes[offset + 6] === 0x69 &&
      bytes[offset + 7] === 0x66 &&
      bytes[offset + 8] === 0x00 &&
      bytes[offset + 9] === 0x00
    ) {
      const tiffStart = offset + 10;
      const endianTag = view.getUint16(tiffStart, false);
      const little = endianTag === 0x4949;
      if (!little && endianTag !== 0x4d4d) return 1;
      if (view.getUint16(tiffStart + 2, little) !== 0x002a) return 1;
      const ifdOffset = view.getUint32(tiffStart + 4, little);
      const ifdStart = tiffStart + ifdOffset;
      if (ifdStart + 2 > offset + 2 + segLen) return 1;
      const entries = view.getUint16(ifdStart, little);
      for (let i = 0; i < entries; i++) {
        const entryOff = ifdStart + 2 + i * 12;
        if (entryOff + 12 > offset + 2 + segLen) break;
        if (view.getUint16(entryOff, little) === 0x0112) {
          const val = view.getUint16(entryOff + 8, little);
          return val >= 1 && val <= 8 ? val : 1;
        }
      }
      return 1;
    }
    offset += 2 + segLen;
  }
  return 1;
}

async function loadImageFileToEmbeddable(file, extraRotationDeg = 0) {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const nameLower = (file.name || "").toLowerCase();
  const mime = (file.type || "").toLowerCase();
  const normRot = (((Number(extraRotationDeg) || 0) % 360) + 360) % 360;

  const isDirectJpeg = mime === "image/jpeg" || /\.jpe?g$/.test(nameLower);
  const isDirectPng = mime === "image/png" || /\.png$/.test(nameLower);
  const exifOrientation = isDirectJpeg ? readJpegExifOrientation(bytes) : 1;

  const blob = new Blob([bytes], { type: file.type || (isDirectJpeg ? "image/jpeg" : "image/png") });

  // Detect any browser EXIF orientation transform (covers JPEG EXIF + PNG/WebP eXIf chunks)
  let needsCanvasNormalize = !isDirectJpeg && !isDirectPng;
  if (exifOrientation > 1 || normRot !== 0) {
    needsCanvasNormalize = true;
  }

  let drawSource = null;
  let uprightW = 0;
  let uprightH = 0;

  if (typeof createImageBitmap === "function" && !/\.svg$/.test(nameLower) && mime !== "image/svg+xml") {
    try {
      const bmpOriented = await createImageBitmap(blob, { imageOrientation: "from-image" });
      drawSource = bmpOriented;
      uprightW = bmpOriented.width;
      uprightH = bmpOriented.height;
      if (!needsCanvasNormalize) {
        try {
          const bmpRaw = await createImageBitmap(blob, { imageOrientation: "none" });
          if (bmpRaw.width !== bmpOriented.width || bmpRaw.height !== bmpOriented.height) {
            needsCanvasNormalize = true;
          }
          bmpRaw.close?.();
        } catch {}
      }
    } catch {
      drawSource = null;
    }
  }

  if (!drawSource) {
    const blobUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
        el.src = blobUrl;
      });
      drawSource = img;
      uprightW = Math.max(1, img.naturalWidth || img.width || 600);
      uprightH = Math.max(1, img.naturalHeight || img.height || 800);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  try {
    if (!needsCanvasNormalize && (isDirectJpeg || isDirectPng)) {
      return {
        format: isDirectJpeg ? "jpg" : "png",
        bytes,
        width: uprightW,
        height: uprightH,
      };
    }

    // Bake upright EXIF orientation + any user-requested extra rotation cleanly onto canvas
    const swapAxes = normRot === 90 || normRot === 270;
    const outW = swapAxes ? uprightH : uprightW;
    const outH = swapAxes ? uprightW : uprightH;

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);

    ctx.save();
    if (normRot === 90) {
      ctx.translate(outW, 0);
      ctx.rotate(Math.PI / 2);
    } else if (normRot === 180) {
      ctx.translate(outW, outH);
      ctx.rotate(Math.PI);
    } else if (normRot === 270) {
      ctx.translate(0, outH);
      ctx.rotate(-Math.PI / 2);
    }
    ctx.drawImage(drawSource, 0, 0, uprightW, uprightH);
    ctx.restore();

    const outMime = isDirectJpeg ? "image/jpeg" : "image/png";
    const outBlob = await new Promise((res) =>
      canvas.toBlob(res, outMime, isDirectJpeg ? 0.94 : undefined)
    );
    return {
      format: isDirectJpeg ? "jpg" : "png",
      bytes: new Uint8Array(await outBlob.arrayBuffer()),
      width: outW,
      height: outH,
    };
  } finally {
    drawSource?.close?.();
  }
}

export async function convertImagesToPdf(
  files,
  { pageSize = "auto", orientation = "auto", margin = "compact", rotations = [], onProgress } = {}
) {
  if (!window.PDFLib) throw new Error("Local pdf-lib is required.");
  const fileList = Array.from(files || []);
  if (!fileList.length) throw new Error("Please select at least one image file.");

  const { PDFDocument } = window.PDFLib;
  const pdfDoc = await PDFDocument.create();
  const marginPt = margin === "none" ? 0 : margin === "standard" ? 42 : 20;

  for (let i = 0; i < fileList.length; i++) {
    onProgress?.(`Converting image ${i + 1} of ${fileList.length}...`);
    const extraRot = Array.isArray(rotations) ? rotations[i] || 0 : 0;
    const decoded = await loadImageFileToEmbeddable(fileList[i], extraRot);
    const embedded =
      decoded.format === "jpg"
        ? await pdfDoc.embedJpg(decoded.bytes)
        : await pdfDoc.embedPng(decoded.bytes);

    let pageW;
    let pageH;

    if (pageSize === "auto") {
      // Scale pixel dimensions cleanly into standard readable PDF points (~595pt base)
      // while preserving 100% full image pixel resolution inside the embedded object.
      const maxDim = Math.max(decoded.width, decoded.height);
      const ptScale = maxDim > 842 ? 792 / maxDim : maxDim < 300 ? 540 / maxDim : 0.75;
      const drawW = decoded.width * ptScale;
      const drawH = decoded.height * ptScale;
      pageW = drawW + marginPt * 2;
      pageH = drawH + marginPt * 2;
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x: marginPt, y: marginPt, width: drawW, height: drawH });
    } else {
      const base = pageSize === "letter" ? [612, 792] : [595.28, 841.89]; // Letter vs A4
      const isLandscapeImg = decoded.width > decoded.height;
      const useLandscape =
        orientation === "landscape" || (orientation === "auto" && isLandscapeImg);
      pageW = useLandscape ? base[1] : base[0];
      pageH = useLandscape ? base[0] : base[1];

      const availW = Math.max(36, pageW - marginPt * 2);
      const availH = Math.max(36, pageH - marginPt * 2);
      const fit = Math.min(availW / decoded.width, availH / decoded.height);
      const drawW = decoded.width * fit;
      const drawH = decoded.height * fit;
      const x = (pageW - drawW) / 2;
      const y = (pageH - drawH) / 2;

      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(embedded, { x, y, width: drawW, height: drawH });
    }
  }

  return await pdfDoc.save();
}

// ---------------------------------------------------------------------------
// 3. Word (.docx / .txt / .md / .html) -> Vector + High-DPI Hybrid PDF
// ---------------------------------------------------------------------------

const WINANSI_SAFE_SET = new Set([
  0x0152, 0x0153, 0x0160, 0x0161, 0x0178, 0x017d, 0x017e, 0x0192, 0x02c6, 0x02dc,
  0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021,
  0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122,
]);

function isAllWinAnsi(str) {
  for (const ch of Array.from(str)) {
    const cp = ch.codePointAt(0);
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) continue;
    if ((cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_SAFE_SET.has(cp)) {
      continue;
    }
    return false;
  }
  return true;
}

function hexToRgbUnit(hex) {
  const clean = String(hex || "000000").replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return { r: 0, g: 0, b: 0 };
  const n = parseInt(clean, 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

function xmlAttr(el, localName) {
  if (!el || !el.attributes) return null;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.localName === localName || a.name === `w:${localName}` || a.name === localName) {
      return a.value;
    }
  }
  return null;
}

function xmlChild(el, localName) {
  if (!el || !el.children) return null;
  for (let i = 0; i < el.children.length; i++) {
    if (el.children[i].localName === localName) return el.children[i];
  }
  return null;
}

function xmlChildren(el, localName = null) {
  if (!el || !el.children) return [];
  const out = [];
  for (let i = 0; i < el.children.length; i++) {
    if (!localName || el.children[i].localName === localName) {
      out.push(el.children[i]);
    }
  }
  return out;
}

function mapDocxFontFamily(rawFont) {
  const f = String(rawFont || "").toLowerCase();
  if (/courier|consolas|mono|menlo/i.test(f)) return "courier";
  if (/times|georgia|cambria|garamond|palatino|serif|simsun|song/i.test(f)) return "times";
  return "helvetica";
}

function parseXmlBytes(bytes) {
  if (!bytes) return null;
  const text = new TextDecoder("utf-8").decode(bytes);
  return new DOMParser().parseFromString(text, "application/xml");
}

function parseDocxStyles(stylesXml) {
  const defaults = {
    fontFamily: "helvetica",
    fontSizePt: 11,
    lineMult: 1.18,
    spaceAfterPt: 6,
  };
  const styleMap = new Map();
  if (!stylesXml) return { defaults, styleMap };

  const docDefaults = stylesXml.getElementsByTagNameNS("*", "docDefaults")[0];
  if (docDefaults) {
    const rPr = docDefaults.getElementsByTagNameNS("*", "rPr")[0];
    const sz = rPr ? xmlChild(rPr, "sz") : null;
    if (sz && xmlAttr(sz, "val")) defaults.fontSizePt = Math.max(6, Number(xmlAttr(sz, "val")) / 2);
    const rFonts = rPr ? xmlChild(rPr, "rFonts") : null;
    if (rFonts) {
      defaults.fontFamily = mapDocxFontFamily(
        xmlAttr(rFonts, "ascii") || xmlAttr(rFonts, "hAnsi") || xmlAttr(rFonts, "eastAsia") || ""
      );
    }
    const pPr = docDefaults.getElementsByTagNameNS("*", "pPr")[0];
    const sp = pPr ? xmlChild(pPr, "spacing") : null;
    if (sp && xmlAttr(sp, "after")) {
      defaults.spaceAfterPt = Math.max(0, Number(xmlAttr(sp, "after")) / 20);
    }
  }

  const styleEls = stylesXml.getElementsByTagNameNS("*", "style");
  for (let i = 0; i < styleEls.length; i++) {
    const st = styleEls[i];
    const id = xmlAttr(st, "styleId");
    if (!id) continue;
    const basedOn = xmlAttr(xmlChild(st, "basedOn"), "val");
    const nameVal = (xmlAttr(xmlChild(st, "name"), "val") || id).toLowerCase();
    const pPr = xmlChild(st, "pPr");
    const rPr = xmlChild(st, "rPr");

    const info = { basedOn, nameVal };
    if (/^heading\s*1$|^title$/i.test(nameVal)) {
      info.fontSizePt = 18;
      info.bold = true;
      info.spaceBeforePt = 12;
      info.spaceAfterPt = 6;
    } else if (/^heading\s*2$|^subtitle$/i.test(nameVal)) {
      info.fontSizePt = 14;
      info.bold = true;
      info.spaceBeforePt = 10;
      info.spaceAfterPt = 4;
    } else if (/^heading\s*[3-6]$/i.test(nameVal)) {
      info.fontSizePt = 12;
      info.bold = true;
      info.spaceBeforePt = 8;
      info.spaceAfterPt = 3;
    }

    if (pPr) {
      const jc = xmlAttr(xmlChild(pPr, "jc"), "val");
      if (jc) info.align = jc;
      const sp = xmlChild(pPr, "spacing");
      if (sp) {
        if (xmlAttr(sp, "before")) info.spaceBeforePt = Number(xmlAttr(sp, "before")) / 20;
        if (xmlAttr(sp, "after")) info.spaceAfterPt = Number(xmlAttr(sp, "after")) / 20;
      }
    }
    if (rPr) {
      const bEl = xmlChild(rPr, "b");
      if (bEl && xmlAttr(bEl, "val") !== "0" && xmlAttr(bEl, "val") !== "false") info.bold = true;
      const iEl = xmlChild(rPr, "i");
      if (iEl && xmlAttr(iEl, "val") !== "0" && xmlAttr(iEl, "val") !== "false") info.italic = true;
      const sz = xmlChild(rPr, "sz");
      if (sz && xmlAttr(sz, "val")) info.fontSizePt = Math.max(6, Number(xmlAttr(sz, "val")) / 2);
      const col = xmlAttr(xmlChild(rPr, "color"), "val");
      if (col && col !== "auto") info.color = `#${col}`;
      const rf = xmlChild(rPr, "rFonts");
      if (rf) {
        const fn = xmlAttr(rf, "ascii") || xmlAttr(rf, "hAnsi");
        if (fn) info.fontFamily = mapDocxFontFamily(fn);
      }
    }
    styleMap.set(id, info);
  }

  // Resolve single-hop basedOn inheritance
  for (const info of styleMap.values()) {
    if (info.basedOn && styleMap.has(info.basedOn)) {
      const parent = styleMap.get(info.basedOn);
      for (const k of ["fontFamily", "fontSizePt", "bold", "italic", "color", "align", "spaceBeforePt", "spaceAfterPt"]) {
        if (info[k] === undefined && parent[k] !== undefined) info[k] = parent[k];
      }
    }
  }

  return { defaults, styleMap };
}

function parseDocxNumbering(numberingXml) {
  const abstractFormats = new Map(); // abstractNumId -> Map(ilvl -> numFmt)
  const numToAbstract = new Map();
  if (!numberingXml) return { getListKind: () => "bullet" };

  const absEls = numberingXml.getElementsByTagNameNS("*", "abstractNum");
  for (let i = 0; i < absEls.length; i++) {
    const absId = xmlAttr(absEls[i], "abstractNumId");
    const lvlMap = new Map();
    const lvls = xmlChildren(absEls[i], "lvl");
    for (const lvl of lvls) {
      const ilvl = Number(xmlAttr(lvl, "ilvl") || 0);
      const fmt = xmlAttr(xmlChild(lvl, "numFmt"), "val") || "bullet";
      lvlMap.set(ilvl, fmt);
    }
    if (absId !== null) abstractFormats.set(absId, lvlMap);
  }

  const numEls = numberingXml.getElementsByTagNameNS("*", "num");
  for (let i = 0; i < numEls.length; i++) {
    const numId = xmlAttr(numEls[i], "numId");
    const absId = xmlAttr(xmlChild(numEls[i], "abstractNumId"), "val");
    if (numId !== null && absId !== null) numToAbstract.set(numId, absId);
  }

  return {
    getListKind(numId, ilvl = 0) {
      const abs = numToAbstract.get(String(numId));
      const fmt = abstractFormats.get(abs)?.get(Number(ilvl)) || "bullet";
      return fmt === "bullet" ? "bullet" : fmt;
    },
  };
}

let cjkSpriteCanvas = null;
async function renderUnicodeTokenPng(pdfDoc, text, fontSizePt, fontFamily, bold, italic, colorHex) {
  if (!cjkSpriteCanvas) {
    cjkSpriteCanvas = document.createElement("canvas");
  }
  const dpr = 4; // 288 DPI crisp vector-grade text sprite for CJK / math glyphs
  const pxSize = Math.max(8, fontSizePt * dpr);
  const cssFamily =
    fontFamily === "times"
      ? '"Times New Roman", "SimSun", "Songti SC", "Noto Serif CJK SC", serif'
      : fontFamily === "courier"
      ? '"Courier New", "Consolas", "Microsoft YaHei", monospace'
      : 'Arial, "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

  const ctx = cjkSpriteCanvas.getContext("2d");
  const fontSpec = `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${pxSize}px ${cssFamily}`;
  ctx.font = fontSpec;
  const metrics = ctx.measureText(text);
  const wPx = Math.max(4, Math.ceil(metrics.width + pxSize * 0.15));
  const ascentPx = Math.ceil(pxSize * 0.88);
  const descentPx = Math.ceil(pxSize * 0.28);
  const hPx = ascentPx + descentPx;

  cjkSpriteCanvas.width = wPx;
  cjkSpriteCanvas.height = hPx;
  const drawCtx = cjkSpriteCanvas.getContext("2d");
  drawCtx.clearRect(0, 0, wPx, hPx);
  drawCtx.font = fontSpec;
  drawCtx.fillStyle = colorHex || "#000000";
  drawCtx.textBaseline = "alphabetic";
  drawCtx.fillText(text, 0, ascentPx);

  const blob = await new Promise((res) => cjkSpriteCanvas.toBlob(res, "image/png"));
  const pngBytes = new Uint8Array(await blob.arrayBuffer());
  const embedded = await pdfDoc.embedPng(pngBytes);
  return {
    embedded,
    widthPt: metrics.width / dpr,
    boxWidthPt: wPx / dpr,
    boxHeightPt: hPx / dpr,
    descentPt: descentPx / dpr,
  };
}

function measureUnicodeTokenWidthPt(text, fontSizePt, fontFamily, bold, italic) {
  if (!cjkSpriteCanvas) cjkSpriteCanvas = document.createElement("canvas");
  const ctx = cjkSpriteCanvas.getContext("2d");
  const cssFamily =
    fontFamily === "times"
      ? '"Times New Roman", "SimSun", serif'
      : fontFamily === "courier"
      ? '"Courier New", "Microsoft YaHei", monospace'
      : 'Arial, "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.font = `${italic ? "italic " : ""}${bold ? "700 " : "400 "}${fontSizePt}px ${cssFamily}`;
  return ctx.measureText(text).width;
}

/**
 * Splits a styled run string into wrappable tokens (individual CJK characters,
 * whitespace runs, and Western words) so mixed Chinese + English lines wrap cleanly.
 */
function tokenizeStyledText(str) {
  const tokens = [];
  const rx = /([\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]|\s+|[^\s\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]+)/gu;
  let m;
  while ((m = rx.exec(str)) !== null) {
    tokens.push(m[1]);
  }
  return tokens;
}

export async function convertDocxToPdf(file, { onProgress } = {}) {
  if (!window.PDFLib) throw new Error("Local pdf-lib is required.");
  onProgress?.("Unpacking Word (.docx) document...");
  const zipMap = await unzipArchive(await file.arrayBuffer());
  const docBytes = zipMap.get("word/document.xml");
  if (!docBytes) {
    throw new Error("Invalid .docx file: missing word/document.xml.");
  }

  const docXml = parseXmlBytes(docBytes);
  const { defaults, styleMap } = parseDocxStyles(parseXmlBytes(zipMap.get("word/styles.xml")));
  const numbering = parseDocxNumbering(parseXmlBytes(zipMap.get("word/numbering.xml")));

  // Parse relationships for embedded media images
  const relMap = new Map();
  const relsXml = parseXmlBytes(zipMap.get("word/_rels/document.xml.rels"));
  if (relsXml) {
    const relEls = relsXml.getElementsByTagNameNS("*", "Relationship");
    for (let i = 0; i < relEls.length; i++) {
      const id = relEls[i].getAttribute("Id");
      const target = relEls[i].getAttribute("Target");
      if (id && target) relMap.set(id, target);
    }
  }

  const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
  const pdfDoc = await PDFDocument.create();

  // Font cache for all 12 Standard PDF fonts
  const fontCache = new Map();
  const getStdFont = async (family, bold, italic) => {
    const key = `${family}:${bold ? 1 : 0}:${italic ? 1 : 0}`;
    if (fontCache.has(key)) return fontCache.get(key);
    let std = StandardFonts.Helvetica;
    if (family === "times") {
      std = bold && italic ? StandardFonts.TimesRomanBoldItalic : bold ? StandardFonts.TimesRomanBold : italic ? StandardFonts.TimesRomanItalic : StandardFonts.TimesRoman;
    } else if (family === "courier") {
      std = bold && italic ? StandardFonts.CourierBoldOblique : bold ? StandardFonts.CourierBold : italic ? StandardFonts.CourierOblique : StandardFonts.Courier;
    } else {
      std = bold && italic ? StandardFonts.HelveticaBoldOblique : bold ? StandardFonts.HelveticaBold : italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica;
    }
    const f = await pdfDoc.embedFont(std);
    fontCache.set(key, f);
    return f;
  };

  // Determine page dimensions & margins from w:sectPr (fallback A4 with 54pt margins)
  let pageW = 595.28;
  let pageH = 841.89;
  let marginTop = 54;
  let marginBottom = 54;
  let marginLeft = 54;
  let marginRight = 54;

  const sectPr = docXml.getElementsByTagNameNS("*", "sectPr")[0];
  if (sectPr) {
    const pgSz = xmlChild(sectPr, "pgSz");
    if (pgSz) {
      const wTw = Number(xmlAttr(pgSz, "w") || 0);
      const hTw = Number(xmlAttr(pgSz, "h") || 0);
      if (wTw > 2000 && hTw > 2000) {
        pageW = wTw / 20;
        pageH = hTw / 20;
      }
    }
    const pgMar = xmlChild(sectPr, "pgMar");
    if (pgMar) {
      if (xmlAttr(pgMar, "top")) marginTop = Math.max(24, Math.min(120, Number(xmlAttr(pgMar, "top")) / 20));
      if (xmlAttr(pgMar, "bottom")) marginBottom = Math.max(24, Math.min(120, Number(xmlAttr(pgMar, "bottom")) / 20));
      if (xmlAttr(pgMar, "left")) marginLeft = Math.max(24, Math.min(120, Number(xmlAttr(pgMar, "left")) / 20));
      if (xmlAttr(pgMar, "right")) marginRight = Math.max(24, Math.min(120, Number(xmlAttr(pgMar, "right")) / 20));
    }
  }

  let curPage = pdfDoc.addPage([pageW, pageH]);
  let cursorY = pageH - marginTop;
  const listCounters = new Map();
  const embeddedImgCache = new Map();

  const startNewPage = () => {
    curPage = pdfDoc.addPage([pageW, pageH]);
    cursorY = pageH - marginTop;
  };

  const embedDocxMedia = async (rId) => {
    if (embeddedImgCache.has(rId)) return embeddedImgCache.get(rId);
    const relTarget = relMap.get(rId);
    if (!relTarget) return null;
    const cleanPath = relTarget.startsWith("/")
      ? relTarget.slice(1)
      : `word/${relTarget.replace(/^\.\//, "")}`;
    const imgBytes = zipMap.get(cleanPath);
    if (!imgBytes) return null;

    let embedded = null;
    try {
      if (/\.jpe?g$/i.test(cleanPath)) {
        embedded = await pdfDoc.embedJpg(imgBytes);
      } else if (/\.png$/i.test(cleanPath)) {
        embedded = await pdfDoc.embedPng(imgBytes);
      } else {
        const fileObj = new File([imgBytes], cleanPath.split("/").pop() || "img.png");
        const conv = await loadImageFileToEmbeddable(fileObj);
        embedded = conv.format === "jpg" ? await pdfDoc.embedJpg(conv.bytes) : await pdfDoc.embedPng(conv.bytes);
      }
    } catch {
      embedded = null;
    }
    embeddedImgCache.set(rId, embedded);
    return embedded;
  };

  async function extractParagraphModel(pEl) {
    const pPr = xmlChild(pEl, "pPr");
    const styleId = xmlAttr(xmlChild(pPr, "pStyle"), "val");
    const st = (styleId && styleMap.get(styleId)) || {};

    let align = xmlAttr(xmlChild(pPr, "jc"), "val") || st.align || "left";
    if (align === "distribute") align = "both";

    const sp = xmlChild(pPr, "spacing");
    const spaceBefore =
      sp && xmlAttr(sp, "before") ? Number(xmlAttr(sp, "before")) / 20 : st.spaceBeforePt ?? 0;
    const spaceAfter =
      sp && xmlAttr(sp, "after") ? Number(xmlAttr(sp, "after")) / 20 : st.spaceAfterPt ?? defaults.spaceAfterPt;
    const lineRaw = sp && xmlAttr(sp, "line") ? Number(xmlAttr(sp, "line")) : 0;
    const lineMult = lineRaw > 0 ? Math.min(2.4, Math.max(1.0, lineRaw / 240)) : defaults.lineMult;

    const ind = xmlChild(pPr, "ind");
    let leftIndent = ind && xmlAttr(ind, "left") ? Number(xmlAttr(ind, "left")) / 20 : 0;
    const rightIndent = ind && xmlAttr(ind, "right") ? Number(xmlAttr(ind, "right")) / 20 : 0;
    let firstLineIndent = ind && xmlAttr(ind, "firstLine") ? Number(xmlAttr(ind, "firstLine")) / 20 : 0;
    if (ind && xmlAttr(ind, "hanging")) {
      firstLineIndent = -Number(xmlAttr(ind, "hanging")) / 20;
    }

    const pBdr = xmlChild(pPr, "pBdr");
    const hasBottomBorder = Boolean(
      pBdr && xmlChild(pBdr, "bottom") && xmlAttr(xmlChild(pBdr, "bottom"), "val") !== "none"
    );

    const items = [];
    let pageBreakBefore = Boolean(pPr && xmlChild(pPr, "pageBreakBefore"));

    // Numbering / bullet prefix
    const numPr = xmlChild(pPr, "numPr");
    if (numPr) {
      const ilvl = Number(xmlAttr(xmlChild(numPr, "ilvl"), "val") || 0);
      const numId = xmlAttr(xmlChild(numPr, "numId"), "val");
      if (numId && numId !== "0") {
        const kind = numbering.getListKind(numId, ilvl);
        const key = `${numId}:${ilvl}`;
        const n = (listCounters.get(key) || 0) + 1;
        listCounters.set(key, n);
        const marker = kind === "bullet" ? "•  " : `${n}. `;
        if (leftIndent === 0) leftIndent = 18 + ilvl * 14;
        items.push({
          kind: "text",
          text: marker,
          fontFamily: st.fontFamily || defaults.fontFamily,
          fontSizePt: st.fontSizePt || defaults.fontSizePt,
          bold: Boolean(st.bold),
          italic: false,
          underline: false,
          color: st.color || "#000000",
          vertAlign: null,
        });
      }
    }

    const processRunContainer = async (container, isHyperlink = false) => {
      for (const child of xmlChildren(container)) {
        if (child.localName === "hyperlink") {
          await processRunContainer(child, true);
          continue;
        }
        if (child.localName !== "r") continue;

        const rPr = xmlChild(child, "rPr");
        const bEl = xmlChild(rPr, "b");
        const iEl = xmlChild(rPr, "i");
        const uEl = xmlChild(rPr, "u");
        const szEl = xmlChild(rPr, "sz");
        const colEl = xmlChild(rPr, "color");
        const rfEl = xmlChild(rPr, "rFonts");
        const vaEl = xmlChild(rPr, "vertAlign");

        const bold = bEl
          ? xmlAttr(bEl, "val") !== "0" && xmlAttr(bEl, "val") !== "false"
          : Boolean(st.bold);
        const italic = iEl
          ? xmlAttr(iEl, "val") !== "0" && xmlAttr(iEl, "val") !== "false"
          : Boolean(st.italic);
        const underline = uEl ? xmlAttr(uEl, "val") !== "none" : isHyperlink;
        const vertAlign = vaEl ? xmlAttr(vaEl, "val") : null;

        let fontSizePt =
          szEl && xmlAttr(szEl, "val")
            ? Math.max(5, Number(xmlAttr(szEl, "val")) / 2)
            : st.fontSizePt || defaults.fontSizePt;
        if (vertAlign === "superscript" || vertAlign === "subscript") {
          fontSizePt = Math.max(5, fontSizePt * 0.66);
        }

        const rawColor = colEl ? xmlAttr(colEl, "val") : null;
        const color =
          rawColor && rawColor !== "auto"
            ? `#${rawColor}`
            : isHyperlink
            ? "#1d4ed8"
            : st.color || "#000000";

        const fnName = rfEl ? xmlAttr(rfEl, "ascii") || xmlAttr(rfEl, "hAnsi") : null;
        const fontFamily = fnName
          ? mapDocxFontFamily(fnName)
          : st.fontFamily || defaults.fontFamily;

        for (const rNode of xmlChildren(child)) {
          if (rNode.localName === "t") {
            if (rNode.textContent) {
              items.push({
                kind: "text",
                text: rNode.textContent,
                fontFamily,
                fontSizePt,
                bold,
                italic,
                underline,
                color,
                vertAlign,
              });
            }
          } else if (rNode.localName === "tab") {
            items.push({
              kind: "text",
              text: "    ",
              fontFamily,
              fontSizePt,
              bold,
              italic,
              underline: false,
              color,
              vertAlign: null,
            });
          } else if (rNode.localName === "br") {
            if (xmlAttr(rNode, "type") === "page") {
              items.push({ kind: "pageBreak" });
            } else {
              items.push({ kind: "lineBreak" });
            }
          } else if (rNode.localName === "drawing" || rNode.localName === "pict") {
            const blip = rNode.getElementsByTagNameNS("*", "blip")[0];
            const rId = blip
              ? blip.getAttribute("r:embed") || xmlAttr(blip, "embed")
              : null;
            if (rId) {
              const embedded = await embedDocxMedia(rId);
              if (embedded) {
                const ext = rNode.getElementsByTagNameNS("*", "extent")[0];
                let wPt = ext && xmlAttr(ext, "cx") ? Number(xmlAttr(ext, "cx")) / 12700 : embedded.width * 0.6;
                let hPt = ext && xmlAttr(ext, "cy") ? Number(xmlAttr(ext, "cy")) / 12700 : embedded.height * 0.6;
                const maxW = pageW - marginLeft - marginRight;
                if (wPt > maxW) {
                  const s = maxW / wPt;
                  wPt *= s;
                  hPt *= s;
                }
                items.push({ kind: "image", embedded, widthPt: wPt, heightPt: hPt });
              }
            }
          }
        }
      }
    };

    await processRunContainer(pEl, false);

    return {
      align,
      spaceBefore,
      spaceAfter,
      lineMult,
      leftIndent,
      rightIndent,
      firstLineIndent,
      hasBottomBorder,
      pageBreakBefore,
      defaultFontSizePt: st.fontSizePt || defaults.fontSizePt,
      items,
    };
  }

  async function layoutParagraphLines(pModel, boxLeft, boxWidth) {
    const lines = [];
    let curTokens = [];
    let curW = 0;
    let curMaxSize = pModel.defaultFontSizePt || 11;
    let isFirstLine = true;

    const getAvailW = () =>
      Math.max(
        36,
        boxWidth -
          pModel.leftIndent -
          pModel.rightIndent -
          (isFirstLine ? Math.max(0, pModel.firstLineIndent) : 0)
      );

    const flushLine = (isLastInPara) => {
      // Trim trailing whitespace tokens on wrapped lines
      while (curTokens.length > 0 && curTokens[curTokens.length - 1].isSpace) {
        curW -= curTokens[curTokens.length - 1].widthPt;
        curTokens.pop();
      }
      lines.push({
        tokens: curTokens,
        widthPt: Math.max(0, curW),
        maxFontSizePt: curMaxSize,
        isFirstLine,
        isLastInPara,
        availWidthPt: getAvailW(),
      });
      curTokens = [];
      curW = 0;
      curMaxSize = pModel.defaultFontSizePt || 11;
      isFirstLine = false;
    };

    for (const it of pModel.items) {
      if (it.kind === "pageBreak") {
        if (curTokens.length) flushLine(true);
        lines.push({ pageBreak: true });
        isFirstLine = true;
        continue;
      }
      if (it.kind === "lineBreak") {
        flushLine(true);
        continue;
      }
      if (it.kind === "image") {
        if (curTokens.length) flushLine(true);
        lines.push({ image: it, isFirstLine });
        isFirstLine = false;
        continue;
      }

      const pieces = tokenizeStyledText(it.text);
      const winAnsiFont = await getStdFont(it.fontFamily, it.bold, it.italic);

      for (const piece of pieces) {
        const isSpace = /^\s+$/u.test(piece);
        if (isSpace && curTokens.length === 0) continue;

        const winAnsiOk = isAllWinAnsi(piece);
        const tokenW = winAnsiOk
          ? winAnsiFont.widthOfTextAtSize(piece.replace(/\t/g, "    "), it.fontSizePt)
          : measureUnicodeTokenWidthPt(piece, it.fontSizePt, it.fontFamily, it.bold, it.italic);

        const avail = getAvailW();
        if (!isSpace && curTokens.length > 0 && curW + tokenW > avail) {
          flushLine(false);
        }

        curTokens.push({
          ...it,
          text: piece.replace(/\t/g, "    "),
          isSpace,
          winAnsiOk,
          pdfFont: winAnsiFont,
          widthPt: tokenW,
        });
        curW += tokenW;
        curMaxSize = Math.max(curMaxSize, it.fontSizePt);
      }
    }

    if (curTokens.length > 0 || lines.length === 0) {
      flushLine(true);
    }
    return lines;
  }

  async function renderParagraph(pModel, { boxLeft = marginLeft, boxWidth = pageW - marginLeft - marginRight, allowPageBreak = true } = {}) {
    if (pModel.pageBreakBefore && allowPageBreak) {
      startNewPage();
    }

    cursorY -= pModel.spaceBefore;
    const lines = await layoutParagraphLines(pModel, boxLeft, boxWidth);

    for (const ln of lines) {
      if (ln.pageBreak && allowPageBreak) {
        startNewPage();
        continue;
      }
      if (ln.image) {
        const img = ln.image;
        if (allowPageBreak && cursorY - img.heightPt < marginBottom && cursorY < pageH - marginTop - 20) {
          startNewPage();
        }
        let imgX = boxLeft + pModel.leftIndent;
        if (pModel.align === "center") imgX = boxLeft + (boxWidth - img.widthPt) / 2;
        else if (pModel.align === "right") imgX = boxLeft + boxWidth - img.widthPt;
        curPage.drawImage(img.embedded, {
          x: imgX,
          y: cursorY - img.heightPt,
          width: img.widthPt,
          height: img.heightPt,
        });
        cursorY -= img.heightPt + 6;
        continue;
      }

      const lineHeight = Math.max(10, ln.maxFontSizePt * pModel.lineMult);
      if (allowPageBreak && cursorY - lineHeight < marginBottom) {
        startNewPage();
      }

      const baselineY = cursorY - ln.maxFontSizePt * 0.86;
      if (ln.tokens.length > 0) {
        const lineIndent =
          pModel.leftIndent + (ln.isFirstLine ? Math.max(0, pModel.firstLineIndent) : 0);
        let drawX = boxLeft + lineIndent;
        let extraSpacePerBlank = 0;

        if (pModel.align === "center") {
          drawX = boxLeft + lineIndent + Math.max(0, (ln.availWidthPt - ln.widthPt) / 2);
        } else if (pModel.align === "right") {
          drawX = boxLeft + lineIndent + Math.max(0, ln.availWidthPt - ln.widthPt);
        } else if (pModel.align === "both" && !ln.isLastInPara) {
          const blanks = ln.tokens.filter((t) => t.isSpace).length;
          const slack = ln.availWidthPt - ln.widthPt;
          if (blanks > 0 && slack > 0 && slack < ln.availWidthPt * 0.35) {
            extraSpacePerBlank = slack / blanks;
          }
        }

        for (const tok of ln.tokens) {
          if (tok.isSpace) {
            drawX += tok.widthPt + extraSpacePerBlank;
            continue;
          }

          const yOff =
            tok.vertAlign === "superscript"
              ? ln.maxFontSizePt * 0.34
              : tok.vertAlign === "subscript"
              ? -ln.maxFontSizePt * 0.16
              : 0;
          const c = hexToRgbUnit(tok.color);

          if (tok.winAnsiOk) {
            curPage.drawText(tok.text, {
              x: drawX,
              y: baselineY + yOff,
              size: tok.fontSizePt,
              font: tok.pdfFont,
              color: rgb(c.r, c.g, c.b),
            });
          } else {
            const sprite = await renderUnicodeTokenPng(
              pdfDoc,
              tok.text,
              tok.fontSizePt,
              tok.fontFamily,
              tok.bold,
              tok.italic,
              tok.color
            );
            curPage.drawImage(sprite.embedded, {
              x: drawX,
              y: baselineY + yOff - sprite.descentPt,
              width: sprite.boxWidthPt,
              height: sprite.boxHeightPt,
            });
          }

          if (tok.underline) {
            curPage.drawLine({
              start: { x: drawX, y: baselineY - 1.5 },
              end: { x: drawX + tok.widthPt, y: baselineY - 1.5 },
              thickness: Math.max(0.6, tok.fontSizePt * 0.06),
              color: rgb(c.r, c.g, c.b),
            });
          }

          drawX += tok.widthPt;
        }
      }

      cursorY -= lineHeight;
    }

    if (pModel.hasBottomBorder) {
      curPage.drawLine({
        start: { x: boxLeft + pModel.leftIndent, y: cursorY + 2 },
        end: { x: boxLeft + boxWidth - pModel.rightIndent, y: cursorY + 2 },
        thickness: 0.75,
        color: rgb(0.15, 0.15, 0.15),
      });
      cursorY -= 3;
    }

    cursorY -= pModel.spaceAfter;
  }

  async function renderTable(tblEl) {
    const contentW = pageW - marginLeft - marginRight;
    const gridCols = xmlChildren(xmlChild(tblEl, "tblGrid"), "gridCol").map(
      (c) => Number(xmlAttr(c, "w") || 0) / 20
    );
    const rows = xmlChildren(tblEl, "tr");
    if (!rows.length) return;

    const maxCols = Math.max(
      gridCols.length,
      ...rows.map((r) => xmlChildren(r, "tc").length)
    );
    if (maxCols === 0) return;

    let colWidths =
      gridCols.length === maxCols && gridCols.every((w) => w > 4)
        ? gridCols
        : Array(maxCols).fill(contentW / maxCols);
    const sumW = colWidths.reduce((a, b) => a + b, 0);
    if (sumW > 0) {
      colWidths = colWidths.map((w) => (w / sumW) * contentW);
    }

    const padX = 5;
    const padY = 4;

    for (const tr of rows) {
      const tcs = xmlChildren(tr, "tc");
      const cellModels = [];
      let colCursor = 0;
      let rowHeight = 18;

      for (const tc of tcs) {
        const tcPr = xmlChild(tc, "tcPr");
        const span = Math.max(
          1,
          Number(xmlAttr(xmlChild(tcPr, "gridSpan"), "val") || 1)
        );
        const cellW = colWidths
          .slice(colCursor, colCursor + span)
          .reduce((a, b) => a + b, 0) || contentW / maxCols;
        const fillAttr = xmlAttr(xmlChild(tcPr, "shd"), "fill");
        const bgHex =
          fillAttr && fillAttr !== "auto" && fillAttr.toLowerCase() !== "ffffff"
            ? `#${fillAttr}`
            : null;

        const paras = [];
        let cellH = padY * 2;
        for (const pEl of xmlChildren(tc, "p")) {
          const pm = await extractParagraphModel(pEl);
          pm.spaceBefore = 0;
          pm.spaceAfter = 2;
          const pLines = await layoutParagraphLines(pm, 0, Math.max(24, cellW - padX * 2));
          const pH =
            pLines.reduce(
              (acc, l) => acc + Math.max(10, (l.maxFontSizePt || 10) * pm.lineMult),
              0
            ) + 2;
          cellH += pH;
          paras.push(pm);
        }
        rowHeight = Math.max(rowHeight, cellH);
        cellModels.push({ colStart: colCursor, cellW, bgHex, paras });
        colCursor += span;
      }

      if (cursorY - rowHeight < marginBottom) {
        startNewPage();
      }

      const rowTopY = cursorY;
      let xCursor = marginLeft;
      for (const cm of cellModels) {
        if (cm.bgHex) {
          const bg = hexToRgbUnit(cm.bgHex);
          curPage.drawRectangle({
            x: xCursor,
            y: rowTopY - rowHeight,
            width: cm.cellW,
            height: rowHeight,
            color: rgb(bg.r, bg.g, bg.b),
          });
        }
        curPage.drawRectangle({
          x: xCursor,
          y: rowTopY - rowHeight,
          width: cm.cellW,
          height: rowHeight,
          borderColor: rgb(0.75, 0.78, 0.82),
          borderWidth: 0.6,
        });

        cursorY = rowTopY - padY;
        for (const pm of cm.paras) {
          await renderParagraph(pm, {
            boxLeft: xCursor + padX,
            boxWidth: Math.max(24, cm.cellW - padX * 2),
            allowPageBreak: false,
          });
        }
        xCursor += cm.cellW;
      }
      cursorY = rowTopY - rowHeight;
    }
    cursorY -= 8;
  }

  onProgress?.("Typesetting Word paragraphs, tables, and media into vector PDF...");
  const bodyEl = docXml.getElementsByTagNameNS("*", "body")[0];
  if (bodyEl) {
    const children = xmlChildren(bodyEl);
    for (let idx = 0; idx < children.length; idx++) {
      const node = children[idx];
      if (node.localName === "p") {
        const pm = await extractParagraphModel(node);
        await renderParagraph(pm);
      } else if (node.localName === "tbl") {
        await renderTable(node);
      }
    }
  }

  return await pdfDoc.save();
}

function decodeHtmlEntitiesLinear(text) {
  return String(text || "").replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    const lower = ent.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos" || lower === "#39") return "'";
    if (lower === "nbsp") return " ";
    if (lower.startsWith("#x")) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (lower.startsWith("#")) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return full;
  });
}

/**
 * Pure linear O(n) HTML-to-text extractor (never invokes DOMParser("text/html") or innerHTML,
 * avoiding DOM-XSS sinks and polynomial regex backtracking on untrusted files).
 */
function extractPlainTextFromHtmlSource(html) {
  const src = String(html || "");
  const len = src.length;
  const out = [];
  const skipTags = new Set(["script", "style", "head", "noscript", "template"]);
  const blockTags = new Set([
    "br", "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6",
    "section", "article", "header", "footer", "blockquote", "pre", "hr",
  ]);

  let i = 0;
  let skippingUntil = null;

  while (i < len) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      if (!skippingUntil) out.push(src.slice(i));
      break;
    }
    if (!skippingUntil && lt > i) {
      out.push(src.slice(i, lt));
    }

    // HTML comment <!-- ... -->
    if (src.startsWith("<!--", lt)) {
      const endComment = src.indexOf("-->", lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    const gt = src.indexOf(">", lt + 1);
    if (gt === -1) break;

    const rawTag = src.slice(lt + 1, gt).trim();
    const isClosing = rawTag.startsWith("/");
    const namePart = (isClosing ? rawTag.slice(1) : rawTag)
      .trim()
      .split(/[\s/>]/)[0]
      .toLowerCase();

    if (skippingUntil) {
      if (isClosing && namePart === skippingUntil) {
        skippingUntil = null;
      }
    } else if (!isClosing && skipTags.has(namePart) && !rawTag.endsWith("/")) {
      skippingUntil = namePart;
    } else if (blockTags.has(namePart)) {
      out.push("\n");
    }

    i = gt + 1;
  }

  return decodeHtmlEntitiesLinear(out.join(""))
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function convertPlainTextOrHtmlToPdf(file, { onProgress } = {}) {
  if (!window.PDFLib) throw new Error("Local pdf-lib is required.");
  onProgress?.(`Converting "${file.name}" to PDF...`);
  let rawText = await file.text();
  if (/\.html?$/i.test(file.name || "")) {
    rawText = extractPlainTextFromHtmlSource(rawText) || rawText;
  }

  // Build minimal synthetic .docx archive in memory and render through convertDocxToPdf
  const escapeXml = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const pXml = rawText
    .split(/\r?\n/)
    .map((line) => {
      const mdH1 = line.match(/^#\s+(.+)/);
      const mdH2 = line.match(/^##\s+(.+)/);
      const text = mdH1 ? mdH1[1] : mdH2 ? mdH2[1] : line;
      const sz = mdH1 ? 34 : mdH2 ? 26 : 22;
      const bTag = mdH1 || mdH2 ? "<w:b/>" : "";
      return `<w:p><w:r><w:rPr>${bTag}<w:sz w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${escapeXml(
        text
      )}</w:t></w:r></w:p>`;
    })
    .join("");

  const docXmlStr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${pXml}</w:body></w:document>`;
  const fakeDocx = await createZipArchive([{ name: "word/document.xml", data: docXmlStr }]);
  return await convertDocxToPdf(new File([fakeDocx], "converted.docx"), { onProgress });
}

// ---------------------------------------------------------------------------
// 4. PDF -> Word (.docx Real OpenXML Generator) & PDF -> Images (.png/.jpg/.zip)
// ---------------------------------------------------------------------------

function xmlEsc(str) {
  return String(str || "")
    // Strip control characters illegal in XML 1.0
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function renderEditedPdfPagesWithPdfJs(editedBytes, pageIndices, scale = 2, format = "png", onProgress = null) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:400px;height:400px;visibility:hidden;pointer-events:none;";
  document.body.appendChild(host);
  const tmpCore = new PdfCanvas(host, {
    workerSrc: VENDOR_PATHS.workerSrc,
    initialZoom: 1,
  });

  const outputs = [];
  try {
    await tmpCore.load(editedBytes, { fileName: "render.pdf" });
    const pdfJsDoc = tmpCore.pdf;
    const targets =
      pageIndices && pageIndices.length
        ? pageIndices
        : Array.from({ length: pdfJsDoc.numPages }, (_, i) => i);

    for (let k = 0; k < targets.length; k++) {
      const pIdx = targets[k];
      onProgress?.(`Rendering page ${k + 1} of ${targets.length}...`);
      const page = await pdfJsDoc.getPage(pIdx + 1);
      const unscaled = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;

      const mime = format === "jpg" ? "image/jpeg" : "image/png";
      const blob = await new Promise((res) =>
        canvas.toBlob(res, mime, format === "jpg" ? 0.92 : undefined)
      );
      outputs.push({
        pageIndex: pIdx,
        bytes: new Uint8Array(await blob.arrayBuffer()),
        pixelWidth: canvas.width,
        pixelHeight: canvas.height,
        ptWidth: unscaled.width,
        ptHeight: unscaled.height,
        ext: format === "jpg" ? "jpg" : "png",
      });
    }
  } finally {
    try {
      tmpCore.destroy();
    } catch {}
    host.remove();
  }
  return outputs;
}

export async function convertPdfToImages(
  core,
  {
    format = "png",
    scale = 2,
    scope = "all",
    currentPageIndex = 0,
    formFields = [],
    formValues = {},
    fileName = "document.pdf",
    onProgress,
  } = {}
) {
  onProgress?.("Preparing edited PDF pages...");
  const { bytes: editedBytes } = await exportHybridPdf(core, {
    formFields,
    formValues,
    flattenForms: true,
  });

  const totalPages = core.getState().pageCount || 1;
  const indices =
    scope === "current"
      ? [Math.min(totalPages - 1, Math.max(0, currentPageIndex))]
      : Array.from({ length: totalPages }, (_, i) => i);

  const rendered = await renderEditedPdfPagesWithPdfJs(
    editedBytes,
    indices,
    scale,
    format,
    onProgress
  );

  const baseName = String(fileName || "document.pdf").replace(/\.pdf$/i, "");
  if (rendered.length === 1) {
    const only = rendered[0];
    return {
      isZip: false,
      bytes: only.bytes,
      downloadName: `${baseName}_page${only.pageIndex + 1}.${only.ext}`,
      mimeType: format === "jpg" ? "image/jpeg" : "image/png",
      pageCount: 1,
    };
  }

  onProgress?.(`Bundling ${rendered.length} page images into ZIP archive...`);
  const zipEntries = rendered.map((r) => ({
    name: `${baseName}_page${String(r.pageIndex + 1).padStart(2, "0")}.${r.ext}`,
    data: r.bytes,
    compress: false, // PNG/JPG are already compressed
  }));
  const zipBytes = await createZipArchive(zipEntries);
  return {
    isZip: true,
    bytes: zipBytes,
    downloadName: `${baseName}_${format}_images.zip`,
    mimeType: "application/zip",
    pageCount: rendered.length,
  };
}

export async function convertPdfToDocx(
  core,
  {
    mode = "editable", // "editable" (structured paragraphs + auto-image for scanned pages) | "visual" (exact page images)
    formFields = [],
    formValues = {},
    fileName = "document.pdf",
    onProgress,
  } = {}
) {
  onProgress?.("Extracting text structure and styles from PDF...");
  const { bytes: editedBytes } = await exportHybridPdf(core, {
    formFields,
    formValues,
    flattenForms: true,
  });

  const pagesMeta = core.getPages();
  const pageCount = pagesMeta.length;
  const mediaEntries = [];
  const relEntries = [];
  const bodyXmlParts = [];
  let relSeq = 1;

  let engine = null;
  if (mode === "editable") {
    try {
      engine = await PdfiumTextEngine.create(
        VENDOR_PATHS.pdfiumWasmUrl,
        editedBytes,
        VENDOR_PATHS.fontAssetsUrl
      );
    } catch {
      engine = null;
    }
  }

  try {
    const pagesNeedingRaster = [];
    const runsPerPage = new Map();
    const underlinesPerPage = new Map();

    for (let pIdx = 0; pIdx < pageCount; pIdx++) {
      if (mode === "visual" || !engine) {
        pagesNeedingRaster.push(pIdx);
        continue;
      }
      const pMeta = pagesMeta[pIdx];
      const runs = engine.readPage(pIdx, pMeta.rotation || 0).filter((r) => r.text && r.text.trim());
      if (runs.length === 0) {
        // Scanned or image-only page: embed high-DPI page visual automatically!
        pagesNeedingRaster.push(pIdx);
      } else {
        runsPerPage.set(pIdx, runs);
        const pagePtr = engine.page(pIdx);
        const box = engine.box(pIdx);
        const uRects = [];
        if (pagePtr && box) {
          const objCount = engine.m.FPDFPage_CountObjects(pagePtr);
          for (let k = 0; k < objCount; k++) {
            const oPtr = engine.m.FPDFPage_GetObject(pagePtr, k);
            if (engine.m.FPDFPageObj_GetType(oPtr) !== 2) continue;
            const b = engine.objectBounds(oPtr);
            if (!b) continue;
            if (b.right - b.left >= 18 && b.top - b.bottom <= 4.5) {
              uRects.push({
                left: b.left - box.left,
                right: b.right - box.left,
                y: box.top - b.top,
              });
            }
          }
        }
        underlinesPerPage.set(pIdx, uRects);
      }
    }

    const rasterMap = new Map();
    if (pagesNeedingRaster.length > 0) {
      const imgs = await renderEditedPdfPagesWithPdfJs(
        editedBytes,
        pagesNeedingRaster,
        2.1,
        "png",
        onProgress
      );
      for (const im of imgs) rasterMap.set(im.pageIndex, im);
    }

    for (let pIdx = 0; pIdx < pageCount; pIdx++) {
      const pMeta = pagesMeta[pIdx];
      const pw = pMeta.width || 595.28;
      const ph = pMeta.height || 841.89;

      if (pIdx > 0) {
        bodyXmlParts.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
      }

      // Case A: Scanned page or Exact Visual Layout mode -> full-width embedded PNG in Word
      if (rasterMap.has(pIdx)) {
        const im = rasterMap.get(pIdx);
        const rId = `rId${relSeq++}`;
        const mediaName = `page_${pIdx + 1}.png`;
        mediaEntries.push({ name: `word/media/${mediaName}`, data: im.bytes, compress: false });
        relEntries.push({
          id: rId,
          type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
          target: `media/${mediaName}`,
        });

        const usableW = Math.max(200, pw - 72);
        const usableH = usableW * (im.ptHeight / Math.max(1, im.ptWidth));
        const cx = Math.round(usableW * 12700);
        const cy = Math.round(usableH * 12700);

        bodyXmlParts.push(`
<w:p>
  <w:pPr><w:jc w:val="center"/></w:pPr>
  <w:r>
    <w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
        <wp:extent cx="${cx}" cy="${cy}"/>
        <wp:docPr id="${pIdx + 1}" name="Page ${pIdx + 1}"/>
        <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:nvPicPr><pic:cNvPr id="${pIdx + 1}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr>
              <pic:blipFill><a:blip r:embed="${rId}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
              <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing>
  </w:r>
</w:p>`);
        continue;
      }

      // Case B: Structured Editable Word Paragraphs & Inline Runs
      const runs = runsPerPage.get(pIdx) || [];
      const uRects = underlinesPerPage.get(pIdx) || [];

      // Group runs into visual lines (including superscripts)
      const sorted = [...runs].sort((a, b) =>
        Math.abs(a.y + a.h * 0.5 - (b.y + b.h * 0.5)) > 3.2
          ? a.y + a.h * 0.5 - (b.y + b.h * 0.5)
          : a.x - b.x
      );

      const vLines = [];
      for (const r of sorted) {
        const cy = r.y + r.h * 0.5;
        let target = null;
        for (let i = vLines.length - 1; i >= Math.max(0, vLines.length - 3); i--) {
          const L = vLines[i];
          const refFs = Math.max(L.maxFs, r.fontSize || 11);
          if (Math.abs(cy - L.centerY) <= refFs * 0.62) {
            target = L;
            break;
          }
        }
        if (target) {
          target.runs.push(r);
          if (r.fontSize >= target.maxFs - 0.5) {
            target.maxFs = Math.max(target.maxFs, r.fontSize);
            target.top = Math.min(target.top, r.y);
            target.bottom = Math.max(target.bottom, r.y + r.h);
            target.centerY = (target.top + target.bottom) * 0.5;
          }
        } else {
          vLines.push({
            runs: [r],
            maxFs: r.fontSize || 11,
            top: r.y,
            bottom: r.y + r.h,
            centerY: cy,
          });
        }
      }

      for (const L of vLines) {
        L.runs.sort((a, b) => a.x - b.x);
        L.left = L.runs[0].x;
        L.right = Math.max(...L.runs.map((r) => r.x + r.w));
        L.width = L.right - L.left;
        L.hasTabJump = L.runs.some(
          (r, idx) => idx > 0 && r.x - (L.runs[idx - 1].x + L.runs[idx - 1].w) > L.maxFs * 2.0
        );
        L.underlined = uRects.some(
          (u) =>
            Math.abs(u.left - L.left) <= 10 &&
            Math.abs(u.right - L.right) <= 16 &&
            Math.abs(u.y - L.bottom) <= L.maxFs * 0.8
        );
      }

      const pageLeft = Math.max(36, Math.min(...vLines.map((l) => l.left), 72));
      const pageRight = Math.min(pw - 36, Math.max(...vLines.map((l) => l.right), pw - 72));
      const bodyW = Math.max(120, pageRight - pageLeft);

      // Cluster justified right edge
      const wideLines = vLines.filter((l) => l.width >= bodyW * 0.78);
      const justifiedLinesCount = wideLines.filter(
        (l) => Math.abs(l.right - pageRight) <= 5
      ).length;
      const pageIsJustified = justifiedLinesCount >= 2;

      // Group consecutive wrapped body lines into natural Word paragraphs!
      const paragraphs = [];
      for (let i = 0; i < vLines.length; i++) {
        const L = vLines[i];
        const firstText = L.runs.map((r) => r.text).join(" ").trim();
        const isBullet = /^([•●▪◦‣–*-]|\(?\d+[.)]|[A-Z]\.)\s/u.test(firstText);
        const isCentered =
          !L.hasTabJump &&
          L.width < bodyW * 0.82 &&
          Math.abs((L.left + L.right) * 0.5 - pw * 0.5) <= 24;

        const prevPara = paragraphs[paragraphs.length - 1];
        if (prevPara) {
          const prevL = prevPara.lines[prevPara.lines.length - 1];
          const vGap = L.top - prevL.bottom;
          const sameSize = Math.abs(L.maxFs - prevL.maxFs) <= 0.75;
          const sameBold = Boolean(L.runs[0].bold) === Boolean(prevL.runs[0].bold);
          const prevReachedRight = prevL.right >= pageRight - prevL.maxFs * 4.2;
          const normalLeading = vGap >= -3 && vGap <= prevL.maxFs * 0.95;

          const canMerge =
            !isBullet &&
            !isCentered &&
            !prevPara.isCentered &&
            !L.hasTabJump &&
            !prevL.hasTabJump &&
            !L.underlined &&
            !prevL.underlined &&
            sameSize &&
            sameBold &&
            prevReachedRight &&
            normalLeading &&
            Math.abs(L.left - pageLeft) <= 12;

          if (canMerge) {
            prevPara.lines.push(L);
            continue;
          }
        }

        const prevBottom = i > 0 ? vLines[i - 1].bottom : pageLeft;
        const gapBeforePt = i > 0 ? Math.max(0, L.top - prevBottom) : 0;
        paragraphs.push({
          lines: [L],
          isCentered,
          isJustified: pageIsJustified && !isCentered && !L.hasTabJump && L.width >= bodyW * 0.78,
          gapBeforePt,
        });
      }

      for (const para of paragraphs) {
        const firstL = para.lines[0];
        const jc = para.isCentered
          ? "center"
          : para.isJustified || para.lines.length > 1
          ? pageIsJustified
            ? "both"
            : "left"
          : "left";

        const beforeTwips = Math.min(480, Math.round(Math.max(0, para.gapBeforePt - 2) * 20));
        const leftIndentTwips =
          !para.isCentered && firstL.left > pageLeft + 8
            ? Math.round((firstL.left - pageLeft) * 20)
            : 0;
        const rightTabTwips = Math.round(bodyW * 20);

        let pPrXml = `<w:pPr><w:jc w:val="${jc}"/>`;
        if (firstL.hasTabJump) {
          pPrXml += `<w:tabs><w:tab w:val="right" w:pos="${rightTabTwips}"/></w:tabs>`;
        }
        pPrXml += `<w:spacing w:before="${beforeTwips}" w:after="60" w:line="268" w:lineRule="auto"/>`;
        if (leftIndentTwips > 0) {
          pPrXml +=
            para.lines.length > 1
              ? `<w:ind w:firstLine="${leftIndentTwips}"/>`
              : `<w:ind w:left="${leftIndentTwips}"/>`;
        }
        pPrXml += `</w:pPr>`;

        const runXmlParts = [];
        para.lines.forEach((L, lIdx) => {
          L.runs.forEach((r, rIdx) => {
            // Insert space between wrapped lines or separated runs
            let prefix = "";
            if (rIdx === 0 && lIdx > 0) {
              const prevLineLast = para.lines[lIdx - 1].runs.slice(-1)[0]?.text || "";
              const noSpaceJoin = /[-–—\u2E80-\u9FFF]$/u.test(prevLineLast);
              if (!noSpaceJoin) prefix = " ";
            } else if (rIdx > 0) {
              const prevR = L.runs[rIdx - 1];
              const gap = r.x - (prevR.x + prevR.w);
              if (gap > L.maxFs * 2.0) {
                runXmlParts.push(`<w:r><w:tab/></w:r>`);
              } else if (gap >= Math.min(prevR.fontSize, r.fontSize) * 0.16 && !/\s$/.test(prevR.text) && !/^\s/.test(r.text)) {
                prefix = " ";
              }
            }

            const isSuper =
              r.fontSize < L.maxFs - 1.5 && r.y + r.h * 0.5 < L.centerY - L.maxFs * 0.12;
            const halfPts = Math.max(10, Math.round((isSuper ? L.maxFs : r.fontSize || 11) * 2));
            const wFont =
              r.fontFamily === "times"
                ? "Times New Roman"
                : r.fontFamily === "courier"
                ? "Courier New"
                : "Arial";
            const colHex = String(r.color || "#000000").replace("#", "").toUpperCase();

            let rPr = `<w:rPr><w:rFonts w:ascii="${wFont}" w:hAnsi="${wFont}"/>`;
            if (r.bold) rPr += `<w:b/>`;
            if (r.italic) rPr += `<w:i/>`;
            if (L.underlined) rPr += `<w:u w:val="single"/>`;
            if (isSuper) rPr += `<w:vertAlign w:val="superscript"/>`;
            if (colHex && colHex !== "000000") rPr += `<w:color w:val="${colHex}"/>`;
            rPr += `<w:sz w:val="${halfPts}"/><w:szCs w:val="${halfPts}"/></w:rPr>`;

            runXmlParts.push(
              `<w:r>${rPr}<w:t xml:space="preserve">${xmlEsc(prefix + r.text)}</w:t></w:r>`
            );
          });
        });

        bodyXmlParts.push(`<w:p>${pPrXml}${runXmlParts.join("")}</w:p>`);
      }
    }
  } finally {
    engine?.destroy();
  }

  // Build section properties matching first PDF page dimensions
  const p0 = pagesMeta[0] || { width: 595.28, height: 841.89 };
  const wTwips = Math.round((p0.width || 595.28) * 20);
  const hTwips = Math.round((p0.height || 841.89) * 20);
  const sectXml = `<w:sectPr><w:pgSz w:w="${wTwips}" w:h="${hTwips}"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsItems = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    ...relEntries.map(
      (r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"/>`
    ),
  ].join("\n  ");

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${docRelsItems}
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Microsoft YaHei"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="268" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyXmlParts.join("\n")}
    ${sectXml}
  </w:body>
</w:document>`;

  onProgress?.("Packaging Word (.docx) archive...");
  const docxBytes = await createZipArchive([
    { name: "[Content_Types].xml", data: contentTypesXml },
    { name: "_rels/.rels", data: rootRelsXml },
    { name: "word/_rels/document.xml.rels", data: docRelsXml },
    { name: "word/styles.xml", data: stylesXml },
    { name: "word/document.xml", data: documentXml },
    ...mediaEntries,
  ]);

  const baseName = String(fileName || "document.pdf").replace(/\.pdf$/i, "");
  return {
    bytes: docxBytes,
    downloadName: `${baseName}.docx`,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
}

/**
 * Universal helper to convert an uploaded Word (.docx/.txt/.md/.html) or Image(s)
 * directly into PDF bytes so VerbalPDF can open or download them immediately.
 */
export async function convertIncomingFilesToPdf(files, options = {}) {
  const list = Array.from(files || []);
  if (!list.length) throw new Error("No files selected.");

  const first = list[0];
  const extMatch = (f) => String(f.name || "").toLowerCase();

  // If all files are images -> batch into multi-page PDF
  const allImages = list.every(
    (f) =>
      /^image\//i.test(f.type || "") ||
      /\.(png|jpe?g|webp|bmp|gif|svg)$/.test(extMatch(f))
  );
  if (allImages) {
    const pdfBytes = await convertImagesToPdf(list, options);
    const outName =
      list.length === 1
        ? first.name.replace(/\.[^.]+$/, ".pdf")
        : `${first.name.replace(/\.[^.]+$/, "")}_and_${list.length - 1}_more.pdf`;
    return { bytes: pdfBytes, fileName: outName, sourceKind: "images" };
  }

  if (/\.docx$/.test(extMatch(first))) {
    const pdfBytes = await convertDocxToPdf(first, options);
    return {
      bytes: pdfBytes,
      fileName: first.name.replace(/\.docx$/i, ".pdf"),
      sourceKind: "docx",
    };
  }

  if (/\.(txt|md|markdown|html?)$/.test(extMatch(first))) {
    const pdfBytes = await convertPlainTextOrHtmlToPdf(first, options);
    return {
      bytes: pdfBytes,
      fileName: first.name.replace(/\.[^.]+$/, ".pdf"),
      sourceKind: "text",
    };
  }

  if (/\.doc$/.test(extMatch(first))) {
    throw new Error(
      'Legacy binary ".doc" (Word 97-2003) detected. Please re-save it as ".docx" in Word/WPS first, then convert offline here.'
    );
  }

  throw new Error(`Unsupported file format "${first.name}". Supported: PDF, DOCX, PNG, JPG, WEBP, BMP, SVG, TXT, MD, HTML.`);
}
