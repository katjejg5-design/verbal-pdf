import {
  PdfiumTextEngine,
  displayRectToPdf,
  displayToPdf,
} from "../vendor/original-edit/core.bundle.js";

export const VENDOR_PATHS = {
  workerSrc: "./vendor/original-edit/pdf.worker.min.js",
  pdfiumWasmUrl: "./vendor/original-edit/pdfium.wasm",
  fontAssetsUrl: "./vendor/original-edit/fonts/",
};

const WINANSI_EXTRA_CODEPOINTS = new Set([
  0x0152, 0x0153, 0x0160, 0x0161, 0x0178, 0x017d, 0x017e, 0x0192, 0x02c6, 0x02dc,
  0x2013, 0x2014, 0x2018, 0x2019, 0x201a, 0x201c, 0x201d, 0x201e, 0x2020, 0x2021,
  0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122,
]);

function isWinAnsiCodePoint(cp) {
  return (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff) || WINANSI_EXTRA_CODEPOINTS.has(cp);
}

function sanitizeForWinAnsi(str) {
  return String(str || "")
    .replace(/\u2103/g, "\u00B0C")
    .replace(/\u2109/g, "\u00B0F")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/—/g, "--")
    .replace(/–/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "*")
    .replace(/✓/g, "v")
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, "?");
}

function normalizeCjkUnits(str) {
  return String(str || "")
    .replace(/\u2103/g, "\u00B0C") // ℃ -> °C
    .replace(/\u2109/g, "\u00B0F"); // ℉ -> °F
}

function cleanPdfText(str) {
  return String(str || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u0000/g, "");
}

