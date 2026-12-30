import { PdfiumTextEngine } from "../vendor/original-edit/core.bundle.js";
import { VENDOR_PATHS } from "./pdf-engine.js";

/**
 * SpeechDocumentMatcher:
 * Extracts the live vocabulary (text lines, sliding 1..8-word n-grams, acronyms,
 * and AcroForm field names/options) from the open PDF and snaps noisy ASR spoken
 * target phrases (e.g. "port able water" -> "portable water", "chlorine nation" -> "Chlorination",
 * "full name" -> "Full Name") to real PDF content with confidence scoring.
 */

function normalizePlain(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/['’‘"“”.,;:!?()[\]{}<>/\\_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function collapseAllSpaces(str) {
  return normalizePlain(str).replace(/\s+/g, "");
}

/**
 * Lightweight phonetic skeleton for English/technical words so ASR homophones
 * ("chlorine nation" <-> "chlorination", "sing a pore" <-> "singapore",
 *  "fill ip" <-> "philip", "al gor ism" <-> "algorism") score high similarity.
 */
function phoneticSkeleton(str) {
  let s = collapseAllSpaces(str);
  if (!s) return "";
  // Preserve non-ASCII (e.g. Chinese characters) directly
  if (/[^\x00-\x7f]/.test(s)) return s;
  s = s
    .replace(/ph/g, "f")
    .replace(/tion|sion|shun/g, "xn")
    .replace(/ck|q/g, "k")
    .replace(/ce|ci|cy/g, "s")
    .replace(/c/g, "k")
    .replace(/dg/g, "j")
    .replace(/gh/g, "")
    .replace(/wr/g, "r")
    .replace(/kn/g, "n")
    .replace(/wh/g, "w")
    .replace(/([a-z])\1+/g, "$1");
  // Keep leading vowel if word starts with vowel, strip internal unstressed vowels
  return s[0] + s.slice(1).replace(/[aeiouy]/g, "");
}

function levenshteinDistance(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > Math.max(m, n) * 0.62) {
    return Math.max(m, n);
  }

  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function editSimilarity(a, b) {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - levenshteinDistance(a, b) / maxLen);
}

export function computePhraseSimilarity(spoken, candidate) {
  const normA = normalizePlain(spoken);
  const normB = normalizePlain(candidate);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  const colA = normA.replace(/\s+/g, "");
  const colB = normB.replace(/\s+/g, "");
  // Compound word split by ASR ("port able water" === "portable water", "d w d s" === "dwds")
  if (colA === colB && colA.length >= 2) {
    return 0.97;
  }

  const plainSim = editSimilarity(normA, normB);
  const collapsedSim = editSimilarity(colA, colB);
  const skelA = phoneticSkeleton(normA);
  const skelB = phoneticSkeleton(normB);
  const phonSim = skelA.length >= 3 && skelB.length >= 3 ? editSimilarity(skelA, skelB) : collapsedSim;

  return plainSim * 0.45 + collapsedSim * 0.35 + phonSim * 0.2;
}

/**
 * Extracts lines and candidate phrases per page from the open PDF (using PDFium runs
 * with PDF.js fallback for rotated/XObject text) so speech commands can match real PDF text.
 */