function hexToRgb255(hex) {
  const m = String(hex || "").match(/^#?([0-9a-f]{6})$/i);
  if (!m?.[1]) return { r: 0, g: 0, b: 0 };
  return {
    r: parseInt(m[1].slice(0, 2), 16),
    g: parseInt(m[1].slice(2, 4), 16),
    b: parseInt(m[1].slice(4, 6), 16),
  };
}

function hexToRgb01(hex) {
  const clean = (hex || "#000000").replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0");
  const n = parseInt(full, 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

let measureCanvasCtx = null;
function estimateTextWidth(text, fontSize = 10, fontFamily = "helvetica", bold = false, italic = false) {
  if (!measureCanvasCtx && typeof document !== "undefined") {
    measureCanvasCtx = document.createElement("canvas").getContext("2d");
  }
  if (!measureCanvasCtx) return (text || "").length * fontSize * 0.52;
  const family =
    fontFamily === "times"
      ? '"Times New Roman", Times, serif'
      : fontFamily === "courier"
      ? '"Courier New", Courier, monospace'
      : "Arial, Helvetica, sans-serif";
  measureCanvasCtx.font = `${italic ? "italic " : ""}${bold ? "700 " : ""}${fontSize}px ${family}`;
  return measureCanvasCtx.measureText(text || "").width;
}

function cleanEditedLineText(newText, replace) {
  if (replace !== "") return newText;
  return newText
    .replace(/\s*\|\s*\|\s*/g, " | ")
    .replace(/^\s*\|\s*|\s*\|\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function isDarkInk(hex) {
  const clean = (hex || "#000000").replace("#", "");
  if (clean.length !== 6) return true;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return r <= 75 && g <= 75 && b <= 75;
}

function resolveRunStyle(run, edit) {
  return {
    fontFamily: edit.fontFamilyOverride ?? run.fontFamily,
    fontFamilyOverride: edit.fontFamilyOverride,
    bold: edit.boldOverride ?? run.bold,
    italic: edit.italicOverride ?? run.italic,
    fontSize: edit.fontSizeOverride ?? run.fontSize,
    color: edit.colorOverride ?? run.color,
  };
}

function standardPdfFontName(style) {
  if (style.fontFamily === "times") {
    return style.bold && style.italic
      ? "Times-BoldItalic"
      : style.bold
      ? "Times-Bold"
      : style.italic
      ? "Times-Italic"
      : "Times-Roman";
  }
  if (style.fontFamily === "courier") {
    return style.bold && style.italic
      ? "Courier-BoldOblique"
      : style.bold
      ? "Courier-Bold"
      : style.italic
      ? "Courier-Oblique"
      : "Courier";
  }
  return style.bold && style.italic
    ? "Helvetica-BoldOblique"
    : style.bold
    ? "Helvetica-Bold"
    : style.italic
    ? "Helvetica-Oblique"
    : "Helvetica";
}

function isCollapsedBounds(bounds, text, fontSize) {
  const nonWs = String(text || "").replace(/\s+/gu, "").length;
  if (nonWs === 0 || fontSize <= 0) return false;
  return bounds.right - bounds.left < nonWs * fontSize * 0.14;
}

/**
 * Parses TrueType / OpenType `sfnt` Unicode `cmap` (Format 12 & Format 4)
 * to deterministically check whether a subsetted embedded PDF font has real
 * non-`.notdef` glyphs (glyphId > 0) for newly added characters.
 */
function parseTrueTypeUnicodeCmap(bytes) {
  if (!bytes || bytes.byteLength < 16) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sfntVersion = view.getUint32(0, false);
  // TrueType (0x00010000 / 'true') or OpenType ('OTTO')
  if (sfntVersion !== 0x00010000 && sfntVersion !== 0x4f54544f && sfntVersion !== 0x74727565) {
    return null;
  }
  const numTables = view.getUint16(4, false);
  if (12 + numTables * 16 > bytes.byteLength) return null;

  let cmapOffset = 0;
  let cmapLength = 0;
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    const tag = String.fromCharCode(
      bytes[rec],
      bytes[rec + 1],
      bytes[rec + 2],
      bytes[rec + 3]
    );
    if (tag === "cmap") {
      cmapOffset = view.getUint32(rec + 8, false);
      cmapLength = view.getUint32(rec + 12, false);
      break;
    }
  }
  if (!cmapOffset || cmapOffset + 4 > bytes.byteLength || cmapLength < 4) return null;

  const subCount = view.getUint16(cmapOffset + 2, false);
  if (cmapOffset + 4 + subCount * 8 > bytes.byteLength) return null;

  const candidates = [];
  for (let i = 0; i < subCount; i++) {
    const rec = cmapOffset + 4 + i * 8;
    const platformID = view.getUint16(rec, false);
    const encodingID = view.getUint16(rec + 2, false);
    const relOff = view.getUint32(rec + 4, false);
    const subOff = cmapOffset + relOff;
    if (subOff + 6 > bytes.byteLength) continue;
    const format = view.getUint16(subOff, false);

    let priority = 0;
    if (format === 12 && ((platformID === 3 && encodingID === 10) || platformID === 0)) {
      priority = 4;
    } else if (format === 4 && ((platformID === 3 && encodingID === 1) || platformID === 0)) {
      priority = 3;
    } else if (format === 4 && platformID === 3 && encodingID === 0) {
      priority = 1;
    }
    if (priority > 0) {
      candidates.push({ subOff, format, priority });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  const chosen = candidates[0];

  if (chosen.format === 12) {
    const subOff = chosen.subOff;
    if (subOff + 16 > bytes.byteLength) return null;
    const numGroups = view.getUint32(subOff + 12, false);
    if (subOff + 16 + numGroups * 12 > bytes.byteLength) return null;
    return (cp) => {
      let lo = 0;
      let hi = numGroups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const gOff = subOff + 16 + mid * 12;
        const start = view.getUint32(gOff, false);
        const end = view.getUint32(gOff + 4, false);
        if (cp < start) hi = mid - 1;
        else if (cp > end) lo = mid + 1;
        else return view.getUint32(gOff + 8, false) + (cp - start);
      }
      return 0;
    };
  }

  if (chosen.format === 4) {
    const subOff = chosen.subOff;
    if (subOff + 16 > bytes.byteLength) return null;
    const segCountX2 = view.getUint16(subOff + 6, false);
    const segCount = segCountX2 >>> 1;
    const endCodeBase = subOff + 14;
    const startCodeBase = endCodeBase + segCountX2 + 2;
    const idDeltaBase = startCodeBase + segCountX2;
    const idRangeOffsetBase = idDeltaBase + segCountX2;
    if (idRangeOffsetBase + segCountX2 > bytes.byteLength) return null;

    return (cp) => {
      if (cp > 0xffff) return 0;
      for (let i = 0; i < segCount; i++) {
        const endCode = view.getUint16(endCodeBase + i * 2, false);
        if (cp > endCode) continue;
        const startCode = view.getUint16(startCodeBase + i * 2, false);
        if (cp < startCode) return 0;
        const idDelta = view.getInt16(idDeltaBase + i * 2, false);
        const idRangeOffsetPos = idRangeOffsetBase + i * 2;
        const idRangeOffset = view.getUint16(idRangeOffsetPos, false);
        if (idRangeOffset === 0) {
          return (cp + idDelta) & 0xffff;
        }
        const glyphAddr = idRangeOffsetPos + idRangeOffset + (cp - startCode) * 2;
        if (glyphAddr + 2 > bytes.byteLength) return 0;
        const g = view.getUint16(glyphAddr, false);
        return g === 0 ? 0 : (g + idDelta) & 0xffff;
      }
      return 0;
    };
  }

  return null;
}

function groupCharsIntoRuns(chars) {
  const runs = [];
  for (const t of chars) {
    let cur = runs[runs.length - 1];
    const breakRun =
      !cur ||
      Math.abs(cur.fontSize - t.fontSize) > 0.6 ||
      cur.fontFamily !== t.fontFamily ||
      cur.fontName !== t.fontName ||
      cur.bold !== t.bold ||
      cur.italic !== t.italic ||
      cur.color !== t.color ||
      Math.abs(cur.y + cur.h - (t.y + t.h)) > Math.max(2, t.fontSize * 0.35) ||
      t.x - (cur.x + cur.w) < -t.fontSize * 0.8 ||
      t.x - (cur.x + cur.w) > t.fontSize * 0.9;

    if (breakRun) {
      cur = {
        key: `${t.pageIndex}:${t.objPtr}:${Math.round(t.x * 10)}`,
        pageIndex: t.pageIndex,
        objPtr: t.objPtr,
        text: t.text,
        x: t.x,
        y: t.y,
        w: t.w,
        h: t.h,
        fontSize: t.fontSize,
        textFontSize: t.textFontSize,
        fontFamily: t.fontFamily,
        fontName: t.fontName,
        bold: t.bold,
        italic: t.italic,
        color: t.color,
        members: [],
      };
      runs.push(cur);
    } else {
      const gap = t.x - (cur.x + cur.w);
      const isPunctBeforeLetter = /[,;:]$/u.test(cur.text) && /^[A-Za-z]/u.test(t.text);
      const spaceThreshold = isPunctBeforeLetter ? t.fontSize * 0.065 : t.fontSize * 0.16;
      if (gap > spaceThreshold && !/\s$/.test(cur.text) && !/^\s/.test(t.text)) {
        cur.text += " ";
      }
      cur.text += t.text;
    }

    if (cur) {
      cur.w = Math.max(cur.w, t.x + t.w - cur.x);
      cur.h = Math.max(cur.h, t.y + t.h - cur.y);
      cur.y = Math.min(cur.y, t.y);
      if (t.objPtr && !cur.members.some((m) => m.objPtr === t.objPtr)) {
        cur.members.push(t);
      }
    }
  }
  return runs.filter((r) => r.members.length > 0);
}

/**
 * Upgrades PdfiumTextEngine.prototype so every PDFium text write across VerbalPDF:
 * 1) Computes vertical `fontSize` from `|mat.d|` (never corrupted by horizontal `mat.a` scaling).
 * 2) Reuses the PDF's own embedded font even when new characters/words are added,
 *    verifying glyph availability via TrueType `cmap` + per-character PDFium char boxes.
 * 3) Preserves exact vertical point size (eliminating `matchFontSize` +-30% height jumps)
 *    and resets horizontal aspect ratio cleanly when falling back.
 */
function installPdfiumFormatPreservingPatches() {
  const proto = PdfiumTextEngine?.prototype;
  if (!proto || proto._verbalPdfFormatPatched) return;
  proto._verbalPdfFormatPatched = true;

  proto.objectFontInfo = function patchedObjectFontInfo(objPtr) {
    const fontPtr = this.m.FPDFTextObj_GetFont(objPtr);
    let family = "";
    let base = "";
    let weight = 400;
    if (fontPtr) {
      family = this.fontName((buf, len) => this.m.FPDFFont_GetFamilyName(fontPtr, buf, len));
      base = this.fontName((buf, len) => this.m.FPDFFont_GetBaseFontName(fontPtr, buf, len));
      try {
        weight = this.m.FPDFFont_GetWeight(fontPtr);
      } catch {
        weight = 400;
      }
    }
    const combined = `${family} ${base}`.toLowerCase();
    const fontFamily =
      /courier|mono|consolas|menlo|fira\s*code|jetbrains|lucida\s*console|inconsolata|cmtt/i.test(combined)
        ? "courier"
        : /times|serif|georgia|cambria|garamond|palatino|century|minion|antiqua|baskerville|charter|merriweather|nimbusrom|cmr|stix|libertine/i.test(
            combined
          )
        ? "times"
        : "helvetica";
    return {
      fontPtr,
      fontFamily,
      fontName: base || family,
      bold: weight >= 600 || /bold|black|heavy|demi|semibold/i.test(combined),
      italic: /italic|oblique/i.test(combined),
    };
  };

  proto.readPage = function patchedReadPage(pageIndex, pageRotation) {
    if (this.destroyed || pageRotation !== 0) return [];
    const cached = this.runCache.get(pageIndex);
    if (cached) return cached;
    if (!this.page(pageIndex)) return [];
    const box = this.box(pageIndex);
    const tp = this.textPage(pageIndex);
    if (!tp) return [];

    const chars = [];
    const count = this.m.FPDFText_CountChars(tp);
    let lastInfo = null;
    const rectPtr = this.m.pdfium.wasmExports.malloc(16);
    if (!rectPtr) return [];

    try {
      for (let idx = 0; idx < count; idx += 1) {
        const cp = this.m.FPDFText_GetUnicode(tp, idx);
        if (!cp || cp === 10 || cp === 13) continue;
        const ch = String.fromCodePoint(cp);
        const objPtr = this.m.FPDFText_GetTextObject(tp, idx);

        if (!this.m.FPDFText_GetLooseCharBox(tp, idx, rectPtr)) continue;
        const left = this.f32(rectPtr);
        const top = this.f32(rectPtr + 4);
        const right = this.f32(rectPtr + 8);
        const bottom = this.f32(rectPtr + 12);

        let info = lastInfo;
        if (objPtr) {
          const tfs = Math.max(1, this.objectFontSize(objPtr, bottom, top));
          const fi = this.objectFontInfo(objPtr);
          info = {
            fontSize: tfs,
            textFontSize: tfs,
            fontFamily: fi.fontFamily,
            fontName: fi.fontName,
            bold: fi.bold,
            italic: fi.italic,
            color: this.objectColor(objPtr),
            fontPtr: fi.fontPtr,
          };
          lastInfo = info;
        }
        if (!info) continue;

        const mat = objPtr ? this.objectMatrix(objPtr) : null;
        if (!mat || Math.abs(mat.b) > 0.001 || Math.abs(mat.c) > 0.001) continue;

        // Vertical em height depends on |mat.d| (not horizontal |mat.a|)
        const scaleY = Math.hypot(mat.c, mat.d) || Math.hypot(mat.a, mat.b) || 1;
        const verticalFontSize = Math.max(1, info.textFontSize * scaleY);

        chars.push({
          pageIndex,
          objPtr,
          text: ch,
          x: left - box.left,
          y: box.top - top,
          w: Math.max(0.1, right - left),
          h: Math.max(0.1, top - bottom),
          fontSize: verticalFontSize,
          textFontSize: info.textFontSize,
          fontFamily: info.fontFamily,
          fontName: info.fontName,
          bold: info.bold,
          italic: info.italic,
          color: info.color,
          fontPtr: info.fontPtr,
          matrix: mat,
        });
      }
    } finally {
      this.m.pdfium.wasmExports.free(rectPtr);
    }

    const runs = groupCharsIntoRuns(chars);
    this.runCache.set(pageIndex, runs);
    return runs;
  };

  proto.matchRun = function patchedMatchRun(edit) {
    const runs = this.readPage(edit.pageIndex, 0);
    let best = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const r of runs) {
      if (r.text !== edit.originalText) continue;
      const dist = Math.abs(r.x - edit.x) + Math.abs(r.y - edit.y) + Math.abs(r.fontSize - edit.fontSize);
      if (dist < bestScore && dist < 8) {
        best = r;
        bestScore = dist;
      }
    }
    return best;
  };

  proto.extractRawFontBytes = function extractRawFontBytes(fontPtr) {
    if (!fontPtr) return null;
    const lenPtr = this.m.pdfium.wasmExports.malloc(4);
    if (!lenPtr) return null;
    let size = 0;
    try {
      if (!this.m.FPDFFont_GetFontData(fontPtr, 0, 0, lenPtr)) return null;
      size = this.m.pdfium.getValue(lenPtr, "i32");
    } finally {
      this.m.pdfium.wasmExports.free(lenPtr);
    }
    if (!size || size <= 0) return null;

    const bufPtr = this.m.pdfium.wasmExports.malloc(size);
    if (!bufPtr) return null;
    try {
      const outPtr = this.m.pdfium.wasmExports.malloc(4);
      if (!outPtr) return null;
      let ok = false;
      try {
        ok = Boolean(this.m.FPDFFont_GetFontData(fontPtr, bufPtr, size, outPtr));
      } finally {
        this.m.pdfium.wasmExports.free(outPtr);
      }
      if (!ok) return null;
      const mem = new Uint8Array(this.m.pdfium.wasmExports.memory.buffer);
      const copy = new Uint8Array(size);
      copy.set(mem.subarray(bufPtr, bufPtr + size));
      return copy;
    } finally {
      this.m.pdfium.wasmExports.free(bufPtr);
    }
  };

  proto.fontSupportsAllChars = function fontSupportsAllChars(pageIndex, fontPtr, fontName, text) {
    if (!fontPtr) return false;
    const codePoints = [
      ...new Set(
        Array.from(String(text || ""))
          .filter((ch) => !/\s/u.test(ch))
          .map((ch) => ch.codePointAt(0))
          .filter(Boolean)
      ),
    ];
    if (codePoints.length === 0) return true;

    if (!this._fontGlyphTesterCache) {
      this._fontGlyphTesterCache = new Map();
    }

    let tester = this._fontGlyphTesterCache.get(fontPtr);
    if (!tester) {
      let isEmbedded = 1;
      try {
        if (this.m.FPDFFont_GetIsEmbedded) {
          isEmbedded = this.m.FPDFFont_GetIsEmbedded(fontPtr);
        }
      } catch {
        isEmbedded = 1;
      }

      if (!isEmbedded) {
        tester = { kind: "winansi", fn: (cp) => isWinAnsiCodePoint(cp) };
      } else {
        const rawBytes = this.extractRawFontBytes(fontPtr);
        const cmapFn = rawBytes ? parseTrueTypeUnicodeCmap(rawBytes) : null;
        if (cmapFn) {
          tester = { kind: "cmap", fn: (cp) => cmapFn(cp) > 0 };
        } else {
          tester = { kind: "observed" };
        }
      }
      this._fontGlyphTesterCache.set(fontPtr, tester);
    }

    if (tester.kind === "winansi" || tester.kind === "cmap") {
      return codePoints.every((cp) => tester.fn(cp));
    }

    // Symbolic / Type1 embedded subset without sfnt Unicode cmap:
    // accept any character already rendered by the same fontName on the page.
    const knownCps = new Set();
    for (const r of this.readPage(pageIndex, 0)) {
      if (r.fontName === fontName) {
        for (const ch of Array.from(r.text)) {
          if (!/\s/u.test(ch)) knownCps.add(ch.codePointAt(0));
        }
      }
    }
    return codePoints.every((cp) => knownCps.has(cp));
  };

  proto.computeRunTruePdfX = function computeRunTruePdfX(pageIndex, run) {
    const box = this.box(pageIndex);
    const boxLeftX = (box ? box.left : 0) + run.x;
    const first = run.members?.[0];
    if (!first) return boxLeftX;
    return Math.abs(first.matrix.e - boxLeftX) <= 3.0 ? first.matrix.e : boxLeftX;
  };

  proto.selectCleanReplacementFont = function selectCleanReplacementFont(run, style) {
    // Always use complete, spec-valid standalone fonts (LiberationSans/WorkSans full CID TTF
    // for sans-serif, and PDF Standard 14 Times/Courier/Helvetica for serif/mono) rather than
    // re-wrapping stripped subset CID /FontFile2 streams via loadEmbeddedFont (which corrupts
    // /Widths kerning and triggers PDF.js font-sanitizer blanking on reload).
    const fb = this.loadFallbackFont(run, style);
    if (fb) return fb;
    return this.m.FPDFText_LoadStandardFont(this.docPtr, standardPdfFontName(style));
  };

  proto.materializeSharedSiblingRuns = function materializeSharedSiblingRuns(
    pagePtr,
    pageIndex,
    targetRun,
    preEditRuns = null
  ) {
    const targetPtrs = new Set((targetRun.members || []).map((m) => m.objPtr).filter(Boolean));
    if (!targetPtrs.size) return false;

    const allRuns = preEditRuns || this.readPage(pageIndex, 0);
    const sharingSiblings = allRuns.filter(
      (other) =>
        other.key !== targetRun.key &&
        other.members?.some((m) => targetPtrs.has(m.objPtr))
    );
    if (!sharingSiblings.length) return false;

    let createdAny = false;
    for (const sib of sharingSiblings) {
      if (!sib.text) continue;
      const sibFirst = sib.members[0];
      const sibRef = sib.members.find((m) => m.text.trim().length > 0) ?? sibFirst;
      if (!sibFirst || !sibRef) continue;

      const sibStyle = resolveRunStyle(sib, {});
      const fontPtr = this.selectCleanReplacementFont(sib, sibStyle);
      if (!fontPtr) continue;

      const scaleY =
        Math.hypot(sibRef.matrix.c, sibRef.matrix.d) ||
        Math.hypot(sibRef.matrix.a, sibRef.matrix.b) ||
        1;
      const objFontSize = Math.max(
        0.5,
        sibRef.textFontSize || sib.textFontSize || sib.fontSize / scaleY
      );
      const newObj = this.m.FPDFPageObj_CreateTextObj(this.docPtr, fontPtr, objFontSize);
      if (!newObj) continue;

      const textStr = normalizeCjkUnits(sib.text);
      if (!this.setObjectText(newObj, textStr)) {
        this.m.FPDFPageObj_Destroy(newObj);
        continue;
      }

      const { r, g, b } = hexToRgb255(sibStyle.color);
      this.m.FPDFPageObj_SetFillColor(newObj, r, g, b, 255);

      const trueE = this.computeRunTruePdfX(pageIndex, sib);
      this.setObjectMatrix(newObj, {
        ...sibRef.matrix,
        a: scaleY * (sibRef.matrix.a < 0 ? -1 : 1),
        b: 0,
        e: trueE,
        f: sibRef.matrix.f,
      });
      this.m.FPDFPage_InsertObject(pagePtr, newObj);
      createdAny = true;
    }

    return createdAny;
  };

  proto.verifyRenderedTextObject = function verifyRenderedTextObject(
    textPagePtr,
    objPtr,
    expectedText,
    verticalFontSize
  ) {
    if (!textPagePtr || !objPtr) return false;
    const actual = this.objectText(objPtr, textPagePtr);
    if (cleanPdfText(actual) !== cleanPdfText(expectedText)) return false;

    const bounds = this.objectBounds(objPtr);
    if (!bounds || isCollapsedBounds(bounds, expectedText, verticalFontSize)) return false;

    const totalChars = this.m.FPDFText_CountChars(textPagePtr);
    const dblPtr = this.m.pdfium.wasmExports.malloc(32);
    if (!dblPtr) return true;

    let seenNonSpace = 0;
    try {
      for (let idx = 0; idx < totalChars; idx++) {
        if (this.m.FPDFText_GetTextObject(textPagePtr, idx) !== objPtr) continue;
        const cp = this.m.FPDFText_GetUnicode(textPagePtr, idx);
        if (!cp) continue;
        const ch = String.fromCodePoint(cp);
        if (/\s/u.test(ch)) continue;
        seenNonSpace++;

        if (this.m.FPDFText_HasUnicodeMapError && this.m.FPDFText_HasUnicodeMapError(textPagePtr, idx) > 0) {
          return false;
        }
        if (
          this.m.FPDFText_GetCharBox &&
          this.m.FPDFText_GetCharBox(textPagePtr, idx, dblPtr, dblPtr + 8, dblPtr + 16, dblPtr + 24)
        ) {
          // Acquire DataView AFTER the WASM call in case memory grew during GetCharBox
          const view = new DataView(this.m.pdfium.wasmExports.memory.buffer);
          const l = view.getFloat64(dblPtr, true);
          const r = view.getFloat64(dblPtr + 8, true);
          const b = view.getFloat64(dblPtr + 16, true);
          const t = view.getFloat64(dblPtr + 24, true);
          if (Math.abs(r - l) < 0.01 && Math.abs(t - b) < 0.01) {
            return false;
          }
        }
      }
    } finally {
      this.m.pdfium.wasmExports.free(dblPtr);
    }

    const expectedNonSpace = Array.from(cleanPdfText(expectedText)).filter((c) => !/\s/u.test(c)).length;
    return expectedNonSpace === 0 || seenNonSpace >= expectedNonSpace;
  };

  proto.applyExistingRun = function patchedApplyExistingRun(pagePtr, pageIndex, run, edit) {
    const first = run.members[0];
    const ref = run.members.find((m) => m.text.trim().length > 0) ?? first;
    if (!first || !ref) return false;

    const origFirstText = first.text;
    const origFirstMat = { ...first.matrix };
    const scaleY = Math.hypot(ref.matrix.c, ref.matrix.d) || Math.hypot(ref.matrix.a, ref.matrix.b) || 1;
    const cleanMat = {
      ...ref.matrix,
      a: scaleY * (ref.matrix.a < 0 ? -1 : 1),
      b: 0,
      e: first.matrix.e,
      f: ref.matrix.f,
    };

    if (!this.setObjectText(first.objPtr, edit.newText)) {
      this.setObjectText(first.objPtr, origFirstText);
      return false;
    }
    this.setObjectMatrix(first.objPtr, cleanMat);
    if (!this.m.FPDFPage_GenerateContent(pagePtr)) {
      throw new Error("PDFium could not regenerate page content.");
    }
    this.reloadTextPage(pageIndex);

    const tp = this.textPage(pageIndex);
    if (!this.verifyRenderedTextObject(tp, first.objPtr, edit.newText, edit.fontSizeOverride ?? run.fontSize)) {
      this.setObjectText(first.objPtr, origFirstText);
      this.setObjectMatrix(first.objPtr, origFirstMat);
      this.m.FPDFPage_GenerateContent(pagePtr);
      this.reloadTextPage(pageIndex);
      return false;
    }

    // Remove extra split objects on multi-member runs so no ghost space objects remain
    let changedAfterVerify = false;
    for (const m of run.members) {
      if (m.objPtr !== first.objPtr) {
        if (this.m.FPDFPage_RemoveObject(pagePtr, m.objPtr)) {
          this.m.FPDFPageObj_Destroy(m.objPtr);
          changedAfterVerify = true;
        }
      }
    }
    if (edit.colorOverride) {
      this.setObjectColor(first.objPtr, edit.colorOverride);
      changedAfterVerify = true;
    }
    if (changedAfterVerify) {
      this.m.FPDFPage_GenerateContent(pagePtr);
      this.reloadTextPage(pageIndex);
    }
    return true;
  };

  proto.applyReplacementRun = function patchedApplyReplacementRun(
    pagePtr,
    pageIndex,
    run,
    edit,
    targetFontPtr,
    style
  ) {
    const first = run.members[0];
    const ref = run.members.find((m) => m.text.trim().length > 0) ?? first;
    if (!first || !ref || !targetFontPtr) return false;

    // Snapshot page runs BEFORE inserting textObj so shared-objPtr sibling detection
    // never interleaves the temporary candidate object with the old run.
    const preEditRuns = [...this.readPage(pageIndex, 0)];

    const scaleY = Math.hypot(ref.matrix.c, ref.matrix.d) || Math.hypot(ref.matrix.a, ref.matrix.b) || 1;
    const baseTextFontSize =
      ref.textFontSize || run.textFontSize || (run.fontSize ? run.fontSize / scaleY : style.fontSize / scaleY);
    const objFontSize = Math.max(
      0.5,
      edit.fontSizeOverride !== undefined ? style.fontSize / scaleY : baseTextFontSize
    );

    const textObj = this.m.FPDFPageObj_CreateTextObj(this.docPtr, targetFontPtr, objFontSize);
    if (!textObj) return false;

    const utf16Ptr = this.writeUtf16(edit.newText);
    if (!utf16Ptr) {
      this.m.FPDFPageObj_Destroy(textObj);
      return false;
    }

    let inserted = false;
    try {
      if (!this.m.FPDFText_SetText(textObj, utf16Ptr)) {
        this.m.FPDFPageObj_Destroy(textObj);
        return false;
      }
      const { r, g, b } = hexToRgb255(style.color);
      this.m.FPDFPageObj_SetFillColor(textObj, r, g, b, 255);

      const trueE = this.computeRunTruePdfX(pageIndex, run);
      const cleanMat = {
        ...ref.matrix,
        a: scaleY * (ref.matrix.a < 0 ? -1 : 1),
        b: 0,
        e: trueE,
        f: ref.matrix.f,
      };
      this.setObjectMatrix(textObj, cleanMat);
      this.m.FPDFPage_InsertObject(pagePtr, textObj);
      inserted = true;

      if (!this.m.FPDFPage_GenerateContent(pagePtr)) {
        throw new Error("PDFium could not regenerate page content.");
      }
      this.reloadTextPage(pageIndex);

      const tp = this.textPage(pageIndex);
      if (!this.verifyRenderedTextObject(tp, textObj, edit.newText, style.fontSize)) {
        this.m.FPDFPage_RemoveObject(pagePtr, textObj);
        this.m.FPDFPageObj_Destroy(textObj);
        inserted = false;
        this.m.FPDFPage_GenerateContent(pagePtr);
        this.reloadTextPage(pageIndex);
        return false;
      }

      // Before removing run.members, materialize any unedited sibling runs on the same page
      // that shared one of these underlying BT..ET text objects (e.g. Word multi-chunk lines).
      this.materializeSharedSiblingRuns(pagePtr, pageIndex, run, preEditRuns);

      const removedPtrs = new Set();
      for (const m of run.members) {
        if (!m.objPtr || removedPtrs.has(m.objPtr)) continue;
        removedPtrs.add(m.objPtr);
        if (!this.m.FPDFPage_RemoveObject(pagePtr, m.objPtr)) {
          throw new Error("PDFium could not remove original text object.");
        }
        this.m.FPDFPageObj_Destroy(m.objPtr);
      }
      if (!this.m.FPDFPage_GenerateContent(pagePtr)) {
        throw new Error("PDFium could not regenerate page content.");
      }
      this.reloadTextPage(pageIndex);
      return true;
    } catch (err) {
      if (inserted) {
        try {
          this.m.FPDFPage_RemoveObject(pagePtr, textObj);
          this.m.FPDFPageObj_Destroy(textObj);
        } catch {
          // Ignore rollback cleanup failure
        }
      }
      throw err;
    } finally {
      this.m.pdfium.wasmExports.free(utf16Ptr);
    }
  };

  proto.resolveTargetFontForRun = function resolveTargetFontForRun(pageIndex, run, edit) {
    const style = resolveRunStyle(run, edit);
    const normalizedText = normalizeCjkUnits(edit.newText);
    const fontPtr = this.selectCleanReplacementFont(run, style);
    return { fontPtr, text: normalizedText, isNative: false, style };
  };

  proto.applyRun = function patchedApplyRun(pagePtr, pageIndex, run, edit) {
    if (edit.newText === "") {
      if (!edit._skipAutoParagraphShift) {
        this.shiftFollowingParagraph(pagePtr, pageIndex, run, edit);
      }
      this.materializeSharedSiblingRuns(pagePtr, pageIndex, run);
      const removedPtrs = new Set();
      for (const m of run.members) {
        if (!m.objPtr || removedPtrs.has(m.objPtr)) continue;
        removedPtrs.add(m.objPtr);
        if (!this.m.FPDFPage_RemoveObject(pagePtr, m.objPtr)) {
          throw new Error("PDFium could not remove the cleared text object.");
        }
        this.m.FPDFPageObj_Destroy(m.objPtr);
      }
      if (!this.m.FPDFPage_GenerateContent(pagePtr)) {
        throw new Error("PDFium could not regenerate the page.");
      }
      this.reloadTextPage(pageIndex);
      return true;
    }

    const style = resolveRunStyle(run, edit);
    const cleanEdit = { ...edit, newText: normalizeCjkUnits(edit.newText) };

    // 1) Primary clean matched-family font (LiberationSans/WorkSans TTF for sans,
    //    Standard 14 Times/Courier for serif/mono) at exact vertical point size.
    const primaryFont = this.selectCleanReplacementFont(run, style);
    if (primaryFont && this.applyReplacementRun(pagePtr, pageIndex, run, cleanEdit, primaryFont, style)) {
      return true;
    }

    // 2) Unicode fallback: if a non-WinAnsi character was typed into a serif/mono StandardFont line,
    //    fall back to the bundled full-Unicode LiberationSans TTF so no glyph is ever dropped.
    const unicodeSansFont = this.loadFallbackFont(
      { ...run, fontFamily: "helvetica" },
      { ...style, fontFamily: "helvetica", fontFamilyOverride: "helvetica" }
    );
    if (
      unicodeSansFont &&
      unicodeSansFont !== primaryFont &&
      this.applyReplacementRun(pagePtr, pageIndex, run, cleanEdit, unicodeSansFont, style)
    ) {
      return true;
    }

    const stdFont = this.m.FPDFText_LoadStandardFont(this.docPtr, standardPdfFontName(style));
    return stdFont && stdFont !== primaryFont
      ? this.applyReplacementRun(pagePtr, pageIndex, run, cleanEdit, stdFont, style)
      : false;
  };
}

installPdfiumFormatPreservingPatches();

/**
 * Inspects AcroForm fields (via pdf-lib when readable) and widget annotations
 * (via PDF.js) so forms can be filled both on the PDF page and in the sidebar.
 */
export async function inspectDocumentMetadata(bytes, pdfJsDoc) {
  const formFields = [];
  const widgetsByPage = new Map();
  let isPdfLibEncrypted = false;

  if (window.PDFLib) {
    try {
      const pdfLibDoc = await window.PDFLib.PDFDocument.load(bytes, {
        ignoreEncryption: true,
        updateMetadata: false,
        throwOnInvalidObject: false,
      });
      isPdfLibEncrypted = Boolean(pdfLibDoc.isEncrypted);
      if (!isPdfLibEncrypted) {
        const {
          PDFCheckBox,
          PDFDropdown,
          PDFOptionList,
          PDFRadioGroup,
          PDFTextField,
          PDFSignature,
        } = window.PDFLib;
        const form = pdfLibDoc.getForm();
        for (const field of form.getFields()) {
          const name = field.getName();
          let type = "text";
          let options = [];
          let value = "";
          if (field instanceof PDFCheckBox) {
            type = "checkbox";
            value = field.isChecked();
          } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
            type = "dropdown";
            options = field.getOptions();
            const sel = field.getSelected();
            value = sel && sel.length ? sel[0] : options[0] || "";
          } else if (field instanceof PDFRadioGroup) {
            type = "radio";
            options = field.getOptions();
            value = field.getSelected() || "";
          } else if (field instanceof PDFTextField) {
            type = "text";
            value = field.getText() || "";
          } else if (field instanceof PDFSignature) {
            type = "signature";
          }
          formFields.push({ name, type, options, value, pageIndex: 0 });
        }
      }
    } catch (err) {
      console.warn("AcroForm inspection fallback:", err);
    }
  }

  let totalTextChars = 0;
  const fieldMap = new Map(formFields.map((f) => [f.name, f]));

  if (pdfJsDoc) {
    for (let i = 0; i < pdfJsDoc.numPages; i++) {
      const page = await pdfJsDoc.getPage(i + 1);
      const unscaledViewport = page.getViewport({ scale: 1 });
      try {
        const tc = await page.getTextContent();
        for (const item of tc.items) {
          if (item.str) totalTextChars += item.str.trim().length;
        }
      } catch {
        // Ignore text content errors on malformed pages
      }

      const widgets = [];
      try {
        const annotations = await page.getAnnotations({ intent: "display" });
        for (const annot of annotations) {
          const isWidget = annot.subtype === "Widget" || annot.annotationType === 20;
          if (!isWidget || !annot.rect) continue;
          const [vx1, vy1] = unscaledViewport.convertToViewportPoint(annot.rect[0], annot.rect[1]);
          const [vx2, vy2] = unscaledViewport.convertToViewportPoint(annot.rect[2], annot.rect[3]);
          const x = Math.min(vx1, vx2);
          const y = Math.min(vy1, vy2);
          const width = Math.abs(vx2 - vx1);
          const height = Math.abs(vy2 - vy1);
          const fMeta = fieldMap.get(annot.fieldName);
          if (fMeta && fMeta.pageIndex === 0 && i > 0) {
            fMeta.pageIndex = i;
          }
          widgets.push({
            id: annot.id || `w_${i}_${widgets.length}`,
            fieldName: annot.fieldName || "",
            fieldType: fMeta
              ? fMeta.type
              : annot.checkBox
              ? "checkbox"
              : annot.radioButton
              ? "radio"
              : "text",
            buttonValue: annot.buttonValue || "",
            options: fMeta
              ? fMeta.options
              : (annot.options || []).map((o) => o.displayValue || o.exportValue),
            x,
            y,
            width,
            height,
            pageIndex: i,
          });
        }
      } catch {
        // Ignore annotation errors
      }
      widgetsByPage.set(i, widgets);
    }
  }

  return {
    formFields,
    widgetsByPage,
    isPdfLibEncrypted,
    isLikelyScanned: totalTextChars < 10,
  };
}

/**
 * Finds text lines via PDF.js when PDFium cannot read/rewrite rotated or XObject text,
 * returning bounding boxes in display coordinates for clean whiteout + text fallback.
 */
export async function findFallbackTextMatches(pdfJsDoc, pages, query, { pageIndex = null, caseSensitive = false } = {}) {
  if (!pdfJsDoc || !query) return [];
  const matches = [];
  const needle = caseSensitive ? query : query.toLowerCase();

  for (const pageMeta of pages) {
    if (pageIndex !== null && pageMeta.index !== pageIndex) continue;
    const page = await pdfJsDoc.getPage((pageMeta.sourceIndex ?? pageMeta.index) + 1);
    const viewport = page.getViewport({ scale: 1, rotation: pageMeta.rotation || 0 });
    const tc = await page.getTextContent();

    const tokens = [];
    for (const item of tc.items) {
      if (!item.str || !item.str.trim()) continue;
      const m = item.transform;
      const [vx, vy] = viewport.convertToViewportPoint(m[4], m[5]);
      const fontSize = Math.max(6, Math.hypot(m[0], m[1]) || item.height || 11);
      const width = Math.max(4, item.width || item.str.length * fontSize * 0.5);
      tokens.push({
        str: item.str,
        x: vx,
        ty: vy,
        top: vy - fontSize * 0.85,
        bottom: vy + fontSize * 0.25,
        width,
        endX: vx + width,
        fontSize,
      });
    }
    tokens.sort((a, b) => (Math.abs(a.ty - b.ty) > 4 ? a.ty - b.ty : a.x - b.x));

    const lines = [];
    let cur = null;
    for (const t of tokens) {
      const join =
        cur &&
        Math.abs(t.ty - cur.ty) <= Math.max(3.5, cur.fontSize * 0.45) &&
        t.x - cur.endX <= cur.fontSize * 2.1 &&
        t.x >= cur.x - 4;
      if (join) {
        const gap = t.x - cur.endX;
        const space = gap > cur.fontSize * 0.18 && !cur.text.endsWith(" ") && !t.str.startsWith(" ");
        cur.text += (space ? " " : "") + t.str;
        cur.endX = Math.max(cur.endX, t.endX);
        cur.width = cur.endX - cur.x;
        cur.top = Math.min(cur.top, t.top);
        cur.bottom = Math.max(cur.bottom, t.bottom);
      } else {
        if (cur) lines.push(cur);
        cur = {
          text: t.str,
          x: t.x,
          y: t.top,
          top: t.top,
          bottom: t.bottom,
          endX: t.endX,
          width: t.width,
          ty: t.ty,
          fontSize: t.fontSize,
        };
      }
    }
    if (cur) lines.push(cur);

    for (const line of lines) {
      const hay = caseSensitive ? line.text : line.text.toLowerCase();
      if (hay.includes(needle)) {
        matches.push({
          pageIndex: pageMeta.index,
          text: line.text,
          x: line.x,
          y: line.top,
          width: line.width,
          height: line.bottom - line.top,
          fontSize: Math.round(line.fontSize),
        });
      }
    }
  }
  return matches;
}

/**
 * Safely snapshots current PDF bytes while preserving interactive AcroForm fields
 * (unlike core.exportPdf(), whose copyPages step strips the AcroForm dictionary).
 */
export async function getCurrentPdfBytesPreservingForms(core, { formFields = [], formValues = {} } = {}) {
  if (formFields && formFields.length > 0 && window.PDFLib) {
    const res = await exportHybridPdf(core, {
      formFields,
      formValues,
      flattenForms: false,
    });
    return res.bytes;
  }
  return await core.exportPdf();
}

function groupOrigRunsIntoVisualLines(runs, box) {
  const items = runs
    .filter((r) => r.text && r.text.trim())
    .map((r) => {
      const first = r.members[0];
      const ref = r.members.find((m) => m.text && m.text.trim().length > 0) ?? first;
      const pdfLeft = box.left + r.x;
      const pdfRight = pdfLeft + r.w;
      const pdfTop = box.top - r.y;
      const pdfBottom = box.top - (r.y + r.h);
      const trueAnchorE =
        first && Math.abs(first.matrix.e - pdfLeft) <= 3.0 ? first.matrix.e : pdfLeft;
      return {
        run: r,
        anchorE: trueAnchorE,
        anchorF: ref ? ref.matrix.f : pdfBottom,
        dispX: r.x,
        dispY: r.y,
        dispW: r.w,
        dispH: r.h,
        dispCenterY: r.y + r.h * 0.5,
        pdfLeft,
        pdfRight,
        pdfTop,
        pdfBottom,
        fontSize: r.fontSize || 11,
      };
    })
    .sort((a, b) =>
      Math.abs(a.dispCenterY - b.dispCenterY) > 3 ? a.dispCenterY - b.dispCenterY : a.pdfLeft - b.pdfLeft
    );

  const lines = [];
  for (const item of items) {
    let bestLine = null;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
      const L = lines[i];
      const refSize = Math.max(L.maxFontSize, item.fontSize);
      const centerDiff = Math.abs(item.dispCenterY - L.mainCenterY);
      const overlapsBand =
        item.dispY <= L.mainBottom + refSize * 0.25 &&
        item.dispY + item.dispH >= L.mainTop - refSize * 0.38;
      if (overlapsBand && centerDiff <= refSize * 0.64) {
        bestLine = L;
        break;
      }
    }

    if (bestLine) {
      bestLine.items.push(item);
      if (item.fontSize >= bestLine.maxFontSize - 0.5) {
        bestLine.maxFontSize = Math.max(bestLine.maxFontSize, item.fontSize);
        bestLine.mainTop = Math.min(bestLine.mainTop, item.dispY);
        bestLine.mainBottom = Math.max(bestLine.mainBottom, item.dispY + item.dispH);
        bestLine.mainCenterY = (bestLine.mainTop + bestLine.mainBottom) * 0.5;
      }
    } else {
      lines.push({
        items: [item],
        maxFontSize: item.fontSize,
        mainTop: item.dispY,
        mainBottom: item.dispY + item.dispH,
        mainCenterY: item.dispCenterY,
      });
    }
  }

  for (const L of lines) {
    L.items.sort((a, b) => a.pdfLeft - b.pdfLeft);
    L.origLeft = L.items[0].pdfLeft;
    L.origRight = Math.max(...L.items.map((it) => it.pdfRight));
    L.origWidth = Math.max(1, L.origRight - L.origLeft);
    L.origPdfBottom = box.top - L.mainBottom;
    L.isJustifiedFullLine = false;
  }

  return lines;
}

function markJustifiedLinesOnPage(lines, pageWidth) {
  const wideLines = lines.filter((L) => L.origWidth >= pageWidth * 0.55);
  if (wideLines.length < 2) return;

  let bestRight = null;
  let bestCount = 0;
  for (const cand of wideLines) {
    const c = wideLines.filter((other) => Math.abs(other.origRight - cand.origRight) <= 3.5).length;
    if (c > bestCount) {
      bestCount = c;
      bestRight = cand.origRight;
    }
  }

  if (bestCount >= 2 && bestRight !== null) {
    for (const L of wideLines) {
      if (Math.abs(L.origRight - bestRight) <= 4.0) {
        L.isJustifiedFullLine = true;
        L.targetRight = bestRight;
      }
    }
  }
}

function scanHorizontalUnderlinePaths(engine, pagePtr) {
  const paths = [];
  if (!pagePtr) return paths;
  const count = engine.m.FPDFPage_CountObjects(pagePtr);
  for (let k = 0; k < count; k++) {
    const objPtr = engine.m.FPDFPage_GetObject(pagePtr, k);
    if (engine.m.FPDFPageObj_GetType(objPtr) !== 2) continue;
    const bounds = engine.objectBounds(objPtr);
    const mat = engine.objectMatrix(objPtr);
    if (!bounds || !mat) continue;
    const w = bounds.right - bounds.left;
    const h = bounds.top - bounds.bottom;
    if (w >= 18 && h <= 4.5) {
      paths.push({ objPtr, bounds, mat, used: false });
    }
  }
  return paths;
}

function lineHasMatchingUnderline(L, underlinePaths) {
  return underlinePaths.some(
    (u) =>
      Math.abs(u.bounds.left - L.origLeft) <= 8 &&
      Math.abs(u.bounds.right - L.origRight) <= 14 &&
      Math.abs(u.bounds.top - L.origPdfBottom) <= L.maxFontSize * 0.75
  );
}

/**
 * Exact sub-point text width measurer using a temporary PDFium text object
 * configured with the exact font and vertical point size of the run.
 */
function createRunWidthMeasurer(engine, pageIndex, run, edit) {
  const first = run.members[0];
  const ref = run.members.find((m) => m.text.trim().length > 0) ?? first;
  const resolved = engine.resolveTargetFontForRun(pageIndex, run, edit);
  const scaleY = ref
    ? Math.hypot(ref.matrix.c, ref.matrix.d) || Math.hypot(ref.matrix.a, ref.matrix.b) || 1
    : 1;
  const baseTextFontSize = ref
    ? ref.textFontSize || run.textFontSize || run.fontSize / scaleY
    : resolved.style.fontSize;
  const objFontSize = Math.max(
    0.5,
    edit.fontSizeOverride !== undefined ? resolved.style.fontSize / scaleY : baseTextFontSize
  );

  let tmpObj = null;
  if (resolved.fontPtr) {
    tmpObj = engine.m.FPDFPageObj_CreateTextObj(engine.docPtr, resolved.fontPtr, objFontSize);
    if (tmpObj) {
      engine.setObjectMatrix(tmpObj, { a: scaleY, b: 0, c: 0, d: scaleY, e: 0, f: 0 });
    }
  }

  const origEst = Math.max(
    1,
    estimateTextWidth(run.text, resolved.style.fontSize, resolved.style.fontFamily, resolved.style.bold, resolved.style.italic)
  );
  const origScaleX = ref ? (Math.hypot(ref.matrix.a, ref.matrix.b) || scaleY) / scaleY : 1;
  const unstretchedOrigW = run.w / Math.max(0.5, origScaleX);
  const calibRatio = Math.min(1.35, Math.max(0.72, unstretchedOrigW / origEst));

  const measure = (rawStr) => {
    const str = String(rawStr || "").replace(/\s+$/u, "");
    if (!str) return 0;
    const textForFont = resolved.isNative ? str : normalizeCjkUnits(str);
    if (tmpObj && engine.setObjectText(tmpObj, textForFont)) {
      const b = engine.objectBounds(tmpObj);
      if (b && b.right - b.left > 0.2) {
        return b.right - b.left;
      }
    }
    return (
      calibRatio *
      estimateTextWidth(
        textForFont,
        resolved.style.fontSize,
        resolved.style.fontFamily,
        resolved.style.bold,
        resolved.style.italic
      )
    );
  };

  const dispose = () => {
    if (tmpObj) {
      try {
        engine.m.FPDFPageObj_Destroy(tmpObj);
      } catch {
        // Ignore cleanup failure
      }
      tmpObj = null;
    }
  };

  return { measure, dispose, resolved, scaleY, objFontSize };
}

function wrapParagraphWords(combinedText, firstAvailW, contAvailW, measure) {
  const leadingMatch = String(combinedText || "").match(/^(\s*)/u);
  const leading = leadingMatch ? leadingMatch[1] : "";
  const words = String(combinedText || "")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);

  if (!words.length) return [];

  const lines = [];
  let curLine = "";
  let curW = 0;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const availW = lines.length === 0 ? firstAvailW : contAvailW;
    if (!curLine) {
      curLine = lines.length === 0 ? `${leading}${w}` : w;
      curW = measure(curLine);
      continue;
    }
    const cand = `${curLine} ${w}`;
    const candW = measure(cand);
    if (candW <= availW * 1.015) {
      curLine = cand;
      curW = candW;
    } else if (curW < availW * 0.87 && candW <= availW * 1.045) {
      lines.push(cand);
      curLine = "";
      curW = 0;
    } else {
      lines.push(curLine);
      curLine = w;
      curW = measure(w);
    }
  }
  if (curLine) lines.push(curLine);
  return lines;
}

function detectParagraphContinuationLines(vLines, startIdx, paraRight, editedLineIndices) {
  const firstLine = vLines[startIdx];
  const firstRun = firstLine.items[0].run;
  const fs = firstLine.maxFontSize;
  const result = [firstLine];

  // A short paragraph-ending line has no continuation lines below it in the same paragraph
  if (firstLine.origRight < paraRight - fs * 4.2) {
    return { paraLines: result, contLeft: firstLine.origLeft, contAnchorE: firstLine.items[0].anchorE, lineStep: fs * 1.32 };
  }

  let expectedStep = null;
  let contLeft = null;
  let contAnchorE = firstLine.items[0].anchorE;

  for (let idx = startIdx + 1; idx < vLines.length; idx++) {
    if (editedLineIndices.has(idx)) break;
    const prev = result[result.length - 1];
    const cand = vLines[idx];
    if (cand.items.length !== 1) break;

    const r = cand.items[0].run;
    if (
      r.fontFamily !== firstRun.fontFamily ||
      r.bold !== firstRun.bold ||
      r.italic !== firstRun.italic ||
      Math.abs(cand.maxFontSize - fs) > 0.75
    ) {
      break;
    }

    // Do not merge bullets or numbered list items into preceding paragraph
    if (/^([•●▪◦‣–-]|\(?\d+[.)]|[a-zA-Z][.)])\s/u.test(r.text.trim())) {
      break;
    }

    const step = prev.items[0].anchorF - cand.items[0].anchorF;
    if (step < fs * 0.92 || step > fs * 2.15) break;
    if (expectedStep !== null && Math.abs(step - expectedStep) > fs * 0.28) break;

    if (contLeft === null) {
      // Allow firstLine to have a standard first-line indent relative to body left margin
      if (cand.origLeft < firstLine.origLeft - fs * 4.5 || cand.origLeft > firstLine.origLeft + 8) {
        break;
      }
      contLeft = cand.origLeft;
      contAnchorE = cand.items[0].anchorE;
      expectedStep = step;
    } else if (Math.abs(cand.origLeft - contLeft) > 8) {
      break;
    }

    result.push(cand);

    // If this line ended noticeably short of the right margin, it is the final line of the paragraph
    if (cand.origRight < paraRight - fs * 4.2) {
      break;
    }
  }

  let lineStep = expectedStep;
  if (!lineStep) {
    // Infer line leading from preceding same-style line if available
    if (startIdx > 0) {
      const above = vLines[startIdx - 1];
      const stepAbove = above.items[0].anchorF - firstLine.items[0].anchorF;
      if (Math.abs(above.maxFontSize - fs) <= 0.75 && stepAbove >= fs * 0.92 && stepAbove <= fs * 2.15) {
        lineStep = stepAbove;
      }
    }
    if (!lineStep) lineStep = fs * 1.32;
  }

  return {
    paraLines: result,
    contLeft: contLeft ?? firstLine.origLeft,
    contAnchorE,
    lineStep,
  };
}