export async function buildPdfSpeechIndex(core, formFields = []) {
  const pages = core.getPages ? core.getPages() : [];
  const linesByPage = new Map();
  let totalRuns = 0;

  const sourceBytes = core.getSourceBytes ? core.getSourceBytes() : null;
  if (sourceBytes && pages.length > 0) {
    let engine;
    try {
      engine = await PdfiumTextEngine.create(
        VENDOR_PATHS.pdfiumWasmUrl,
        sourceBytes,
        VENDOR_PATHS.fontAssetsUrl
      );
      for (const p of pages) {
        const runs = engine.readPage(p.index, p.rotation || 0);
        const texts = runs.map((r) => String(r.text || "").trim()).filter(Boolean);
        totalRuns += texts.length;
        linesByPage.set(p.index, texts);
      }
    } catch {
      // Fall back to PDF.js textContent below
    } finally {
      engine?.destroy();
    }
  }

  if (totalRuns === 0 && core.pdf) {
    for (const p of pages) {
      try {
        const pdfPage = await core.pdf.getPage((p.sourceIndex ?? p.index) + 1);
        const tc = await pdfPage.getTextContent();
        const texts = tc.items.map((it) => String(it.str || "").trim()).filter(Boolean);
        linesByPage.set(p.index, texts);
      } catch {
        linesByPage.set(p.index, []);
      }
    }
  }

  // Also include any live placed text objects (such as CJK OCR text overlays)
  for (const p of pages) {
    if (!Array.isArray(p.objects) || !p.objects.length) continue;
    const overlayTexts = p.objects
      .filter((o) => o && o.type === "text" && String(o.text || "").trim())
      .map((o) => String(o.text).trim());
    if (overlayTexts.length > 0) {
      const existing = linesByPage.get(p.index) || [];
      linesByPage.set(p.index, [...existing, ...overlayTexts]);
    }
  }

  return {
    linesByPage,
    formFields: Array.isArray(formFields) ? formFields : [],
  };
}

/**
 * Finds the best matching substring actually present inside the open PDF's text runs.
 */