function postRepairVisualLinesOnPage(engine, pageIndex, pagePlan, targetLinesSet = null) {
  const pagePtr = engine.page(pageIndex);
  if (!pagePtr) return false;

  const objCount = engine.m.FPDFPage_CountObjects(pagePtr);
  const textObjs = [];
  const underlinePaths = [];

  for (let k = 0; k < objCount; k++) {
    const objPtr = engine.m.FPDFPage_GetObject(pagePtr, k);
    const objType = engine.m.FPDFPageObj_GetType(objPtr);
    const bounds = engine.objectBounds(objPtr);
    const mat = engine.objectMatrix(objPtr);
    if (!bounds || !mat) continue;

    if (objType === 1) {
      textObjs.push({ objPtr, bounds, mat, used: false });
    } else if (objType === 2) {
      const w = bounds.right - bounds.left;
      const h = bounds.top - bounds.bottom;
      if (w >= 18 && h <= 4.5) {
        underlinePaths.push({ objPtr, bounds, mat, used: false });
      }
    }
  }

  const pageOrigMaxRight = Math.max(
    ...pagePlan.lines.map((l) => l.origRight),
    pagePlan.pageWidth - 54
  );
  const hardRightLimit = Math.min(pagePlan.pageWidth - 34, pageOrigMaxRight + 2);
  let pageModified = false;

  for (const L of pagePlan.lines) {
    if (targetLinesSet && !targetLinesSet.has(L)) continue;

    const matchedItems = [];
    for (const it of L.items) {
      if (it.directObjPtr) {
        const direct = textObjs.find((o) => !o.used && o.objPtr === it.directObjPtr);
        if (direct) {
          direct.used = true;
          matchedItems.push({ it, objs: [direct] });
          continue;
        }
      }

      const cand = textObjs.find(
        (o) =>
          !o.used &&
          Math.abs(o.mat.e - it.anchorE) <= 2.2 &&
          Math.abs(o.mat.f - it.anchorF) <= 2.2
      );
      if (cand) {
        cand.used = true;
        matchedItems.push({ it, objs: [cand] });
        continue;
      }

      const memberObjs = [];
      for (const m of it.run?.members || []) {
        const mo = textObjs.find(
          (o) =>
            !o.used &&
            Math.abs(o.mat.e - m.matrix.e) <= 2.2 &&
            Math.abs(o.mat.f - m.matrix.f) <= 2.2
        );
        if (mo) {
          mo.used = true;
          memberObjs.push(mo);
        }
      }
      if (memberObjs.length) {
        matchedItems.push({ it, objs: memberObjs });
      }
    }

    if (!matchedItems.length) continue;

    const itemGroupBounds = (objs) => ({
      left: Math.min(...objs.map((o) => o.bounds.left)),
      right: Math.max(...objs.map((o) => o.bounds.right)),
    });

    // Step A: Sequential left-to-right positioning for same-line siblings & superscripts
    let prevNewRight = null;
    let prevOrigRight = null;
    let prevFontSize = L.maxFontSize;
    const firstBounds = itemGroupBounds(matchedItems[0].objs);
    const lineLeft = firstBounds.left;
    let newLineRight = firstBounds.right;

    for (let idx = 0; idx < matchedItems.length; idx++) {
      const entry = matchedItems[idx];
      const gb = itemGroupBounds(entry.objs);
      const curW = Math.max(0.2, gb.right - gb.left);

      if (idx > 0 && prevNewRight !== null && prevOrigRight !== null) {
        const origGap = entry.it.pdfLeft - prevOrigRight;
        const isTabOrColumnJump = origGap > L.maxFontSize * 0.95;
        let desiredLeft;
        if (isTabOrColumnJump) {
          // Keep right-aligned dates / tab columns anchored unless preceding text expanded into them
          desiredLeft = prevNewRight + 4 > gb.left ? prevNewRight + 4 : gb.left;
        } else if (origGap >= Math.min(prevFontSize, entry.it.fontSize) * 0.16) {
          desiredLeft = prevNewRight + Math.max(origGap, L.maxFontSize * 0.28);
        } else {
          desiredLeft = prevNewRight + Math.max(0.5, origGap);
        }

        const dx = desiredLeft - gb.left;
        if (Math.abs(dx) > 0.15) {
          for (const o of entry.objs) {
            o.mat.e += dx;
            o.bounds = {
              ...o.bounds,
              left: o.bounds.left + dx,
              right: o.bounds.right + dx,
            };
            engine.setObjectMatrix(o.objPtr, o.mat);
          }
          pageModified = true;
        }
        prevNewRight = desiredLeft + curW;
      } else {
        prevNewRight = gb.right;
      }

      prevOrigRight = entry.it.pdfRight;
      prevFontSize = entry.it.fontSize;
      newLineRight = Math.max(newLineRight, prevNewRight);
    }

    // Step B: Flush right justification preservation & right-margin clamping
    const newLineW = Math.max(1, newLineRight - lineLeft);
    const maxAllowedRight = Math.max(L.origRight, hardRightLimit);
    let fitScale = 1;

    if (L.isJustifiedFullLine) {
      const targetW = Math.max(1, (L.targetRight || L.origRight) - lineLeft);
      const ideal = targetW / newLineW;
      if (ideal >= 0.86 && ideal <= 1.055) {
        fitScale = ideal;
      } else if (newLineRight > maxAllowedRight) {
        fitScale = Math.max(0.75, (maxAllowedRight - lineLeft) / newLineW);
      } else if (ideal > 1.055) {
        fitScale = 1.035;
      }
    } else if (newLineRight > maxAllowedRight) {
      fitScale = Math.max(0.75, (maxAllowedRight - lineLeft) / newLineW);
    }

    let finalLineRight = newLineRight;
    if (Math.abs(fitScale - 1) > 0.004) {
      for (const entry of matchedItems) {
        for (const o of entry.objs) {
          o.mat.a = o.mat.a * fitScale;
          o.mat.e = lineLeft + fitScale * (o.mat.e - lineLeft);
          engine.setObjectMatrix(o.objPtr, o.mat);
        }
      }
      finalLineRight = lineLeft + fitScale * newLineW;
      pageModified = true;
    }

    // Step C: Resize any matching vector underline beneath this line (e.g. Title underline)
    for (const u of underlinePaths) {
      if (u.used) continue;
      const matchesLeft = Math.abs(u.bounds.left - L.origLeft) <= 8;
      const matchesRight = Math.abs(u.bounds.right - L.origRight) <= 14;
      const matchesVert = Math.abs(u.bounds.top - L.origPdfBottom) <= L.maxFontSize * 0.75;
      if (matchesLeft && matchesRight && matchesVert) {
        u.used = true;
        const uW = Math.max(1, u.bounds.right - u.bounds.left);
        const targetW = Math.max(1, finalLineRight - lineLeft);
        const scaleX = targetW / uW;
        if (Math.abs(scaleX - 1) > 0.005 || Math.abs(u.bounds.left - lineLeft) > 0.5) {
          u.mat.a = u.mat.a * scaleX;
          u.mat.e = lineLeft - scaleX * (u.bounds.left - u.mat.e);
          engine.setObjectMatrix(u.objPtr, u.mat);
          pageModified = true;
        }
      }
    }
  }

  if (pageModified) {
    engine.m.FPDFPage_GenerateContent(pagePtr);
    engine.reloadTextPage(pageIndex);
  }
  return pageModified;
}

/**
 * Applies one or more line edits via PDFium while preserving:
 * - The PDF's original font & exact vertical point size
 * - Multi-line paragraph word-wrap reflow when added words overflow the right margin
 *   (or when deleted words leave a gap in a multi-line justified paragraph)
 * - Same-line sibling & superscript positioning ([1], 8th, R², °C, | Columns)
 * - Justified paragraph right edges and vector underlines
 */
export async function applyEditsWithLayoutPreservation(sourceBytes, pagesMeta, rawEdits) {
  if (!rawEdits || rawEdits.length === 0) {
    return { changed: 0, failed: [], bytes: null };
  }

  let engine;
  try {
    engine = await PdfiumTextEngine.create(
      VENDOR_PATHS.pdfiumWasmUrl,
      new Uint8Array(sourceBytes),
      VENDOR_PATHS.fontAssetsUrl
    );

    const pageMetaByIdx = new Map(pagesMeta.map((p, idx) => [p.index ?? idx, p]));
    const editsByPage = new Map();
    for (const e of rawEdits) {
      if (!editsByPage.has(e.pageIndex)) editsByPage.set(e.pageIndex, []);
      editsByPage.get(e.pageIndex).push(e);
    }

    const effectiveEdits = [];
    const postPlansByPage = new Map();

    for (const [pageIndex, pageEdits] of editsByPage.entries()) {
      const pageMeta = pageMetaByIdx.get(pageIndex) || { index: pageIndex, width: 595, rotation: 0 };
      const rot = pageMeta.rotation || 0;
      if (rot !== 0) {
        effectiveEdits.push(...pageEdits);
        continue;
      }

      const pagePtr = engine.page(pageIndex);
      const box = engine.box(pageIndex);
      const runs = engine.readPage(pageIndex, 0);
      if (!pagePtr || !box || !runs.length) {
        effectiveEdits.push(...pageEdits);
        continue;
      }

      const vLines = groupOrigRunsIntoVisualLines(runs, box);
      markJustifiedLinesOnPage(vLines, pageMeta.width);
      const underlinePaths = scanHorizontalUnderlinePaths(engine, pagePtr);

      const justifiedSample = vLines.find((l) => l.isJustifiedFullLine);
      const pageBodyRight = justifiedSample
        ? justifiedSample.targetRight
        : Math.min(pageMeta.width - 36, Math.max(...vLines.map((l) => l.origRight), pageMeta.width - 54));

      // Map each edit to its matched run and visual line
      const resolvedPageEdits = [];
      const editedLineIndices = new Set();
      const editCountPerLine = new Map();

      for (const ed of pageEdits) {
        const matchedRun = engine.matchRun(ed);
        if (!matchedRun) {
          effectiveEdits.push(ed);
          continue;
        }
        const lineIdx = vLines.findIndex((L) => L.items.some((it) => it.run.key === matchedRun.key));
        if (lineIdx >= 0) {
          editedLineIndices.add(lineIdx);
          editCountPerLine.set(lineIdx, (editCountPerLine.get(lineIdx) || 0) + 1);
        }
        resolvedPageEdits.push({ ed, matchedRun, lineIdx });
      }

      const targetLinesSet = new Set();
      const paragraphOps = []; // Post-apply vertical shifts, contractions, and extra wrapped line insertions

      for (const item of resolvedPageEdits) {
        const { ed, matchedRun, lineIdx } = item;
        if (lineIdx < 0) {
          effectiveEdits.push(ed);
          continue;
        }

        const L = vLines[lineIdx];
        targetLinesSet.add(L);

        const hasStyleOverride =
          (ed.fontFamilyOverride !== undefined && ed.fontFamilyOverride !== matchedRun.fontFamily) ||
          (ed.boldOverride !== undefined && ed.boldOverride !== matchedRun.bold) ||
          (ed.italicOverride !== undefined && ed.italicOverride !== matchedRun.italic) ||
          (ed.fontSizeOverride !== undefined && Math.abs(ed.fontSizeOverride - matchedRun.fontSize) > 0.25);

        const canCheckParagraphWrap =
          ed.newText &&
          ed.newText.trim().length > 0 &&
          !hasStyleOverride &&
          L.items.length === 1 &&
          editCountPerLine.get(lineIdx) === 1 &&
          !lineHasMatchingUnderline(L, underlinePaths);

        if (!canCheckParagraphWrap) {
          effectiveEdits.push(ed);
          continue;
        }

        const paraRight = L.isJustifiedFullLine
          ? L.targetRight || pageBodyRight
          : Math.max(L.origRight, pageBodyRight);
        const firstAvailW = Math.max(72, paraRight - L.origLeft);

        const measurer = createRunWidthMeasurer(engine, pageIndex, matchedRun, ed);
        let handledByParagraphReflow = false;
        try {
          const naturalW = measurer.measure(ed.newText);
          const { paraLines, contLeft, contAnchorE, lineStep } = detectParagraphContinuationLines(
            vLines,
            lineIdx,
            paraRight,
            editedLineIndices
          );

          const isOverflow = naturalW > firstAvailW * 1.055;
          const isJustifiedUnderflow =
            L.isJustifiedFullLine && paraLines.length > 1 && naturalW < firstAvailW * 0.86;

          if (isOverflow || isJustifiedUnderflow) {
            const contAvailW = Math.max(72, paraRight - contLeft);
            const combinedText = [
              ed.newText.trimEnd(),
              ...paraLines.slice(1).map((pl) => pl.items[0].run.text.trim()),
            ].join(" ");

            let wrapped = wrapParagraphWords(combinedText, firstAvailW, contAvailW, measurer.measure);
            if (wrapped.length > 0) {
              const S = paraLines.length;
              const lastParaLine = paraLines[S - 1];
              const fs = L.maxFontSize;

              // Check vertical clearance on page before adding extra lines
              if (wrapped.length > S) {
                const extraWanted = wrapped.length - S;
                const count = engine.m.FPDFPage_CountObjects(pagePtr);
                let lowestBodyBottom = lastParaLine.origPdfBottom;
                let highestFooterTop = box.bottom + 14;

                for (let k = 0; k < count; k++) {
                  const oPtr = engine.m.FPDFPage_GetObject(pagePtr, k);
                  const b = engine.objectBounds(oPtr);
                  if (!b) continue;
                  const h = b.top - b.bottom;
                  if (h > box.height * 0.85) continue;
                  if (b.top < lastParaLine.origPdfBottom + fs * 0.25) {
                    if (b.top < box.bottom + 46 && h < 24) {
                      highestFooterTop = Math.max(highestFooterTop, b.top);
                    } else {
                      lowestBodyBottom = Math.min(lowestBodyBottom, b.bottom);
                    }
                  }
                }

                const room = Math.max(0, lowestBodyBottom - Math.max(box.bottom + 14, highestFooterTop + 6));
                const maxExtra = Math.max(0, Math.floor(room / lineStep));
                if (maxExtra < extraWanted) {
                  const allowedCount = S + maxExtra;
                  const head = wrapped.slice(0, allowedCount - 1);
                  const tail = wrapped.slice(allowedCount - 1).join(" ");
                  wrapped = [...head, tail];
                }
              }

              const M = wrapped.length;
              const isParaJustified =
                L.isJustifiedFullLine || paraLines.slice(0, -1).some((pl) => pl.isJustifiedFullLine);

              // Queue updates for existing paragraph line slots 0 .. min(M, S) - 1
              const sharedCount = Math.min(M, S);
              for (let pIdx = 0; pIdx < sharedCount; pIdx++) {
                const pl = paraLines[pIdx];
                const pRun = pl.items[0].run;
                targetLinesSet.add(pl);
                pl.isJustifiedFullLine = isParaJustified && pIdx < M - 1;
                if (pl.isJustifiedFullLine) pl.targetRight = paraRight;

                effectiveEdits.push({
                  ...pRun,
                  pageIndex,
                  originalText: pRun.text,
                  newText: wrapped[pIdx],
                  colorOverride: ed.colorOverride,
                  pageRotation: 0,
                });
              }

              // Queue removals for contracted trailing lines (when M < S)
              const removedLines = M < S ? paraLines.slice(M) : [];
              for (const remL of removedLines) {
                const rRun = remL.items[0].run;
                effectiveEdits.push({
                  ...rRun,
                  pageIndex,
                  originalText: rRun.text,
                  newText: "",
                  _skipAutoParagraphShift: true,
                  pageRotation: 0,
                });
              }

              if (M !== S) {
                const refM =
                  matchedRun.members.find((m) => m.text.trim().length > 0) ?? matchedRun.members[0];
                const tScaleY = refM
                  ? Math.hypot(refM.matrix.c, refM.matrix.d) ||
                    Math.hypot(refM.matrix.a, refM.matrix.b) ||
                    1
                  : 1;
                const tBaseTextFontSize = refM
                  ? refM.textFontSize || matchedRun.textFontSize || L.maxFontSize / tScaleY
                  : L.maxFontSize;
                const tMatD = refM ? refM.matrix.d : tScaleY;

                // Store pure JS coordinates/metadata (NO WASM pointers from pre-edit engine!)
                paragraphOps.push({
                  firstAnchorE: L.items[0].anchorE,
                  firstAnchorF: L.items[0].anchorF,
                  lastOrigPdfBottom: lastParaLine.origPdfBottom,
                  lastAnchorF: lastParaLine.items[0].anchorF,
                  contLeft,
                  contAnchorE,
                  lineStep,
                  deltaLines: M - S,
                  extraTexts: M > S ? wrapped.slice(S) : [],
                  isParaJustified,
                  paraRight,
                  templateMeta: {
                    fontFamily: matchedRun.fontFamily,
                    fontName: matchedRun.fontName,
                    bold: matchedRun.bold,
                    italic: matchedRun.italic,
                    fontSize: L.maxFontSize,
                    textFontSize: tBaseTextFontSize,
                    scaleY: tScaleY,
                    matD: tMatD,
                    color: matchedRun.color,
                  },
                  colorHex: ed.colorOverride ?? matchedRun.color,
                  fontSize: L.maxFontSize,
                });
              }

              handledByParagraphReflow = true;
            }
          }
        } finally {
          measurer.dispose();
        }

        if (!handledByParagraphReflow) {
          effectiveEdits.push(ed);
        }
      }

      postPlansByPage.set(pageIndex, {
        box,
        lines: vLines,
        pageWidth: pageMeta.width,
        targetLinesSet,
        paragraphOps,
      });
    }

    if (!effectiveEdits.length) {
      return { changed: 0, failed: [], bytes: null };
    }

    const result = engine.applyEdits(effectiveEdits);
    const failed = result.failed || [];
    const changed = effectiveEdits.length - failed.length;
    if (changed <= 0) {
      return { changed: 0, failed, bytes: null };
    }

    let finalBytes = result.bytes;

    // Reload clean PDFium document on result.bytes to apply vertical paragraph shifts,
    // insert any newly wrapped continuation lines, and run visual line layout repair
    engine.destroy();
    engine = await PdfiumTextEngine.create(
      VENDOR_PATHS.pdfiumWasmUrl,
      finalBytes,
      VENDOR_PATHS.fontAssetsUrl
    );

    let layoutModified = false;

    for (const [pageIndex, plan] of postPlansByPage.entries()) {
      const pagePtr = engine.page(pageIndex);
      if (!pagePtr) continue;

      // Apply vertical paragraph shifts & insert extra wrapped lines (bottom-to-top if multiple)
      const ops = [...plan.paragraphOps].sort((a, b) => a.lastOrigPdfBottom - b.lastOrigPdfBottom);
      for (const op of ops) {
        const deltaY = op.deltaLines * op.lineStep; // >0 shifts lower content down (PDF y decreases)
        const fs = op.fontSize;
        const thresholdTop = op.lastOrigPdfBottom + fs * 0.25;

        if (Math.abs(deltaY) > 0.2) {
          const objCount = engine.m.FPDFPage_CountObjects(pagePtr);
          let lowestBodyBottom = op.lastOrigPdfBottom;
          let highestFooterTop = plan.box.bottom + 14;
          const candidates = [];

          for (let k = 0; k < objCount; k++) {
            const oPtr = engine.m.FPDFPage_GetObject(pagePtr, k);
            const b = engine.objectBounds(oPtr);
            if (!b) continue;
            const h = b.top - b.bottom;
            if (h > plan.box.height * 0.85) continue;
            if (b.top < thresholdTop) {
              const isFooter = b.top < plan.box.bottom + 46 && h < 24;
              if (isFooter) {
                highestFooterTop = Math.max(highestFooterTop, b.top);
              } else {
                lowestBodyBottom = Math.min(lowestBodyBottom, b.bottom);
              }
              candidates.push({ oPtr, isFooter });
            }
          }

          const keepFooterPinned =
            deltaY < 0 || lowestBodyBottom - deltaY >= highestFooterTop + 5;

          for (const c of candidates) {
            if (c.isFooter && keepFooterPinned) continue;
            engine.m.FPDFPageObj_Transform(c.oPtr, 1, 0, 0, 1, 0, -deltaY);
            if (engine.m.FPDFPageObj_TransformClipPath) {
              engine.m.FPDFPageObj_TransformClipPath(c.oPtr, 1, 0, 0, 1, 0, -deltaY);
            }
            layoutModified = true;
          }

          // Keep in-memory visual line anchors below threshold synchronized
          for (const L of plan.lines) {
            if (L.origPdfBottom < thresholdTop - fs * 0.35) {
              L.origPdfBottom -= deltaY;
              for (const it of L.items) {
                it.anchorF -= deltaY;
              }
            }
          }
        }

        // Insert newly wrapped continuation line objects at the bottom of the paragraph
        if (op.extraTexts.length > 0) {
          const liveRuns = engine.readPage(pageIndex, 0);
          const liveTemplateRun =
            liveRuns.find(
              (r) =>
                r.members?.[0] &&
                Math.abs(r.members[0].matrix.e - op.firstAnchorE) <= 3 &&
                Math.abs(r.members[0].matrix.f - op.firstAnchorF) <= 3
            ) ||
            liveRuns.find(
              (r) =>
                r.fontName === op.templateMeta.fontName &&
                r.bold === op.templateMeta.bold &&
                r.italic === op.templateMeta.italic
            ) ||
            null;

          const scaleY = op.templateMeta.scaleY || 1;
          const baseTextFontSize = op.templateMeta.textFontSize || op.fontSize / scaleY;

          for (let eIdx = 0; eIdx < op.extraTexts.length; eIdx++) {
            const lineStr = op.extraTexts[eIdx];
            let fontPtr = null;
            let textToWrite = lineStr;

            if (liveTemplateRun) {
              const resolvedFont = engine.resolveTargetFontForRun(pageIndex, liveTemplateRun, {
                newText: lineStr,
                colorOverride: op.colorHex,
              });
              fontPtr = resolvedFont.fontPtr;
              textToWrite = resolvedFont.text;
            } else {
              textToWrite = normalizeCjkUnits(lineStr);
              const style = {
                fontFamily: op.templateMeta.fontFamily,
                bold: op.templateMeta.bold,
                italic: op.templateMeta.italic,
                fontSize: op.fontSize,
                color: op.colorHex,
              };
              fontPtr =
                engine.loadFallbackFont(op.templateMeta, style) ||
                engine.m.FPDFText_LoadStandardFont(engine.docPtr, standardPdfFontName(style));
            }
            if (!fontPtr) continue;

            const newObj = engine.m.FPDFPageObj_CreateTextObj(
              engine.docPtr,
              fontPtr,
              Math.max(0.5, baseTextFontSize)
            );
            if (!newObj) continue;

            if (!engine.setObjectText(newObj, textToWrite)) {
              engine.m.FPDFPageObj_Destroy(newObj);
              continue;
            }
            const { r, g, b } = hexToRgb255(op.colorHex);
            engine.m.FPDFPageObj_SetFillColor(newObj, r, g, b, 255);

            const targetF = op.lastAnchorF - (eIdx + 1) * op.lineStep;
            const mat = {
              a: scaleY,
              b: 0,
              c: 0,
              d: op.templateMeta.matD || scaleY,
              e: op.contAnchorE,
              f: targetF,
            };
            engine.setObjectMatrix(newObj, mat);
            engine.m.FPDFPage_InsertObject(pagePtr, newObj);

            const isJustifiedExtra = op.isParaJustified && eIdx < op.extraTexts.length - 1;
            const synthLine = {
              items: [
                {
                  directObjPtr: newObj,
                  anchorE: op.contAnchorE,
                  anchorF: targetF,
                  pdfLeft: op.contLeft,
                  pdfRight: op.paraRight,
                  fontSize: op.fontSize,
                  run: null,
                },
              ],
              maxFontSize: op.fontSize,
              origLeft: op.contLeft,
              origRight: op.paraRight,
              origWidth: Math.max(1, op.paraRight - op.contLeft),
              origPdfBottom: targetF,
              isJustifiedFullLine: isJustifiedExtra,
              targetRight: op.paraRight,
            };
            plan.lines.push(synthLine);
            plan.targetLinesSet.add(synthLine);
            layoutModified = true;
          }
        }

        if (op.extraTexts.length > 0 || Math.abs(deltaY) > 0.2) {
          engine.m.FPDFPage_GenerateContent(pagePtr);
          engine.reloadTextPage(pageIndex);
        }
      }

      if (postRepairVisualLinesOnPage(engine, pageIndex, plan, plan.targetLinesSet)) {
        layoutModified = true;
      }
    }

    if (layoutModified) {
      finalBytes = engine.save();
    }

    return {
      changed,
      failed,
      bytes: finalBytes,
    };
  } finally {
    engine?.destroy();
  }
}