export function matchSpokenPhraseInPdf(spokenPhrase, speechIndex, { pageIndex = null } = {}) {
  const query = String(spokenPhrase || "").trim();
  if (!query || !speechIndex?.linesByPage) {
    return { matched: query, score: 0, exact: false };
  }

  const queryLower = query.toLowerCase();
  const queryWords = normalizePlain(query).split(/\s+/).filter(Boolean);
  const minWin = Math.max(1, queryWords.length - 2);
  const maxWin = Math.min(12, Math.max(queryWords.length + 2, 3));

  const targetPages =
    pageIndex !== null && speechIndex.linesByPage.has(pageIndex)
      ? [pageIndex]
      : [...speechIndex.linesByPage.keys()];

  // 1. Fast exact case-insensitive substring check (preserves exact casing in PDF!)
  for (const pIdx of targetPages) {
    for (const line of speechIndex.linesByPage.get(pIdx) || []) {
      const pos = line.toLowerCase().indexOf(queryLower);
      if (pos !== -1) {
        return {
          matched: line.slice(pos, pos + query.length),
          score: 1.0,
          exact: true,
          pageIndex: pIdx,
        };
      }
    }
  }

  // 2. Sliding word-window fuzzy & phonetic match across PDF runs
  let bestCandidate = null;
  let bestScore = 0;
  let bestPage = null;
  const seen = new Set();

  for (const pIdx of targetPages) {
    for (const line of speechIndex.linesByPage.get(pIdx) || []) {
      // Tokenize preserving original slice offsets so punctuation/casing inside the PDF run is exact
      const tokenMatches = [...line.matchAll(/[^\s]+/g)];
      if (!tokenMatches.length) continue;

      for (let i = 0; i < tokenMatches.length; i++) {
        for (let w = minWin; w <= maxWin && i + w <= tokenMatches.length; w++) {
          const startIdx = tokenMatches[i].index;
          const lastTok = tokenMatches[i + w - 1];
          const endIdx = lastTok.index + lastTok[0].length;
          // Trim outer punctuation from candidate window while keeping internal punctuation/hyphens
          const rawSlice = line
            .slice(startIdx, endIdx)
            .replace(/^[.,;:!?()[\]"'“”‘’]+|[.,;:!?()[\]"'“”‘’]+$/g, "");
          if (!rawSlice || seen.has(rawSlice)) continue;
          seen.add(rawSlice);

          const score = computePhraseSimilarity(query, rawSlice);
          if (score > bestScore) {
            bestScore = score;
            bestCandidate = rawSlice;
            bestPage = pIdx;
          }
        }
      }
    }
  }

  return {
    matched: bestCandidate || query,
    score: bestScore,
    exact: false,
    pageIndex: bestPage,
  };
}

function matchSpokenFormField(fieldQuery, formFields, { typeFilter = null } = {}) {
  const candidates = typeFilter
    ? formFields.filter((f) => f.type === typeFilter)
    : formFields;
  if (!candidates.length) return { field: null, score: 0 };

  const qLower = String(fieldQuery || "").toLowerCase().trim();
  for (const f of candidates) {
    if (f.name.toLowerCase() === qLower) {
      return { field: f, score: 1.0, exact: true };
    }
  }

  let best = null;
  let bestScore = 0;
  for (const f of candidates) {
    const subBoost =
      f.name.toLowerCase().includes(qLower) || qLower.includes(f.name.toLowerCase()) ? 0.12 : 0;
    const score = Math.min(0.99, computePhraseSimilarity(fieldQuery, f.name) + subBoost);
    if (score > bestScore) {
      bestScore = score;
      best = f;
    }
  }
  return { field: best, score: bestScore, exact: false };
}

/**
 * Resolves a parsed spoken command against the live open PDF vocabulary.
 * Returns:
 * - `command`: snapped command object
 * - `confidence`: "high" (auto-execute), "medium" (ask 1-click confirmation), or "low"
 * - `snaps`: list of `{ from, to, score }` target snaps performed
 * - `formatted`: clean canonical command string for `#verbal-command-input`
 */
export function resolveSpokenCommandAgainstPdf(cmd, speechIndex) {
  if (!cmd || cmd.type === "empty" || cmd.type === "unknown") {
    return { command: cmd, confidence: "low", snaps: [], formatted: cmd?.raw || "" };
  }

  const next = { ...cmd };
  const snaps = [];
  let confidence = "high";

  const snapPdfTarget = (propName) => {
    const origVal = next[propName];
    if (!origVal) return;
    const res = matchSpokenPhraseInPdf(origVal, speechIndex, { pageIndex: next.pageIndex ?? null });
    if (res.exact) return;

    if (res.score >= 0.80 && res.matched) {
      if (res.matched !== origVal) {
        snaps.push({ from: origVal, to: res.matched, score: res.score });
        next[propName] = res.matched;
      }
    } else if (res.score >= 0.56 && res.matched) {
      snaps.push({ from: origVal, to: res.matched, score: res.score });
      next[propName] = res.matched;
      confidence = "medium";
    } else {
      confidence = "medium";
    }
  };

  if (next.type === "replace" || next.type === "delete_text" || next.type === "highlight") {
    snapPdfTarget("find");
  } else if (next.type === "insert_around") {
    snapPdfTarget("anchor");
  } else if (next.type === "fill_field") {
    const m = matchSpokenFormField(next.field, speechIndex.formFields);
    if (m.field && m.score >= 0.56) {
      if (!m.exact && m.field.name !== next.field) {
        snaps.push({ from: next.field, to: m.field.name, score: m.score });
      }
      next.field = m.field.name;
      if (m.score < 0.76) confidence = "medium";

      // Also fuzzy-snap dropdown/radio option value if applicable
      if ((m.field.type === "dropdown" || m.field.type === "radio") && Array.isArray(m.field.options)) {
        let bestOpt = null;
        let bestOptScore = 0;
        for (const opt of m.field.options) {
          const s = computePhraseSimilarity(next.value, opt);
          if (s > bestOptScore) {
            bestOptScore = s;
            bestOpt = opt;
          }
        }
        if (bestOpt && bestOptScore >= 0.55 && bestOpt !== next.value) {
          snaps.push({ from: next.value, to: bestOpt, score: bestOptScore });
          next.value = bestOpt;
          if (bestOptScore < 0.75) confidence = "medium";
        }
      }
    } else if (speechIndex.formFields.length > 0) {
      confidence = "medium";
    }
  } else if (next.type === "check_field") {
    const m = matchSpokenFormField(next.field, speechIndex.formFields, { typeFilter: "checkbox" });
    if (m.field && m.score >= 0.55) {
      if (!m.exact && m.field.name !== next.field) {
        snaps.push({ from: next.field, to: m.field.name, score: m.score });
      }
      next.field = m.field.name;
      if (m.score < 0.75) confidence = "medium";
    } else if (speechIndex.formFields.length > 0) {
      confidence = "medium";
    }
  }

  const formatted = window.VerbalCommandParser?.formatCommand
    ? window.VerbalCommandParser.formatCommand(next)
    : "";

  return { command: next, confidence, snaps, formatted };
}