/**
 * Commits interactive `✏️ Edit Text` original edits directly into the underlying PDF
 * with full font, sibling, margin, justification, and paragraph-wrap preservation.
 */
export async function commitOriginalEditsWithLayout(core, { strictBlack = false } = {}) {
  const pending = core.getOriginalEdits ? core.getOriginalEdits() : [];
  const sourceBytes = core.getSourceBytes ? core.getSourceBytes() : null;
  if (!pending.length || !sourceBytes) {
    return { changed: 0, failed: [], bytes: null };
  }

  const normalizedEdits = pending.map((ed) => ({
    ...ed,
    colorOverride:
      ed.colorOverride ?? (strictBlack && isDarkInk(ed.color) ? "#000000" : undefined),
    pageRotation: core.getPages()[ed.pageIndex]?.rotation || 0,
  }));

  return await applyEditsWithLayoutPreservation(sourceBytes, core.getPages(), normalizedEdits);
}

export async function replaceTextWithFallback(
  core,
  { find, replace, pageIndex = null, caseSensitive = false, strictBlack = true }
) {
  let baseBytes = core.getSourceBytes ? core.getSourceBytes() : null;
  if (!baseBytes) {
    baseBytes = await core.exportPdf();
  } else if (core.getOriginalEdits?.().length > 0) {
    const pre = await commitOriginalEditsWithLayout(core, { strictBlack });
    if (pre.bytes) baseBytes = pre.bytes;
  }

  const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const rx = new RegExp(escaped, caseSensitive ? "g" : "ig");

  let engine;
  const edits = [];
  try {
    engine = await PdfiumTextEngine.create(
      VENDOR_PATHS.pdfiumWasmUrl,
      baseBytes,
      VENDOR_PATHS.fontAssetsUrl
    );
    for (const page of core.getPages()) {
      if (pageIndex !== null && page.index !== pageIndex) continue;
      const pageRuns = engine.readPage(page.index, page.rotation || 0);
      for (const run of pageRuns) {
        rx.lastIndex = 0;
        if (!rx.test(run.text)) continue;
        rx.lastIndex = 0;
        let newText = run.text.replace(rx, replace);
        newText = cleanEditedLineText(newText, replace);
        if (newText !== run.text) {
          edits.push({
            ...run,
            pageIndex: page.index,
            originalText: run.text,
            newText,
            background: "#ffffff",
            colorOverride: strictBlack && isDarkInk(run.color) ? "#000000" : undefined,
            pageRotation: page.rotation || 0,
          });
        }
      }
    }
  } finally {
    engine?.destroy();
  }

  let pdfiumChanged = 0;
  let pdfiumFailed = [];
  let updatedBytes = null;

  if (edits.length > 0) {
    const res = await applyEditsWithLayoutPreservation(baseBytes, core.getPages(), edits);
    pdfiumChanged = res.changed;
    pdfiumFailed = res.failed || [];
    updatedBytes = res.bytes;
  }

  if (pdfiumChanged > 0 && pdfiumFailed.length === 0) {
    return {
      mode: "pdfium",
      changed: pdfiumChanged,
      fallbackChanged: 0,
      bytes: updatedBytes,
    };
  }

  const fallbackTargets = [];
  if (pdfiumFailed.length > 0) {
    for (const f of pdfiumFailed) {
      fallbackTargets.push({
        pageIndex: f.pageIndex,
        x: f.x,
        y: f.y,
        width: f.w,
        height: f.h,
        fontSize: Math.round(f.fontSize || 10),
        newText: f.newText,
        color: strictBlack && isDarkInk(f.color) ? "#000000" : f.color || "#000000",
        fontFamily: f.fontFamily || "helvetica",
      });
    }
  } else if (pdfiumChanged === 0 && core.pdf) {
    const jsMatches = await findFallbackTextMatches(core.pdf, core.getPages(), find, {
      pageIndex,
      caseSensitive,
    });
    for (const m of jsMatches) {
      rx.lastIndex = 0;
      let newText = m.text.replace(rx, replace);
      newText = cleanEditedLineText(newText, replace);
      fallbackTargets.push({
        pageIndex: m.pageIndex,
        x: m.x,
        y: m.y,
        width: m.width,
        height: m.height,
        fontSize: m.fontSize,
        newText,
        color: "#000000",
        fontFamily: "helvetica",
      });
    }
  }

  return {
    mode: pdfiumChanged > 0 ? "hybrid" : "fallback",
    changed: pdfiumChanged,
    fallbackChanged: fallbackTargets.length,
    fallbackTargets,
    bytes: updatedBytes,
  };
}

export async function insertAroundWithPdfium(
  core,
  { anchor, insertText, position = "after", pageIndex = null, strictBlack = true }
) {
  let baseBytes = core.getSourceBytes ? core.getSourceBytes() : null;
  if (!baseBytes) {
    baseBytes = await core.exportPdf();
  } else if (core.getOriginalEdits?.().length > 0) {
    const pre = await commitOriginalEditsWithLayout(core, { strictBlack });
    if (pre.bytes) baseBytes = pre.bytes;
  }

  const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const rx = new RegExp(escaped, "i");

  let engine;
  const edits = [];
  try {
    engine = await PdfiumTextEngine.create(
      VENDOR_PATHS.pdfiumWasmUrl,
      baseBytes,
      VENDOR_PATHS.fontAssetsUrl
    );
    for (const page of core.getPages()) {
      if (pageIndex !== null && page.index !== pageIndex) continue;
      for (const run of engine.readPage(page.index, page.rotation || 0)) {
        if (!rx.test(run.text)) continue;
        const newText = run.text.replace(rx, (matched) =>
          position === "before" ? `${insertText} ${matched}` : `${matched} ${insertText}`
        );
        edits.push({
          ...run,
          pageIndex: page.index,
          originalText: run.text,
          newText,
          background: "#ffffff",
          colorOverride: strictBlack && isDarkInk(run.color) ? "#000000" : undefined,
          pageRotation: page.rotation || 0,
        });
        break;
      }
      if (edits.length) break;
    }
  } finally {
    engine?.destroy();
  }

  if (!edits.length) return { changed: 0, bytes: null };
  const res = await applyEditsWithLayoutPreservation(baseBytes, core.getPages(), edits);
  return { changed: res.changed, bytes: res.changed > 0 ? res.bytes : null };
}

export async function unifyFontsWithPdfium(core, targetFont) {
  let baseBytes = core.getSourceBytes ? core.getSourceBytes() : null;
  if (!baseBytes) {
    baseBytes = await core.exportPdf();
  } else if (core.getOriginalEdits?.().length > 0) {
    const pre = await commitOriginalEditsWithLayout(core, { strictBlack: false });
    if (pre.bytes) baseBytes = pre.bytes;
  }

  let engine;
  try {
    engine = await PdfiumTextEngine.create(
      VENDOR_PATHS.pdfiumWasmUrl,
      baseBytes,
      VENDOR_PATHS.fontAssetsUrl
    );

    const edits = [];
    const linesByPage = new Map();

    for (const page of core.getPages()) {
      const rot = page.rotation || 0;
      const runs = engine.readPage(page.index, rot);
      if (rot === 0) {
        const box = engine.box(page.index);
        if (box) {
          const vLines = groupOrigRunsIntoVisualLines(runs, box);
          markJustifiedLinesOnPage(vLines, page.width);
          linesByPage.set(page.index, { box, lines: vLines, pageWidth: page.width });
        }
      }
      for (const run of runs) {
        if (!run.text.trim()) continue;
        edits.push({
          ...run,
          pageIndex: page.index,
          originalText: run.text,
          newText: normalizeCjkUnits(run.text),
          fontFamilyOverride: targetFont,
          fontSizeOverride: run.fontSize,
          pageRotation: rot,
        });
      }
    }

    if (!edits.length) return { changed: 0, failed: 0, bytes: null };
    const result = engine.applyEdits(edits);
    const changed = edits.length - result.failed.length;
    if (changed <= 0) {
      return { changed: 0, failed: result.failed.length, bytes: null };
    }

    let finalBytes = result.bytes;

    engine.destroy();
    engine = await PdfiumTextEngine.create(
      VENDOR_PATHS.pdfiumWasmUrl,
      finalBytes,
      VENDOR_PATHS.fontAssetsUrl
    );

    let layoutAdjusted = false;
    for (const [pageIndex, pagePlan] of linesByPage.entries()) {
      if (postRepairVisualLinesOnPage(engine, pageIndex, pagePlan, null)) {
        layoutAdjusted = true;
      }
    }

    if (layoutAdjusted) {
      finalBytes = engine.save();
    }

    return {
      changed,
      failed: result.failed.length,
      bytes: finalBytes,
    };
  } finally {
    engine?.destroy();
  }
}

async function drawObjectsOnPdfLibDoc(pdfDoc, pagesMeta, objectsPages) {
  const { StandardFonts, rgb, degrees } = window.PDFLib;
  const fontCache = new Map();
  const getFont = async (family, bold, italic) => {
    const key = `${family}:${bold ? 1 : 0}:${italic ? 1 : 0}`;
    if (fontCache.has(key)) return fontCache.get(key);
    let std = StandardFonts.Helvetica;
    if (family === "times") {
      std =
        bold && italic
          ? StandardFonts.TimesRomanBoldItalic
          : bold
          ? StandardFonts.TimesRomanBold
          : italic
          ? StandardFonts.TimesRomanItalic
          : StandardFonts.TimesRoman;
    } else if (family === "courier") {
      std =
        bold && italic
          ? StandardFonts.CourierBoldOblique
          : bold
          ? StandardFonts.CourierBold
          : italic
          ? StandardFonts.CourierOblique
          : StandardFonts.Courier;
    } else {
      std =
        bold && italic
          ? StandardFonts.HelveticaBoldOblique
          : bold
          ? StandardFonts.HelveticaBold
          : italic
          ? StandardFonts.HelveticaOblique
          : StandardFonts.Helvetica;
    }
    const f = await pdfDoc.embedFont(std);
    fontCache.set(key, f);
    return f;
  };

  for (let i = 0; i < objectsPages.length; i++) {
    const pageObj = objectsPages[i];
    const pdfPage = pagesMeta[i];
    if (!pdfPage) continue;

    const rot = ((pageObj.sourceRotation || 0) + (pageObj.rotation || 0)) % 360;
    const pw = pageObj.width;
    const ph = pageObj.height;

    for (const obj of pageObj.objects || []) {
      const opacity = obj.opacity ?? 1;
      if (obj.type === "shape") {
        const rect = displayRectToPdf({ x: obj.x, y: obj.y, w: obj.w, h: obj.h }, rot, pw, ph);
        const fillRgb = obj.fill ? hexToRgb01(obj.fill) : null;
        const strokeRgb = obj.stroke ? hexToRgb01(obj.stroke) : null;
        pdfPage.drawRectangle({
          x: rect.x,
          y: rect.y,
          width: rect.w,
          height: rect.h,
          color: fillRgb ? rgb(fillRgb.r, fillRgb.g, fillRgb.b) : undefined,
          borderColor: strokeRgb ? rgb(strokeRgb.r, strokeRgb.g, strokeRgb.b) : undefined,
          borderWidth: obj.strokeWidth || 0,
          opacity,
        });
      } else if (obj.type === "image" && obj.src) {
        const bytes = await fetch(obj.src).then((r) => r.arrayBuffer());
        const img = /jpe?g/i.test(obj.src)
          ? await pdfDoc.embedJpg(bytes)
          : await pdfDoc.embedPng(bytes);
        const pt = displayToPdf(obj.x, obj.y + obj.h, rot, pw, ph);
        pdfPage.drawImage(img, {
          x: pt.x,
          y: pt.y,
          width: obj.w,
          height: obj.h,
          rotate: degrees(rot),
          opacity,
        });
      } else if (obj.type === "text") {
        const font = await getFont(obj.fontFamily || "helvetica", obj.bold, obj.italic);
        const size = obj.fontSize || 10;
        const c = hexToRgb01(obj.color || "#000000");
        const lines = sanitizeForWinAnsi(obj.text || "").split(/\r?\n/);
        lines.forEach((line, idx) => {
          const pt = displayToPdf(obj.x, obj.y + size * 0.9 + idx * size * 1.25, rot, pw, ph);
          pdfPage.drawText(line, {
            x: pt.x,
            y: pt.y,
            size,
            font,
            color: rgb(c.r, c.g, c.b),
            rotate: degrees(rot),
            opacity,
          });
        });
      }
    }
  }
}

/**
 * Exports the final PDF:
 * 1) Applies format-preserving PDFium original text edits (or fallback overlays)
 * 2) Preserves & populates AcroForm fields when present (with optional flatten)
 * 3) Falls back to high-DPI rasterized export if the PDF is permissions-encrypted
 */
export async function exportHybridPdf(core, { formFields = [], formValues = {}, flattenForms = false } = {}) {
  let prepared;
  if (core.getOriginalEdits?.().length > 0 && core.getSourceBytes?.()) {
    const layoutRes = await commitOriginalEditsWithLayout(core, { strictBlack: false });
    if (layoutRes.bytes && (!layoutRes.failed || layoutRes.failed.length === 0)) {
      prepared = { bytes: layoutRes.bytes, pages: core.pages };
    } else {
      prepared = await core.prepareOriginalEdits();
    }
  } else {
    prepared = await core.prepareOriginalEdits();
  }

  const hasForms = formFields.length > 0 && window.PDFLib;

  // Path A: AcroForm-preserving export (modifies loaded PDFDocument directly without copyPages)
  if (hasForms) {
    try {
      const pdfDoc = await window.PDFLib.PDFDocument.load(prepared.bytes, {
        ignoreEncryption: true,
        updateMetadata: false,
        throwOnInvalidObject: false,
      });
      if (!pdfDoc.isEncrypted) {
        const form = pdfDoc.getForm();
        const helvetica = await pdfDoc.embedFont(window.PDFLib.StandardFonts.Helvetica);
        for (const meta of formFields) {
          const val = formValues[meta.name];
          try {
            if (meta.type === "checkbox") {
              const cb = form.getCheckBox(meta.name);
              if (val) cb.check();
              else cb.uncheck();
            } else if (meta.type === "dropdown") {
              const dd = form.getDropdown(meta.name);
              if (val) dd.select(String(val));
            } else if (meta.type === "radio") {
              const rg = form.getRadioGroup(meta.name);
              if (val) rg.select(String(val));
            } else if (meta.type === "text") {
              const tf = form.getTextField(meta.name);
              tf.setText(val ? sanitizeForWinAnsi(val) : "");
            }
          } catch (err) {
            console.warn(`Form field "${meta.name}" warning:`, err);
          }
        }
        try {
          form.updateFieldAppearances(helvetica);
          if (flattenForms) form.flatten();
        } catch (err) {
          console.warn("Form appearance warning:", err);
        }

        await drawObjectsOnPdfLibDoc(pdfDoc, pdfDoc.getPages(), prepared.pages);
        return { bytes: await pdfDoc.save(), mode: "acroform" };
      }
    } catch (err) {
      console.warn("AcroForm direct save fell back:", err);
    }
  }

  // Path B: If format-preserving prepared.bytes already succeeded and there are no placed overlays,
  // or draw overlays directly onto prepared.bytes via pdf-lib
  const hasPlacedObjects = (prepared.pages || []).some((p) => p.objects && p.objects.length > 0);
  if (!hasPlacedObjects && prepared.bytes) {
    return { bytes: new Uint8Array(prepared.bytes), mode: "standard" };
  }

  if (window.PDFLib && prepared.bytes) {
    try {
      const pdfDoc = await window.PDFLib.PDFDocument.load(prepared.bytes, {
        ignoreEncryption: true,
        updateMetadata: false,
        throwOnInvalidObject: false,
      });
      if (!pdfDoc.isEncrypted) {
        await drawObjectsOnPdfLibDoc(pdfDoc, pdfDoc.getPages(), prepared.pages);
        return { bytes: await pdfDoc.save(), mode: "standard" };
      }
    } catch {
      // Fall through to core.exportPdf / raster fallback
    }
  }

  try {
    const bytes = await core.exportPdf();
    return { bytes, mode: "standard" };
  } catch (err) {
    if (!/encrypted/i.test(err?.message || "") || !core.pdf || !window.PDFLib) {
      throw err;
    }
    const { PDFDocument } = window.PDFLib;
    const unlockedDoc = await PDFDocument.create();
    const pages = prepared.pages;

    for (let i = 0; i < pages.length; i++) {
      const pMeta = pages[i];
      const pdfJsPage = await core.pdf.getPage((pMeta.sourceIndex ?? i) + 1);
      const viewport = pdfJsPage.getViewport({ scale: 2, rotation: pMeta.rotation || 0 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await pdfJsPage.render({ canvasContext: ctx, viewport }).promise;

      const jpgDataUrl = canvas.toDataURL("image/jpeg", 0.92);
      const jpgBytes = await fetch(jpgDataUrl).then((r) => r.arrayBuffer());
      const embedded = await unlockedDoc.embedJpg(jpgBytes);
      const newPage = unlockedDoc.addPage([pMeta.width, pMeta.height]);
      newPage.drawImage(embedded, { x: 0, y: 0, width: pMeta.width, height: pMeta.height });
    }

    await drawObjectsOnPdfLibDoc(unlockedDoc, unlockedDoc.getPages(), pages);
    return { bytes: await unlockedDoc.save(), mode: "unlocked-raster" };
  }
}
