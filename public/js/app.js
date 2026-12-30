import { PdfCanvas } from "../vendor/original-edit/core.bundle.js";
import {
  VENDOR_PATHS,
  inspectDocumentMetadata,
  findFallbackTextMatches,
  getCurrentPdfBytesPreservingForms,
  commitOriginalEditsWithLayout,
  replaceTextWithFallback,
  insertAroundWithPdfium,
  unifyFontsWithPdfium,
  exportHybridPdf,
} from "./pdf-engine.js";
import { auditDocumentFormat, autoFixDocumentFormat } from "./format-guard.js";
import { LocalSpeechRecognizer } from "./local-speech.js";
import { buildPdfSpeechIndex, resolveSpokenCommandAgainstPdf } from "./speech-matcher.js";
import {
  convertIncomingFilesToPdf,
  convertPdfToDocx,
  convertPdfToImages,
} from "./format-converter.js";
import {
  parsePageRangeSpec,
  prepareMergeItemFromFile,
  mergePdfItems,
  extractPagesFromCore,
  deletePagesFromCore,
  splitCorePdfToZip,
  rotatePagesInCore,
} from "./pdf-ops.js";
import { extractDocumentText, buildDocxFromPlainText } from "./local-ocr.js";

(() => {
  const $ = (id) => document.getElementById(id);

  // Header & File Controls
  const pdfUploadInput = $("pdf-upload-input");
  const loadSampleBtn = $("load-sample-btn");
  const emptySampleBtn = $("empty-sample-btn");
  const docFilename = $("doc-filename");
  const findReplaceBtn = $("find-replace-btn");
  const openExtractBtn = $("open-extract-btn");
  const openConvertBtn = $("open-convert-btn");
  const emptyConvertBtn = $("empty-convert-btn");
  const openPagesBtn = $("open-pages-btn");
  const emptyPagesBtn = $("empty-pages-btn");
  const undoBtn = $("undo-btn");
  const redoBtn = $("redo-btn");
  const exportPdfBtn = $("export-pdf-btn");
  const flattenCheckbox = $("flatten-forms-checkbox");

  // Verbal / Voice Controls
  const voiceMicBtn = $("voice-mic-btn");
  const voiceMicLabel = $("voice-mic-label");
  const speechLangSelect = $("speech-lang-select");
  const verbalInput = $("verbal-command-input");
  const runVerbalBtn = $("run-verbal-btn");
  const examplesToggleBtn = $("examples-toggle-btn");
  const examplesPopover = $("examples-popover");
  const verbalHelpBtn = $("verbal-help-btn");
  const voiceConfirmBar = $("voice-confirm-bar");
  const voiceConfirmText = $("voice-confirm-text");
  const voiceConfirmApply = $("voice-confirm-apply");
  const voiceConfirmEdit = $("voice-confirm-edit");
  const voiceConfirmDismiss = $("voice-confirm-dismiss");

  // Status Banner
  const statusBanner = $("status-banner");
  const statusBadge = $("status-badge");
  const statusMessage = $("status-message");
  const statusDismiss = $("status-dismiss");

  // Workspace & Stage
  const workspace = $("workspace");
  const pdfStage = $("pdf-stage");
  const dropzoneEmpty = $("dropzone-empty");
  const pdfSurface = $("pdfSurface");
  const fillSubtools = $("fill-subtools");
  const subtoolDateBtn = $("subtool-date-btn");
  const modeInstruction = $("mode-instruction");

  // Navigation, Page Rotation & Zoom
  const prevPageBtn = $("prev-page-btn");
  const nextPageBtn = $("next-page-btn");
  const pageJumpSelect = $("page-jump-select");
  const pageIndicator = $("page-indicator");
  const rotateCcwBtn = $("rotate-ccw-btn");
  const rotateCwBtn = $("rotate-cw-btn");
  const zoomOutBtn = $("zoom-out-btn");
  const zoomInBtn = $("zoom-in-btn");
  const zoomFitBtn = $("zoom-fit-btn");
  const zoomLabel = $("zoom-label");
  const togglePanelBtn = $("toggle-panel-btn");

  // Right Drawer Panels & Controls
  const editsCountBadge = $("edits-count-badge");
  const formCountBadge = $("form-count-badge");
  const formatGuardBadge = $("format-guard-badge");

  const selectedItemBar = $("selected-item-bar");
  const quickDeleteSelectedBtn = $("quick-delete-selected-btn");
  const signaturesCard = $("signatures-card");
  const savedSignaturesList = $("saved-signatures-list");
  const openSignModalBtn = $("open-sign-modal-btn");

  const toolFontSize = $("tool-font-size");
  const toolFontFamily = $("tool-font-family");
  const toolBoldBtn = $("tool-bold-btn");
  const toolItalicBtn = $("tool-italic-btn");
  const toolAlignSelect = $("tool-align-select");
  const toolTextColor = $("tool-text-color");
  const unifyFontSelect = $("unify-font-select");
  const unifyFontBtn = $("unify-font-btn");

  const editsLogList = $("edits-log-list");
  const formFieldsList = $("form-fields-list");
  const formatGuardStrict = $("format-guard-strict");
  const formatGuardList = $("format-guard-list");
  const formatAuditBtn = $("format-audit-btn");
  const formatAutofixBtn = $("format-autofix-btn");

  // Modals
  const signatureModal = $("signature-modal");
  const sigSavePlaceBtn = $("sig-save-place-btn");
  const sigTypeInput = $("sig-type-input");
  const sigTypeCanvas = $("sig-type-preview-canvas");
  const sigUploadInput = $("sig-upload-input");
  const sigRemoveBg = $("sig-remove-bg");
  const sigUploadPreviewWrap = $("sig-upload-preview-wrap");
  const sigUploadPreviewImg = $("sig-upload-preview-img");

  const findModal = $("find-modal");
  const findQueryInput = $("find-query-input");
  const replaceQueryInput = $("replace-query-input");
  const findCaseSensitive = $("find-case-sensitive");
  const findMatchesInfo = $("find-matches-info");
  const replaceAllBtn = $("replace-all-btn");

  const helpModal = $("help-modal");

  // Format Converter Modal Controls
  const convertModal = $("convert-modal");
  const convDropBox = $("conv-drop-box");
  const convFilesInput = $("conv-files-input");
  const convFilesList = $("conv-files-list");
  const convPageSize = $("conv-page-size");
  const convOrientation = $("conv-orientation");
  const convMargin = $("conv-margin");
  const convOpenInEditorBtn = $("conv-open-in-editor-btn");
  const convDownloadPdfBtn = $("conv-download-pdf-btn");
  const convNoPdfNotice = $("conv-no-pdf-notice");
  const convDocxMode = $("conv-docx-mode");
  const convExportDocxBtn = $("conv-export-docx-btn");
  const convImgFormat = $("conv-img-format");
  const convImgScope = $("conv-img-scope");
  const convImgDpi = $("conv-img-dpi");
  const convExportImgBtn = $("conv-export-img-btn");
  const convProgressStatus = $("conv-progress-status");
  let queuedConvertFiles = [];

  // Offline Text Extraction Modal Controls
  const extractModal = $("extract-modal");
  const extractScopeSelect = $("extract-scope-select");
  const extractModeSelect = $("extract-mode-select");
  const extractLangSelect = $("extract-lang-select");
  const runExtractBtn = $("run-extract-btn");
  const extractStatusMsg = $("extract-status-msg");
  const extractStatsBadge = $("extract-stats-badge");
  const extractTextOutput = $("extract-text-output");
  const extractCopyBtn = $("extract-copy-btn");
  const extractTxtBtn = $("extract-txt-btn");
  const extractDocxBtn = $("extract-docx-btn");
  let isExtractingText = false;

  // Merge & Split PDF Modal Controls
  const pagesModal = $("pages-modal");
  const mergeDropBox = $("merge-drop-box");
  const mergeFilesInput = $("merge-files-input");
  const mergeAddCurrentBtn = $("merge-add-current-btn");
  const mergeClearBtn = $("merge-clear-btn");
  const mergeFilesList = $("merge-files-list");
  const mergeOpenBtn = $("merge-open-btn");
  const mergeDownloadBtn = $("merge-download-btn");

  const splitDocInfo = $("split-doc-info");
  const splitFileInput = $("split-file-input");
  const splitControlsWrap = $("split-controls-wrap");
  const splitSelectAllBtn = $("split-select-all-btn");
  const splitClearSelBtn = $("split-clear-sel-btn");
  const splitPageChips = $("split-page-chips");
  const splitActionMode = $("split-action-mode");
  const splitRangeGroup = $("split-range-group");
  const splitRangeLabel = $("split-range-label");
  const splitRangeInput = $("split-range-input");
  const splitEveryGroup = $("split-every-group");
  const splitEveryN = $("split-every-n");
  const splitRotateGroup = $("split-rotate-group");
  const splitRotateDeg = $("split-rotate-deg");
  const splitOpenBtn = $("split-open-btn");
  const splitRunBtn = $("split-run-btn");
  const pagesProgressStatus = $("pages-progress-status");
  let queuedMergeItems = [];
  let selectedChipPages = new Set();
  let queuedConvertRotations = [];

  // State
  let primaryMode = "text-edit"; // text-edit | fill | sign
  let activeMode = "text-edit"; // text-edit | select | add-text | check | whiteout | highlight | sign
  let fillSubmode = "select";
  let fileName = "document.pdf";
  let selectedOriginal = null;
  let formFields = [];
  let formValues = {};
  let widgetsByPage = new Map();
  let savedSignatures = [];
  let pendingSignature = null;
  let docUndoBytesStack = [];
  let docRedoBytesStack = [];
  let actionLog = [];
  let isLoadingPdf = false;
  let isCommittingInlineEdit = false;
  let inlineCommitTimer = null;
  let cachedSpeechIndex = null;
  let pendingConfirmCommand = null;

  function hideVoiceConfirmBar() {
    pendingConfirmCommand = null;
    voiceConfirmBar?.classList.add("hidden");
  }

  async function getOrBuildSpeechIndex() {
    if (cachedSpeechIndex) return cachedSpeechIndex;
    if (!core.getState().pageCount) return { linesByPage: new Map(), formFields: [] };
    cachedSpeechIndex = await buildPdfSpeechIndex(core, formFields);
    return cachedSpeechIndex;
  }

  function clonePageObjects(canvasCore) {
    if (!canvasCore?.pages) return [];
    return canvasCore.pages.map((p) =>
      Array.isArray(p.objects) ? JSON.parse(JSON.stringify(p.objects)) : []
    );
  }

  function captureDocSnapshot() {
    const src = core.getSourceBytes ? core.getSourceBytes() : null;
    if (!src) return null;
    return {
      bytes: new Uint8Array(src),
      pageObjects: clonePageObjects(core),
    };
  }

  let activeSigTab = "draw";
  let activeSigStyle = "script";
  let uploadedSigResult = null;
  let lastUploadedSigFile = null;

  const drawPad = window.SignaturePadController.initDrawPad(
    $("sig-draw-canvas"),
    $("sig-clear-btn"),
    document.querySelectorAll(".sig-color-btn")
  );

  // Guard PdfCanvas inline text editor against focus-stealing pointer/double-click bubbling
  if (PdfCanvas?.prototype && !PdfCanvas.prototype._verbalInlineFocusPatched) {
    PdfCanvas.prototype._verbalInlineFocusPatched = true;

    const origOnPagePointerDown = PdfCanvas.prototype.onPagePointerDown;
    PdfCanvas.prototype.onPagePointerDown = function patchedOnPagePointerDown(e, page) {
      if (e?.target?.closest?.(".pc-orig-editor")) {
        return;
      }
      return origOnPagePointerDown.call(this, e, page);
    };

    const origBeginOriginalTextEdit = PdfCanvas.prototype.beginOriginalTextEdit;
    PdfCanvas.prototype.beginOriginalTextEdit = function patchedBeginOriginalTextEdit(page, run, ev) {
      const res = origBeginOriginalTextEdit.call(this, page, run, ev);
      const edEl = this.originalEdit?.el;
      if (edEl && !edEl._verbalStopPropBound) {
        edEl._verbalStopPropBound = true;
        // Stop pointer/mouse events from bubbling to .pc-page (which calls this.root.focus()
        // and immediately blurs/unselects the editor), while preserving default browser
        // caret placement, double-click word selection, and drag selection inside contentEditable.
        ["pointerdown", "mousedown", "click", "dblclick"].forEach((evtName) => {
          edEl.addEventListener(evtName, (evt) => {
            evt.stopPropagation();
          });
        });
      }
      return res;
    };
  }

  // Initialize PdfCanvas
  const core = new PdfCanvas(pdfSurface, {
    workerSrc: VENDOR_PATHS.workerSrc,
    pdfiumWasmUrl: VENDOR_PATHS.pdfiumWasmUrl,
    fontAssetsUrl: VENDOR_PATHS.fontAssetsUrl,
    initialZoom: "fit-width",
    accent: "#2563eb",
    onError: (err) => {
      showStatus(`PDF error: ${err?.message || err}`, "error", "ERROR");
      console.error(err);
    },
  });

  const MODE_HINTS = {
    "text-edit": "Click any sentence on the PDF to edit words directly (drag to select characters).",
    select: "Click form fields directly on the page, or drag/resize added items.",
    "add-text": "Click anywhere on a page to place a new text box.",
    check: "Click anywhere on a page to stamp a checkmark (✓).",
    whiteout: "Click anywhere to place a white cover box (ideal for scanned PDFs).",
    highlight: "Click anywhere to place a yellow highlight bar.",
    sign: "Click anywhere on a page to place your signature.",
  };

  let statusTimer = null;
  function showStatus(msg, kind = "info", badge = "INFO") {
    statusBanner.classList.remove("hidden", "error", "success");
    if (kind === "error") statusBanner.classList.add("error");
    if (kind === "success") statusBanner.classList.add("success");
    statusBadge.textContent = badge;
    statusMessage.textContent = msg;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => statusBanner.classList.add("hidden"), 7000);
  }
  statusDismiss.addEventListener("click", () => statusBanner.classList.add("hidden"));

  function logAction(kind, summary) {
    actionLog.unshift({
      kind,
      summary,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    });
    if (actionLog.length > 50) actionLog.pop();
    refreshSidebars();
  }

  function switchDrawerTab(tabName) {
    document.querySelectorAll(".drawer-tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.tab === tabName);
    });
    document.querySelectorAll(".drawer-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `panel-${tabName}`);
    });
  }

  document.querySelectorAll(".drawer-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchDrawerTab(tab.dataset.tab));
  });

  togglePanelBtn.addEventListener("click", () => {
    workspace.classList.toggle("panel-collapsed");
  });

  // Simplified Primary Mode & Submode Switching
  function setMode(nextSubmode, nextPrimary = null) {
    activeMode = nextSubmode;
    if (nextPrimary) {
      primaryMode = nextPrimary;
    } else if (nextSubmode === "text-edit") {
      primaryMode = "text-edit";
    } else if (nextSubmode === "sign") {
      primaryMode = "sign";
    } else {
      primaryMode = "fill";
      fillSubmode = nextSubmode;
    }

    document.querySelectorAll(".primary-tool-btn[data-primary]").forEach((b) => {
      b.classList.toggle("active", b.dataset.primary === primaryMode);
    });

    const showFillBar = primaryMode === "fill";
    fillSubtools.classList.toggle("hidden", !showFillBar);
    modeInstruction.classList.toggle("hidden", showFillBar);
    modeInstruction.textContent = MODE_HINTS[activeMode] || "";

    document.querySelectorAll(".subtool-pill[data-submode]").forEach((p) => {
      p.classList.toggle("active", p.dataset.submode === activeMode);
    });

    signaturesCard.classList.toggle("highlight-card", primaryMode === "sign");

    if (core.getState().pageCount) {
      core.setTool(activeMode === "text-edit" ? "text-edit" : "select");
    }
  }

  document.querySelectorAll(".primary-tool-btn[data-primary]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.primary;
      if (p === "text-edit") {
        setMode("text-edit", "text-edit");
      } else if (p === "fill") {
        setMode(fillSubmode || "select", "fill");
      } else if (p === "sign") {
        switchDrawerTab("edit");
        if (!pendingSignature) {
          if (savedSignatures.length > 0) {
            pendingSignature = savedSignatures[0];
            setMode("sign", "sign");
            showStatus("Click anywhere on the PDF to place your signature.", "info", "SIGN");
          } else {
            openSignatureModal();
          }
        } else {
          setMode("sign", "sign");
        }
      }
    });
  });

  document.querySelectorAll(".subtool-pill[data-submode]").forEach((pill) => {
    pill.addEventListener("click", () => {
      fillSubmode = pill.dataset.submode;
      setMode(fillSubmode, "fill");
      showStatus(MODE_HINTS[fillSubmode], "info", "TOOL");
    });
  });

  // Examples Popover
  examplesToggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = examplesPopover.classList.toggle("hidden");
    examplesToggleBtn.setAttribute("aria-expanded", String(!open));
  });
  document.addEventListener("click", (e) => {
    if (!examplesPopover.classList.contains("hidden") && !e.target.closest(".examples-dropdown-wrap")) {
      examplesPopover.classList.add("hidden");
      examplesToggleBtn.setAttribute("aria-expanded", "false");
    }
  });

  // Style Helpers
  function isNearBlack(hex) {
    const c = (hex || "#000000").replace("#", "");
    if (c.length !== 6) return true;
    const r = parseInt(c.slice(0, 2), 16);
    const g = parseInt(c.slice(2, 4), 16);
    const b = parseInt(c.slice(4, 6), 16);
    return r <= 75 && g <= 75 && b <= 75;
  }

  function getCurrentStyle() {
    const rawColor = toolTextColor.value || "#000000";
    return {
      fontFamily: toolFontFamily.value || "helvetica",
      fontSize: Math.max(6, Math.min(72, Number(toolFontSize.value) || 10)),
      bold: toolBoldBtn.classList.contains("active"),
      italic: toolItalicBtn.classList.contains("active"),
      color: formatGuardStrict?.checked && isNearBlack(rawColor) ? "#000000" : rawColor,
      align: toolAlignSelect.value || "left",
    };
  }

  function applyStyleToSelection() {
    const s = getCurrentStyle();
    if (selectedOriginal) {
      core.updateOriginalText({
        boldOverride: s.bold,
        italicOverride: s.italic,
        fontSizeOverride: s.fontSize,
        colorOverride: s.color,
      });
      return;
    }
    const sel = core.getSelection();
    if (sel?.type === "text") {
      core.updateSelected(s);
    }
  }

  [toolBoldBtn, toolItalicBtn].forEach((btn) => {
    btn.addEventListener("pointerdown", (e) => {
      // Keep inline .pc-orig-editor focused when toggling Bold/Italic
      if (core.originalEdit) e.preventDefault();
    });
    btn.addEventListener("click", () => {
      btn.classList.toggle("active");
      if (core.originalEdit?.el) {
        core.originalEdit.el.style.fontWeight = toolBoldBtn.classList.contains("active") ? "700" : "400";
        core.originalEdit.el.style.fontStyle = toolItalicBtn.classList.contains("active") ? "italic" : "normal";
      }
      applyStyleToSelection();
    });
  });
  [toolFontSize, toolFontFamily, toolAlignSelect, toolTextColor].forEach((el) => {
    el.addEventListener("change", applyStyleToSelection);
  });

  document.querySelectorAll(".swatch").forEach((sw) => {
    sw.addEventListener("pointerdown", (e) => {
      if (core.originalEdit) e.preventDefault();
    });
    sw.addEventListener("click", () => {
      document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
      sw.classList.add("active");
      toolTextColor.value = sw.dataset.color;
      if (core.originalEdit?.el) {
        core.originalEdit.el.style.color = sw.dataset.color;
      }
      applyStyleToSelection();
    });
  });
  toolTextColor.addEventListener("input", () => {
    document.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
  });

  // Load PDF
  async function loadPdfBytes(
    bytes,
    name,
    {
      resetHistory = true,
      preserveViewport = false,
      preserveOverlays = false,
      restoredPageObjects = null,
      silent = false,
    } = {}
  ) {
    if (isLoadingPdf) return;
    isLoadingPdf = true;
    undoBtn.disabled = true;
    redoBtn.disabled = true;

    const keepView = preserveViewport || !resetHistory;
    const prevZoom = keepView ? core.getState().zoom || 1 : null;
    const prevPage = keepView ? core.getCurrentPage() || 0 : 0;
    const prevScrollTop = keepView && core.viewport ? core.viewport.scrollTop : 0;
    const prevScrollLeft = keepView && core.viewport ? core.viewport.scrollLeft : 0;
    const overlaysToRestore =
      restoredPageObjects ?? (!resetHistory && preserveOverlays ? clonePageObjects(core) : null);

    try {
      if (!silent) {
        showStatus(`Opening "${name}"...`, "info", "LOADING");
      }
      if (resetHistory) {
        docUndoBytesStack = [];
        docRedoBytesStack = [];
        actionLog = [];
        selectedOriginal = null;
        pendingSignature = null;
      }
      fileName = name;
      docFilename.textContent = name;
      cachedSpeechIndex = null;
      hideVoiceConfirmBar();
      dropzoneEmpty.classList.add("hidden");
      pdfSurface.classList.remove("hidden");

      const savedInitialZoomOpt = core.options ? core.options.initialZoom : "fit-width";
      if (keepView && prevZoom && core.options) {
        // Prevent core.load()'s internal applyInitialZoom() RAF from bouncing to fit-width
        // and back to prevZoom (which caused a double canvas re-render flash).
        core.options.initialZoom = prevZoom;
      }
      try {
        await core.load(bytes, { fileName: name });
      } finally {
        if (keepView && prevZoom && core.options) {
          requestAnimationFrame(() => {
            if (core.options) core.options.initialZoom = savedInitialZoomOpt;
          });
        }
      }

      if (overlaysToRestore && core.pages) {
        for (let i = 0; i < Math.min(core.pages.length, overlaysToRestore.length); i++) {
          if (Array.isArray(overlaysToRestore[i]) && overlaysToRestore[i].length > 0) {
            core.pages[i].objects = JSON.parse(JSON.stringify(overlaysToRestore[i]));
            core.renderObjects?.(core.pages[i]);
          }
        }
      }

      if (keepView && prevZoom) {
        core.setZoom?.(prevZoom);
        core.setCurrentPage?.(Math.min(prevPage, Math.max(0, (core.pages?.length || 1) - 1)));
        if (core.viewport) {
          core.viewport.scrollTop = prevScrollTop;
          core.viewport.scrollLeft = prevScrollLeft;
        }
        requestAnimationFrame(() => {
          if (!core.pages?.length) return;
          core.setZoom?.(prevZoom);
          core.setCurrentPage?.(Math.min(prevPage, Math.max(0, core.pages.length - 1)));
          if (core.viewport) {
            core.viewport.scrollTop = prevScrollTop;
            core.viewport.scrollLeft = prevScrollLeft;
          }
          if (activeMode === "text-edit") {
            const p = core.pages[core.getCurrentPage() || 0];
            if (p) core.ensureTextRuns?.(p);
          }
          renderFormWidgetsOnPages();
          updateControls();
        });
      }

      const meta = await inspectDocumentMetadata(bytes, core.pdf);

      if (resetHistory) {
        formFields = meta.formFields;
        formValues = {};
        for (const f of formFields) formValues[f.name] = f.value;
      } else if (meta.formFields.length > 0 && formFields.length === 0) {
        formFields = meta.formFields;
      }
      widgetsByPage = meta.widgetsByPage;

      exportPdfBtn.disabled = false;
      findReplaceBtn.disabled = false;
      if (openExtractBtn) openExtractBtn.disabled = false;
      unifyFontBtn.disabled = false;
      formatAuditBtn.disabled = false;
      formatAutofixBtn.disabled = false;

      if (resetHistory) {
        if (meta.isLikelyScanned) {
          fillSubmode = "whiteout";
          setMode("whiteout", "fill");
        } else {
          setMode("text-edit", "text-edit");
        }
      } else {
        setMode(activeMode, primaryMode);
      }

      renderFormWidgetsOnPages();
      refreshSidebars();
      updateControls();
      runFormatAudit({ syncToolStyle: resetHistory }).catch(() => {});

      if (resetHistory && !silent) {
        if (meta.isLikelyScanned) {
          showStatus(
            `Opened "${name}" (image / scanned PDF). Click "📋 Extract Text" anytime to extract text offline, or use Fill & Mark to annotate.`,
            "info",
            "IMAGE / SCAN"
          );
        } else {
          showStatus(
            `Opened "${name}" (${core.getState().pageCount} pages${formFields.length ? `, ${formFields.length} fillable fields` : ""}).`,
            "success",
            "READY"
          );
        }
      }
    } catch (err) {
      console.error(err);
      showStatus(`Could not open PDF: ${err?.message || err}`, "error", "ERROR");
    } finally {
      isLoadingPdf = false;
      updateControls();
    }
  }

  function downloadBytesAsFile(bytes, downloadName, mimeType = "application/octet-stream") {
    const blob = new Blob([bytes], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function openOrConvertSelectedFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    // Single native PDF -> open directly
    if (
      files.length === 1 &&
      (files[0].type === "application/pdf" || /\.pdf$/i.test(files[0].name || ""))
    ) {
      const buf = await files[0].arrayBuffer();
      await loadPdfBytes(new Uint8Array(buf), files[0].name);
      return;
    }

    // Multiple files including at least one PDF -> merge offline into 1 PDF and open!
    if (
      files.length > 1 &&
      files.some((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""))
    ) {
      try {
        showStatus(`Merging ${files.length} files into a single PDF...`, "info", "MERGE");
        const prepared = [];
        for (const f of files) {
          prepared.push(
            await prepareMergeItemFromFile(f, {
              onProgress: (msg) => showStatus(msg, "info", "MERGE"),
            })
          );
        }
        const merged = await mergePdfItems(prepared, {
          onProgress: (msg) => showStatus(msg, "info", "MERGE"),
        });
        await loadPdfBytes(merged.bytes, merged.fileName);
        logAction("MERGE", `Merged ${files.length} files (${merged.pageCount} pages) → ${merged.fileName}`);
        showStatus(
          `Merged ${files.length} files (${merged.pageCount} pages) into "${merged.fileName}"!`,
          "success",
          "MERGED"
        );
      } catch (err) {
        console.error(err);
        showStatus(`Merge error: ${err?.message || err}`, "error", "MERGE");
      }
      return;
    }

    // Word (.docx/.txt/.md/.html) or Image(s) -> convert offline to PDF and open in VerbalPDF!
    try {
      showStatus(`Converting "${files[0].name}"${files.length > 1 ? ` (+${files.length - 1})` : ""} to PDF...`, "info", "CONVERT");
      const conv = await convertIncomingFilesToPdf(files, {
        pageSize: convPageSize?.value || "auto",
        orientation: convOrientation?.value || "auto",
        margin: convMargin?.value || "compact",
        onProgress: (msg) => showStatus(msg, "info", "CONVERT"),
      });
      await loadPdfBytes(conv.bytes, conv.fileName);
      logAction("CONVERT", `Converted ${files.length} ${conv.sourceKind} file(s) → ${conv.fileName}`);
      if (conv.sourceKind === "images") {
        showStatus(
          `Converted to "${conv.fileName}". Click "📋 Extract Text" anytime to copy/export text via offline OCR, or Fill & Mark to annotate.`,
          "success",
          "CONVERTED"
        );
      } else {
        showStatus(
          `Converted to "${conv.fileName}" and opened for editing! Click "⬇ Save PDF" anytime to download.`,
          "success",
          "CONVERTED"
        );
      }
    } catch (err) {
      console.error(err);
      showStatus(`Conversion error: ${err?.message || err}`, "error", "CONVERT");
    }
  }

  pdfUploadInput.addEventListener("change", async (e) => {
    const files = e.target.files;
    if (!files || !files.length) return;
    await openOrConvertSelectedFiles(files);
    pdfUploadInput.value = "";
  });

  async function loadSamplePdf() {
    if (!window.PDFLib) {
      showStatus("Sample PDF generator requires local pdf-lib.", "error", "ERROR");
      return;
    }
    const bytes = await window.SamplePDFGenerator.generateSamplePdfBytes();
    await loadPdfBytes(bytes, "Sample_Employment_Agreement.pdf");
  }
  loadSampleBtn.addEventListener("click", loadSamplePdf);
  emptySampleBtn.addEventListener("click", loadSamplePdf);

  // Drag & Drop
  pdfStage.addEventListener("dragover", (e) => {
    e.preventDefault();
    pdfStage.classList.add("drag-over");
  });
  pdfStage.addEventListener("dragleave", () => pdfStage.classList.remove("drag-over"));
  pdfStage.addEventListener("drop", async (e) => {
    e.preventDefault();
    pdfStage.classList.remove("drag-over");
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      await openOrConvertSelectedFiles(files);
    }
  });

  // Format Guard
  let auditTimer = null;
  function scheduleFormatAudit() {
    if (!core.getState().pageCount) return;
    clearTimeout(auditTimer);
    auditTimer = setTimeout(() => {
      // Defer background format audit while the user is actively editing a line or text box
      if (core.originalEdit || core.editingState || isLoadingPdf || isCommittingInlineEdit) {
        scheduleFormatAudit();
        return;
      }
      runFormatAudit({ syncToolStyle: false }).catch(() => {});
    }, 500);
  }

  async function runFormatAudit({ syncToolStyle = false } = {}) {
    if (!core.getState().pageCount) return null;
    const report = await auditDocumentFormat(core, {
      allowBlueLinks: true,
      formFields,
      formValues,
    });
    if (!report) return null;

    if (syncToolStyle && formatGuardStrict.checked) {
      toolFontSize.value = Math.round(report.bodyFontSize || 10);
      toolFontFamily.value =
        report.bodyFontFamily === "times" || report.bodyFontFamily === "courier"
          ? report.bodyFontFamily
          : "helvetica";
      toolTextColor.value = "#000000";
    }

    formatGuardBadge.classList.remove("ok", "warn");
    if (report.issuesCount === 0) {
      formatGuardBadge.classList.add("ok");
      formatGuardBadge.textContent = "Clean";
    } else {
      formatGuardBadge.classList.add("warn");
      formatGuardBadge.textContent = String(report.issuesCount);
    }

    formatGuardList.innerHTML = "";
    for (const c of report.checks) {
      const div = document.createElement("div");
      div.className = `format-check-item ${c.ok ? "ok" : "warn"}`;
      div.innerHTML = `
        <div class="format-check-head">
          <span>${escapeHtml(c.label)}</span>
          <span>${c.ok ? "✓" : "!"}</span>
        </div>
        <div class="format-check-detail">${escapeHtml(c.detail)}</div>
      `;
      formatGuardList.appendChild(div);
    }
    return report;
  }

  async function runFormatAutoFix() {
    if (!core.getState().pageCount) return;
    formatAutofixBtn.disabled = true;
    try {
      if (core.originalEdit) {
        core.finishOriginalEdit?.();
        await commitPendingInlineEditsNow();
      }
      const priorSnap = captureDocSnapshot();
      showStatus("Auto-fixing colors, font sizes, and section spacing...", "info", "FORMAT");
      const res = await autoFixDocumentFormat(core, {
        allowBlueLinks: true,
        formFields,
        formValues,
      });
      if (res.bytes) {
        if (priorSnap) {
          docUndoBytesStack.push(priorSnap);
          docRedoBytesStack = [];
        }
        await loadPdfBytes(res.bytes, fileName, {
          resetHistory: false,
          preserveViewport: true,
          preserveOverlays: true,
          silent: true,
        });
      } else if (res.placedFixed > 0) {
        core.getPages().forEach((p) => core.renderObjects?.(p));
      }
      await runFormatAudit({ syncToolStyle: true });
      if (res.fixed) {
        logAction("FORMAT", res.summary);
        showStatus(res.summary, "success", "FIXED");
      } else {
        showStatus("Document format already looks clean.", "success", "CLEAN");
      }
    } catch (err) {
      console.error(err);
      showStatus(`Auto-fix failed: ${err?.message || err}`, "error", "ERROR");
    } finally {
      formatAutofixBtn.disabled = false;
    }
  }

  formatAuditBtn.addEventListener("click", () => runFormatAudit({ syncToolStyle: false }));
  formatAutofixBtn.addEventListener("click", runFormatAutoFix);

  // PdfCanvas Events
  core.on("load", () => {
    updateControls();
    renderFormWidgetsOnPages();
  });

  core.on("pagechange", () => {
    updateControls();
  });

  async function commitPendingInlineEditsNow() {
    if (isLoadingPdf || isCommittingInlineEdit) return;
    if (core.originalEdit) return; // Still actively typing inside an inline editor box
    const pending = core.getOriginalEdits ? core.getOriginalEdits() : [];
    if (!pending.length) return;

    isCommittingInlineEdit = true;
    try {
      const priorSnap = captureDocSnapshot();
      const res = await commitOriginalEditsWithLayout(core, {
        strictBlack: Boolean(formatGuardStrict?.checked),
      });
      // If the user clicked into another line while PDFium was compiling in the background,
      // do not reload/reset the canvas mid-edit (which would flash and unselect their new line).
      // Both edits remain in core.textEdits and will commit together once they finish editing.
      if (core.originalEdit) {
        return;
      }
      if (res.changed > 0 && res.bytes) {
        if (priorSnap) {
          docUndoBytesStack.push(priorSnap);
          docRedoBytesStack = [];
        }
        selectedOriginal = null;
        toolFontFamily.disabled = false;
        toolAlignSelect.disabled = false;
        await loadPdfBytes(res.bytes, fileName, {
          resetHistory: false,
          preserveViewport: true,
          preserveOverlays: true,
          silent: true,
        });
        for (const ed of pending) {
          const fromShort =
            ed.originalText.length > 34 ? `${ed.originalText.slice(0, 34)}…` : ed.originalText;
          const toShort = !ed.newText
            ? "(deleted)"
            : ed.newText.length > 34
            ? `${ed.newText.slice(0, 34)}…`
            : ed.newText;
          logAction("TEXT", `p.${ed.pageIndex + 1}: "${fromShort}" → "${toShort}"`);
        }
      }
    } catch (err) {
      console.error("Inline format-preserving commit warning:", err);
    } finally {
      isCommittingInlineEdit = false;
      updateControls();
    }
  }

  function scheduleInlineEditCommit(delayMs = 60) {
    clearTimeout(inlineCommitTimer);
    inlineCommitTimer = setTimeout(() => {
      commitPendingInlineEditsNow();
    }, delayMs);
  }

  // Keep inline `.pc-orig-editor` bounded inside page margins while typing,
  // and commit cleanly when pressing Enter (without Shift)
  pdfSurface.addEventListener(
    "focusin",
    (e) => {
      const edEl = e.target;
      if (!edEl?.classList?.contains("pc-orig-editor")) return;
      const pageEl = edEl.closest(".pc-page");
      if (pageEl) {
        const maxW = Math.max(120, pageEl.clientWidth - edEl.offsetLeft - 24);
        edEl.style.maxWidth = `${maxW}px`;
      }
    },
    true
  );

  pdfSurface.addEventListener(
    "keydown",
    (e) => {
      const edEl = e.target;
      if (!edEl?.classList?.contains("pc-orig-editor")) return;
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        edEl.blur();
      }
    },
    true
  );

  core.on("change", (payload = {}) => {
    updateControls();
    renderFormWidgetsOnPages();
    refreshSidebars();
    scheduleFormatAudit();
    if (payload?.reason === "text" && !core.originalEdit) {
      scheduleInlineEditCommit(70);
    }
  });

  core.on("originaledit", ({ edit }) => {
    if (core.originalEdit) {
      // Cancel any pending commit or background audit timers while an inline line editor is open
      clearTimeout(inlineCommitTimer);
      clearTimeout(auditTimer);
    }
    selectedOriginal = edit;
    toolFontFamily.disabled = Boolean(edit);
    toolAlignSelect.disabled = Boolean(edit);
    if (edit) {
      const rawColor = edit.colorOverride || edit.color || "#000000";
      toolFontSize.value = Math.round(edit.fontSizeOverride || edit.fontSize || 10);
      toolBoldBtn.classList.toggle("active", Boolean(edit.boldOverride ?? edit.bold));
      toolItalicBtn.classList.toggle("active", Boolean(edit.italicOverride ?? edit.italic));
      toolTextColor.value = formatGuardStrict.checked && isNearBlack(rawColor) ? "#000000" : rawColor;
    }
    refreshSidebars();
  });

  core.on("selectionchange", ({ object }) => {
    selectedItemBar.classList.toggle("hidden", !object);
    if (!selectedOriginal) {
      toolFontFamily.disabled = false;
      toolAlignSelect.disabled = false;
    }
    if (object && object.type === "text") {
      toolFontFamily.value = object.fontFamily || "helvetica";
      toolFontSize.value = Math.round(object.fontSize || 10);
      toolBoldBtn.classList.toggle("active", Boolean(object.bold));
      toolItalicBtn.classList.toggle("active", Boolean(object.italic));
      toolTextColor.value = object.color || "#000000";
      toolAlignSelect.value = object.align || "left";
    }
  });

  // Single-click placed text editing in ✏️ Edit Text mode (so CJK OCR text overlays edit identically to native PDF text runs)
  pdfSurface.addEventListener("click", (e) => {
    if (!core.getState().pageCount || activeMode !== "text-edit") return;
    const objEl = e.target.closest?.(".pc-obj-text[data-object-id]");
    if (!objEl) return;
    const pageEl = objEl.closest(".pc-page");
    if (!pageEl) return;
    const pageIdx = Number(pageEl.dataset.pageIndex || 0);
    const page = core.pages?.[pageIdx];
    const obj = page?.objects?.find((o) => o.id === objEl.dataset.objectId);
    if (page && obj && core.beginEdit) {
      e.stopPropagation();
      core.select?.(page.id, obj.id);
      core.beginEdit(page, obj);
    }
  });

  // Page Click Placement (Add Text, Checkmark PNG, Whiteout, Highlight, Signature)
  pdfSurface.addEventListener("click", async (e) => {
    if (!core.getState().pageCount) return;
    if (activeMode === "text-edit" || activeMode === "select") return;
    if (
      e.target.closest(".verbal-form-layer input") ||
      e.target.closest(".verbal-form-layer select") ||
      e.target.closest("[data-object-id]")
    ) {
      return;
    }

    const pageEl = e.target.closest(".pc-page");
    if (!pageEl) return;
    const pageIndex = Number(pageEl.dataset.pageIndex || 0);
    const zoom = core.getState().zoom || 1;
    const rect = pageEl.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;
    const style = getCurrentStyle();

    if (activeMode === "add-text") {
      core.addText(x, Math.max(4, y - style.fontSize * 0.6), {
        pageIndex,
        text: "New text",
        ...style,
      });
      logAction("TEXT BOX", `Added text box on p.${pageIndex + 1}`);
      setMode("select", "fill");
      showStatus("Double-click the text box to edit its text, or drag to move.", "info", "ADDED");
    } else if (activeMode === "whiteout") {
      core.addShape("rect", {
        pageIndex,
        x: Math.max(4, x - 60),
        y: Math.max(4, y - 10),
        width: 140,
        height: 22,
        fill: "#ffffff",
        stroke: "#cbd5e1",
        strokeWidth: 0.5,
      });
      logAction("WHITEOUT", `Added white cover box on p.${pageIndex + 1}`);
      setMode("select", "fill");
      showStatus("Whiteout placed. Resize corners if needed, then use Text Box to write over it.", "info", "WHITEOUT");
    } else if (activeMode === "check") {
      const checkPng = window.SignaturePadController.renderCheckmarkPng(style.color || "#000000");
      await core.addImage(checkPng, {
        pageIndex,
        x: Math.max(2, x - 8),
        y: Math.max(2, y - 8),
        width: 15,
        height: 15,
        lockAspect: true,
      });
      logAction("CHECK", `Stamped checkmark on p.${pageIndex + 1}`);
    } else if (activeMode === "highlight") {
      core.addShape("rect", {
        pageIndex,
        x: Math.max(4, x - 75),
        y: Math.max(4, y - 8),
        width: 160,
        height: 18,
        fill: "#fde047",
        opacity: 0.42,
        stroke: null,
        strokeWidth: 0,
      });
      logAction("HIGHLIGHT", `Placed highlight bar on p.${pageIndex + 1}`);
      setMode("select", "fill");
    } else if (activeMode === "sign" && pendingSignature) {
      const sigW = 165;
      const sigH = Math.max(36, Math.round(sigW / (pendingSignature.aspect || 3)));
      await core.addImage(pendingSignature.dataUrl, {
        pageIndex,
        x: Math.max(8, x - sigW / 2),
        y: Math.max(8, y - sigH / 2),
        width: sigW,
        lockAspect: true,
      });
      logAction("SIGN", `Placed "${pendingSignature.label}" on p.${pageIndex + 1}`);
      pendingSignature = null;
      setMode("select", "fill");
      showStatus("Signature placed! Drag to move or resize from corners.", "success", "SIGNED");
    }
  });

  // Live Bidirectional AcroForm Sync (without losing input focus while typing)
  function syncFormValueEverywhere(fieldName, val, sourceEl = null) {
    formValues[fieldName] = val;
    document.querySelectorAll(`[data-form-field="${CSS.escape(fieldName)}"]`).forEach((el) => {
      if (el === sourceEl) return;
      if (el.type === "checkbox") el.checked = Boolean(val);
      else if (el.type === "radio") el.checked = el.value === val;
      else el.value = val ?? "";
    });
  }

  function renderFormWidgetsOnPages() {
    if (!core.getState().pageCount) return;
    const zoom = core.getState().zoom || 1;
    const pageEls = pdfSurface.querySelectorAll(".pc-page");

    pageEls.forEach((pageEl) => {
      const pageIndex = Number(pageEl.dataset.pageIndex || 0);
      let layer = pageEl.querySelector(".verbal-form-layer");
      if (!layer) {
        layer = document.createElement("div");
        layer.className = "verbal-form-layer";
        pageEl.appendChild(layer);
      }
      layer.innerHTML = "";

      const widgets = widgetsByPage.get(pageIndex) || [];
      for (const w of widgets) {
        const val = formValues[w.fieldName];
        if (w.fieldType === "checkbox") {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "pdf-widget-checkbox";
          cb.dataset.formField = w.fieldName;
          cb.checked = Boolean(val);
          cb.style.left = `${w.x * zoom}px`;
          cb.style.top = `${w.y * zoom}px`;
          cb.style.width = `${Math.max(12, w.width * zoom)}px`;
          cb.style.height = `${Math.max(12, w.height * zoom)}px`;
          cb.title = w.fieldName;
          cb.addEventListener("change", () => {
            syncFormValueEverywhere(w.fieldName, cb.checked, cb);
            logAction("FORM", `${cb.checked ? "Checked" : "Unchecked"} "${w.fieldName}"`);
          });
          layer.appendChild(cb);
        } else if (w.fieldType === "radio") {
          const rb = document.createElement("input");
          rb.type = "radio";
          rb.name = `pdf_radio_${w.fieldName}`;
          rb.value = w.buttonValue;
          rb.dataset.formField = w.fieldName;
          rb.className = "pdf-widget-checkbox";
          rb.checked = val === w.buttonValue;
          rb.style.left = `${w.x * zoom}px`;
          rb.style.top = `${w.y * zoom}px`;
          rb.style.width = `${Math.max(12, w.width * zoom)}px`;
          rb.style.height = `${Math.max(12, w.height * zoom)}px`;
          rb.addEventListener("change", () => {
            syncFormValueEverywhere(w.fieldName, w.buttonValue, rb);
            logAction("FORM", `Selected "${w.buttonValue}" in "${w.fieldName}"`);
          });
          layer.appendChild(rb);
        } else if (w.fieldType === "dropdown") {
          const sel = document.createElement("select");
          sel.className = "pdf-widget-select";
          sel.dataset.formField = w.fieldName;
          sel.style.left = `${w.x * zoom}px`;
          sel.style.top = `${w.y * zoom}px`;
          sel.style.width = `${w.width * zoom}px`;
          sel.style.height = `${w.height * zoom}px`;
          sel.style.fontSize = `${Math.max(9, 10.5 * zoom)}px`;
          for (const optVal of w.options || []) {
            const opt = document.createElement("option");
            opt.value = optVal;
            opt.textContent = optVal;
            if (val === optVal) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.addEventListener("change", () => {
            syncFormValueEverywhere(w.fieldName, sel.value, sel);
            logAction("FORM", `Set "${w.fieldName}" → ${sel.value}`);
          });
          layer.appendChild(sel);
        } else if (w.fieldType === "text") {
          const inp = document.createElement("input");
          inp.type = "text";
          inp.className = "pdf-widget-input";
          inp.dataset.formField = w.fieldName;
          inp.value = val ? String(val) : "";
          inp.placeholder = w.fieldName;
          inp.style.left = `${w.x * zoom}px`;
          inp.style.top = `${w.y * zoom}px`;
          inp.style.width = `${w.width * zoom}px`;
          inp.style.height = `${w.height * zoom}px`;
          inp.style.fontSize = `${Math.max(9, 10.5 * zoom)}px`;
          inp.style.padding = `0 ${4 * zoom}px`;
          inp.addEventListener("input", () => {
            syncFormValueEverywhere(w.fieldName, inp.value, inp);
          });
          inp.addEventListener("change", () => {
            logAction("FORM", `Set "${w.fieldName}" → ${inp.value}`);
          });
          layer.appendChild(inp);
        }
      }
    });
  }

  function setFormField(fieldQuery, value) {
    const needle = String(fieldQuery || "").toLowerCase().trim();
    const target =
      formFields.find((f) => f.name.toLowerCase() === needle) ||
      formFields.find((f) => f.name.toLowerCase().includes(needle));
    if (!target) return null;

    let finalVal = value;
    if (target.type === "checkbox") {
      finalVal = Boolean(value);
    } else if (target.type === "dropdown" || target.type === "radio") {
      const valLower = String(value).toLowerCase();
      const opt =
        target.options.find((o) => o.toLowerCase() === valLower) ||
        target.options.find((o) => o.toLowerCase().includes(valLower));
      if (!opt) return null;
      finalVal = opt;
    } else {
      finalVal = String(value);
    }

    syncFormValueEverywhere(target.name, finalVal);
    logAction("FORM", `Set "${target.name}" → ${finalVal}`);
    return target;
  }

  function refreshSidebars() {
    // Forms Tab
    formCountBadge.textContent = formFields.length;
    if (!formFields.length) {
      formFieldsList.innerHTML =
        '<div class="empty-state">No fillable form fields detected. Use <strong>Fill &amp; Mark</strong> (Text Box, Check, Date) to fill flat forms.</div>';
    } else {
      formFieldsList.innerHTML = "";
      for (const f of formFields) {
        const card = document.createElement("div");
        card.className = "sidebar-field-card";
        const lbl = document.createElement("label");
        lbl.innerHTML = `<span>${escapeHtml(f.name)}</span><span class="field-type-tag">${f.type}</span>`;
        card.appendChild(lbl);

        const cur = formValues[f.name];
        if (f.type === "checkbox") {
          const wrap = document.createElement("label");
          wrap.className = "checkbox-inline";
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.dataset.formField = f.name;
          cb.checked = Boolean(cur);
          cb.addEventListener("change", () => {
            syncFormValueEverywhere(f.name, cb.checked, cb);
            logAction("FORM", `${cb.checked ? "Checked" : "Unchecked"} "${f.name}"`);
          });
          wrap.appendChild(cb);
          wrap.appendChild(document.createTextNode("Checked"));
          card.appendChild(wrap);
        } else if (f.type === "dropdown" || f.type === "radio") {
          const sel = document.createElement("select");
          sel.dataset.formField = f.name;
          for (const optVal of f.options) {
            const opt = document.createElement("option");
            opt.value = optVal;
            opt.textContent = optVal;
            if (cur === optVal) opt.selected = true;
            sel.appendChild(opt);
          }
          sel.addEventListener("change", () => {
            syncFormValueEverywhere(f.name, sel.value, sel);
            logAction("FORM", `Set "${f.name}" → ${sel.value}`);
          });
          card.appendChild(sel);
        } else {
          const inp = document.createElement("input");
          inp.type = "text";
          inp.dataset.formField = f.name;
          inp.value = cur ? String(cur) : "";
          inp.placeholder = `Enter ${f.name}...`;
          inp.addEventListener("input", () => {
            syncFormValueEverywhere(f.name, inp.value, inp);
          });
          inp.addEventListener("change", () => {
            logAction("FORM", `Set "${f.name}" → ${inp.value}`);
          });
          card.appendChild(inp);
        }
        formFieldsList.appendChild(card);
      }
    }

    // Recent Changes List
    const origEdits = core.getState().pageCount ? core.getOriginalEdits() : [];
    editsCountBadge.textContent = origEdits.length + actionLog.length;
    if (!origEdits.length && !actionLog.length) {
      editsLogList.innerHTML = '<div class="empty-hint">No changes made yet.</div>';
    } else {
      editsLogList.innerHTML = "";
      for (const e of origEdits) {
        const div = document.createElement("div");
        div.className = "edit-log-item";
        div.innerHTML = `
          <span class="edit-log-kind">TEXT · Page ${e.pageIndex + 1}</span>
          <div>${escapeHtml(e.originalText)} → <strong>${escapeHtml(e.newText || "(deleted)")}</strong></div>
        `;
        editsLogList.appendChild(div);
      }
      for (const entry of actionLog) {
        const div = document.createElement("div");
        div.className = "edit-log-item";
        div.innerHTML = `
          <span class="edit-log-kind">${escapeHtml(entry.kind)} · ${escapeHtml(entry.time)}</span>
          <div>${escapeHtml(entry.summary)}</div>
        `;
        editsLogList.appendChild(div);
      }
    }
  }

  function updateControls() {
    const state = core.getState();
    const total = state.pageCount || 0;
    const cur = state.currentPage || 0;
    pageIndicator.textContent = total ? `Page ${cur + 1} / ${total}` : "Page 0 / 0";

    pageJumpSelect.disabled = !total;
    if (!total) {
      pageJumpSelect.innerHTML = '<option value="0">No PDF</option>';
    } else {
      if (pageJumpSelect.options.length !== total) {
        pageJumpSelect.innerHTML = "";
        for (let i = 0; i < total; i++) {
          const opt = document.createElement("option");
          opt.value = String(i);
          opt.textContent = `Page ${i + 1} of ${total}`;
          pageJumpSelect.appendChild(opt);
        }
      }
      pageJumpSelect.value = String(cur);
    }

    prevPageBtn.disabled = !total || cur <= 0;
    nextPageBtn.disabled = !total || cur >= total - 1;
    if (openExtractBtn) openExtractBtn.disabled = !total || isLoadingPdf || isExtractingText;
    if (rotateCcwBtn) rotateCcwBtn.disabled = !total || isLoadingPdf;
    if (rotateCwBtn) rotateCwBtn.disabled = !total || isLoadingPdf;
    zoomLabel.textContent = `${Math.round((state.zoom || 1) * 100)}%`;
    undoBtn.disabled = isLoadingPdf || (!state.canUndo && docUndoBytesStack.length === 0);
    redoBtn.disabled = isLoadingPdf || (!state.canRedo && docRedoBytesStack.length === 0);
  }

  // Navigation, Page Rotation & Zoom
  prevPageBtn.addEventListener("click", () => {
    if (core.getState().pageCount) core.goToPage(Math.max(0, core.getCurrentPage() - 1));
  });
  nextPageBtn.addEventListener("click", () => {
    if (core.getState().pageCount) {
      core.goToPage(Math.min(core.getState().pageCount - 1, core.getCurrentPage() + 1));
    }
  });
  pageJumpSelect.addEventListener("change", () => {
    if (core.getState().pageCount) core.goToPage(Number(pageJumpSelect.value));
  });

  async function handleRotatePagesAction({ deltaDegrees = 90, rangeSpec = "" } = {}) {
    if (!core.getState().pageCount || isLoadingPdf) return;
    if (core.originalEdit) {
      core.finishOriginalEdit?.();
      await commitPendingInlineEditsNow();
    }
    const curPageIdx = core.getCurrentPage() || 0;
    const effectiveSpec = String(rangeSpec || "").trim() || String(curPageIdx + 1);
    const priorSnap = captureDocSnapshot();

    if (rotateCcwBtn) rotateCcwBtn.disabled = true;
    if (rotateCwBtn) rotateCwBtn.disabled = true;

    try {
      const res = await rotatePagesInCore(core, {
        rangeSpec: effectiveSpec,
        deltaDegrees,
        formFields,
        formValues,
        fileName,
        onProgress: (msg) => {
          if (pagesProgressStatus) pagesProgressStatus.textContent = msg;
        },
      });
      if (priorSnap) {
        docUndoBytesStack.push(priorSnap);
        docRedoBytesStack = [];
      }
      await loadPdfBytes(res.bytes, fileName, {
        resetHistory: false,
        preserveViewport: true,
        preserveOverlays: false,
        silent: true,
      });
      refreshSplitModalState();
      const dirText =
        deltaDegrees === -90
          ? "90° left"
          : deltaDegrees === 180
          ? "180°"
          : "90° right";
      const targetText =
        res.rotatedCount === 1
          ? `Page ${res.targetIndices[0] + 1}`
          : `${res.rotatedCount} pages`;
      logAction("ROTATE", `Rotated ${targetText} (${dirText})`);
      showStatus(`Rotated ${targetText} ${dirText}. Click ↩ Undo to revert.`, "success", "ROTATED");
    } catch (err) {
      console.error(err);
      showStatus(`Rotate failed: ${err?.message || err}`, "error", "ROTATE");
    } finally {
      updateControls();
    }
  }

  rotateCcwBtn?.addEventListener("click", (e) => {
    handleRotatePagesAction({
      deltaDegrees: -90,
      rangeSpec: e.shiftKey ? "all" : "",
    });
  });
  rotateCwBtn?.addEventListener("click", (e) => {
    handleRotatePagesAction({
      deltaDegrees: 90,
      rangeSpec: e.shiftKey ? "all" : "",
    });
  });
  zoomInBtn.addEventListener("click", () => core.zoomIn());
  zoomOutBtn.addEventListener("click", () => core.zoomOut());
  zoomFitBtn.addEventListener("click", () => core.fitWidth());

  // Undo / Redo (supports both PdfCanvas object undo/redo and PDFium batch snapshots)
  async function doUndo() {
    if (isLoadingPdf || isCommittingInlineEdit) return;
    if (core.originalEdit) {
      core.finishOriginalEdit?.();
      await commitPendingInlineEditsNow();
    }
    if (core.getState().canUndo) {
      core.undo();
      showStatus("Undid last edit.", "info", "UNDO");
      return;
    }
    if (docUndoBytesStack.length > 0) {
      const currentSnap = captureDocSnapshot();
      if (currentSnap) docRedoBytesStack.push(currentSnap);
      const prevEntry = docUndoBytesStack.pop();
      const prevBytes = prevEntry instanceof Uint8Array ? prevEntry : prevEntry.bytes;
      const prevObjs = prevEntry instanceof Uint8Array ? null : prevEntry.pageObjects;
      await loadPdfBytes(prevBytes, fileName, {
        resetHistory: false,
        preserveViewport: true,
        restoredPageObjects: prevObjs,
        silent: true,
      });
      showStatus("Undid text edit.", "info", "UNDO");
    }
  }
  async function doRedo() {
    if (isLoadingPdf || isCommittingInlineEdit) return;
    if (core.getState().canRedo) {
      core.redo();
      showStatus("Redid edit.", "info", "REDO");
      return;
    }
    if (docRedoBytesStack.length > 0) {
      const currentSnap = captureDocSnapshot();
      if (currentSnap) docUndoBytesStack.push(currentSnap);
      const nextEntry = docRedoBytesStack.pop();
      const nextBytes = nextEntry instanceof Uint8Array ? nextEntry : nextEntry.bytes;
      const nextObjs = nextEntry instanceof Uint8Array ? null : nextEntry.pageObjects;
      await loadPdfBytes(nextBytes, fileName, {
        resetHistory: false,
        preserveViewport: true,
        restoredPageObjects: nextObjs,
        silent: true,
      });
      showStatus("Redid edit.", "info", "REDO");
    }
  }
  undoBtn.addEventListener("click", doUndo);
  redoBtn.addEventListener("click", doRedo);

  quickDeleteSelectedBtn.addEventListener("click", () => {
    core.deleteSelected();
    selectedItemBar.classList.add("hidden");
  });

  function stampTodayDate() {
    if (!core.getState().pageCount) return;
    const today = new Date().toISOString().slice(0, 10);
    const emptyDateTextFields = formFields.filter(
      (f) => f.type === "text" && /\bdate\b/i.test(f.name) && !formValues[f.name]
    );
    const dateField =
      emptyDateTextFields.find((f) => /\b(date\s*signed|sign(?:ature)?\s*date)\b/i.test(f.name)) ||
      emptyDateTextFields[0];
    if (dateField) {
      setFormField(dateField.name, today);
      core.goToPage(dateField.pageIndex || 0);
      showStatus(`Filled "${dateField.name}" with ${today}.`, "success", "DATE");
      return;
    }
    const pageIndex = core.getCurrentPage();
    const page = core.getPages()[pageIndex];
    core.addText(page.width * 0.62, page.height * 0.78, {
      pageIndex,
      text: today,
      ...getCurrentStyle(),
    });
    logAction("DATE", `Stamped date (${today}) on p.${pageIndex + 1}`);
    setMode("select", "fill");
    showStatus(`Placed today's date (${today}) on Page ${pageIndex + 1}. Drag to move.`, "success", "DATE");
  }
  subtoolDateBtn.addEventListener("click", stampTodayDate);

  openSignModalBtn.addEventListener("click", openSignatureModal);

  // Unify Document Font
  async function handleUnifyFont(targetFont) {
    if (!core.getState().pageCount) return;
    unifyFontBtn.disabled = true;
    try {
      const priorSnap = captureDocSnapshot();
      showStatus(`Unifying document text to ${targetFont}...`, "info", "FONT");
      const res = await unifyFontsWithPdfium(core, targetFont, { formFields, formValues });
      if (!res.changed) {
        showStatus("No editable PDF text runs found to unify.", "error", "NO CHANGE");
        return;
      }
      if (priorSnap) docUndoBytesStack.push(priorSnap);
      docRedoBytesStack = [];
      await loadPdfBytes(res.bytes, fileName, {
        resetHistory: false,
        preserveViewport: true,
        preserveOverlays: true,
        silent: true,
      });
      toolFontFamily.value =
        targetFont === "times" || targetFont === "courier" ? targetFont : "helvetica";
      runFormatAudit({ syncToolStyle: true }).catch(() => {});
      logAction("FONT", `Unified ${res.changed} text run(s) to ${targetFont}`);
      showStatus(`Unified ${res.changed} text run(s) to ${targetFont}.`, "success", "UNIFIED");
    } catch (err) {
      showStatus(`Could not unify fonts: ${err?.message || err}`, "error", "ERROR");
    } finally {
      unifyFontBtn.disabled = false;
    }
  }
  unifyFontBtn.addEventListener("click", () => handleUnifyFont(unifyFontSelect.value));

  // Signature Modal
  function openSignatureModal() {
    signatureModal.classList.remove("hidden");
    updateTypedPreview();
  }
  function closeModal(id) {
    $(id).classList.add("hidden");
  }
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
  });

  document.querySelectorAll(".sig-tab[data-sig-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".sig-tab[data-sig-tab]").forEach((t) => t.classList.remove("active"));
      document.querySelectorAll(".sig-panel").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      activeSigTab = tab.dataset.sigTab;
      $(`sig-panel-${activeSigTab}`).classList.add("active");
    });
  });

  document.querySelectorAll(".sig-style-option").forEach((opt) => {
    opt.addEventListener("click", () => {
      document.querySelectorAll(".sig-style-option").forEach((o) => o.classList.remove("active"));
      opt.classList.add("active");
      activeSigStyle = opt.dataset.style;
      updateTypedPreview();
    });
  });

  function updateTypedPreview() {
    const name = sigTypeInput.value.trim() || "Jane Doe";
    document.querySelectorAll(".sig-style-option .preview-font").forEach((el) => {
      el.textContent = name;
    });
    const ctx = sigTypeCanvas.getContext("2d");
    ctx.clearRect(0, 0, sigTypeCanvas.width, sigTypeCanvas.height);
    const res = window.SignaturePadController.renderTypedSignature(name, activeSigStyle, "#000000");
    if (res) {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(
          (sigTypeCanvas.width - 24) / img.width,
          (sigTypeCanvas.height - 20) / img.height
        );
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (sigTypeCanvas.width - w) / 2, (sigTypeCanvas.height - h) / 2, w, h);
      };
      img.src = res.dataUrl;
    }
  }
  sigTypeInput.addEventListener("input", updateTypedPreview);

  async function handleSigUpload() {
    if (!lastUploadedSigFile) return;
    uploadedSigResult = await window.SignaturePadController.processUploadedImage(
      lastUploadedSigFile,
      sigRemoveBg.checked
    );
    sigUploadPreviewImg.src = uploadedSigResult.dataUrl;
    sigUploadPreviewWrap.classList.remove("hidden");
  }
  sigUploadInput.addEventListener("change", async () => {
    const file = sigUploadInput.files?.[0];
    if (!file) return;
    lastUploadedSigFile = file;
    await handleSigUpload();
  });
  sigRemoveBg.addEventListener("change", handleSigUpload);

  function addSavedSignature(sig) {
    savedSignatures.unshift({ id: "sig_" + Date.now(), ...sig });
    if (savedSignatures.length > 6) savedSignatures.pop();
    renderSavedSignatures();
  }

  function renderSavedSignatures() {
    if (!savedSignatures.length) {
      savedSignaturesList.innerHTML =
        '<div class="empty-hint">Click "+ New Signature" to draw, type, or upload.</div>';
      return;
    }
    savedSignaturesList.innerHTML = "";
    for (const sig of savedSignatures) {
      const card = document.createElement("div");
      card.className = "saved-sig-card";
      card.innerHTML = `<img src="${sig.dataUrl}" alt="${escapeHtml(sig.label)}" /><span class="btn btn-xs btn-secondary">Place</span>`;
      card.addEventListener("click", () => {
        if (!core.getState().pageCount) return;
        pendingSignature = sig;
        setMode("sign", "sign");
        showStatus("Click anywhere on the PDF to place this signature.", "info", "SIGN");
      });
      savedSignaturesList.appendChild(card);
    }
  }

  sigSavePlaceBtn.addEventListener("click", () => {
    let result = null;
    let label = "Signature";
    if (activeSigTab === "draw") {
      result = drawPad.exportPng();
      if (!result) return showStatus("Please draw your signature first.", "error", "EMPTY");
    } else if (activeSigTab === "type") {
      const name = sigTypeInput.value.trim();
      if (!name) return showStatus("Please type your name first.", "error", "EMPTY");
      result = window.SignaturePadController.renderTypedSignature(name, activeSigStyle, "#000000");
      label = name;
    } else if (activeSigTab === "upload") {
      result = uploadedSigResult;
      if (!result) return showStatus("Please choose an image first.", "error", "EMPTY");
    }

    if (result) {
      addSavedSignature({ ...result, label });
      closeModal("signature-modal");
      if (core.getState().pageCount) {
        pendingSignature = { ...result, label };
        setMode("sign", "sign");
        showStatus("Signature ready! Click anywhere on the PDF to place it.", "success", "SIGN");
      }
    }
  });

  // Bulk Replace Helper (preserves AcroForms & live overlays, including CJK OCR text objects)
  async function runBulkReplace({ find, replace, pageIndex = null, caseSensitive = false }) {
    const priorSnap = captureDocSnapshot();

    // First check live placed text objects (such as CJK OCR overlays)
    let overlayChanged = 0;
    const escapedFind = String(find || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escapedFind && Array.isArray(core.pages)) {
      const rx = new RegExp(escapedFind, caseSensitive ? "g" : "gi");
      for (const p of core.pages) {
        if (typeof pageIndex === "number" && pageIndex >= 0 && p.index !== pageIndex) continue;
        let pageTouched = false;
        for (const obj of p.objects || []) {
          if (obj?.type === "text" && obj.text && rx.test(obj.text)) {
            rx.lastIndex = 0;
            const matches = obj.text.match(rx);
            overlayChanged += matches ? matches.length : 1;
            obj.text = obj.text.replace(rx, replace);
            pageTouched = true;
          }
        }
        if (pageTouched) core.renderObjects?.(p);
      }
    }

    const res = await replaceTextWithFallback(core, {
      find,
      replace,
      pageIndex,
      caseSensitive,
      strictBlack: Boolean(formatGuardStrict?.checked),
      formFields,
      formValues,
    });

    if (res.changed === 0 && res.fallbackChanged === 0 && overlayChanged === 0) {
      return { total: 0 };
    }

    if (res.bytes) {
      if (priorSnap) {
        docUndoBytesStack.push(priorSnap);
        docRedoBytesStack = [];
      }
      await loadPdfBytes(res.bytes, fileName, {
        resetHistory: false,
        preserveViewport: true,
        preserveOverlays: true,
        silent: true,
      });
    } else if (overlayChanged > 0 && priorSnap) {
      docUndoBytesStack.push(priorSnap);
      docRedoBytesStack = [];
      cachedSpeechIndex = null;
      updateControls();
    }

    if (res.fallbackTargets && res.fallbackTargets.length > 0) {
      for (const ft of res.fallbackTargets) {
        core.addShape("rect", {
          pageIndex: ft.pageIndex,
          x: Math.max(0, ft.x - 1),
          y: Math.max(0, ft.y - 1),
          width: Math.max(12, ft.width + 4),
          height: Math.max(10, ft.height + 2),
          fill: "#ffffff",
          stroke: null,
          strokeWidth: 0,
        });
        if (ft.newText) {
          core.addText(ft.x, ft.y, {
            pageIndex: ft.pageIndex,
            text: ft.newText,
            fontFamily: ft.fontFamily || "helvetica",
            fontSize: ft.fontSize || Number(toolFontSize.value) || 10,
            color: formatGuardStrict?.checked ? "#000000" : ft.color || "#000000",
          });
        }
      }
    }

    return {
      total: res.changed + res.fallbackChanged + overlayChanged,
      pdfiumCount: res.changed,
      fallbackCount: res.fallbackChanged,
      overlayCount: overlayChanged,
    };
  }

  // Find & Replace Modal
  function openFindModal() {
    if (!core.getState().pageCount) return;
    findMatchesInfo.textContent = "";
    findModal.classList.remove("hidden");
    findQueryInput.focus();
  }
  findReplaceBtn.addEventListener("click", openFindModal);

  replaceAllBtn.addEventListener("click", async () => {
    const q = findQueryInput.value;
    const rep = replaceQueryInput.value;
    if (!q) return;
    replaceAllBtn.disabled = true;
    findMatchesInfo.textContent = "Applying...";
    try {
      const outcome = await runBulkReplace({
        find: q,
        replace: rep,
        caseSensitive: findCaseSensitive.checked,
      });
      if (outcome.total > 0) {
        logAction("REPLACE", `"${q}" → "${rep}" (${outcome.total}x)`);
        closeModal("find-modal");
        showStatus(`Updated ${outcome.total} match(es): "${q}" → "${rep}".`, "success", "REPLACED");
      } else {
        findMatchesInfo.textContent = "No match found (for scanned PDFs, use Whiteout + Text Box).";
      }
    } catch (err) {
      showStatus(`Replace failed: ${err?.message || err}`, "error", "ERROR");
    } finally {
      replaceAllBtn.disabled = false;
    }
  });

  // Format Converter Modal Wiring
  function switchConvertTab(tabName) {
    document.querySelectorAll(".conv-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.convTab === tabName);
    });
    document.querySelectorAll(".conv-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `conv-panel-${tabName}`);
    });
    const hasPdf = Boolean(core.getState().pageCount);
    if (convNoPdfNotice) convNoPdfNotice.classList.toggle("hidden", hasPdf);
    if (convExportDocxBtn) convExportDocxBtn.disabled = !hasPdf;
    if (convExportImgBtn) convExportImgBtn.disabled = !hasPdf;
  }

  function openConvertModal(preferredTab = null) {
    if (!convertModal) return;
    if (convProgressStatus) convProgressStatus.textContent = "";
    const defaultTab = preferredTab || (core.getState().pageCount ? "from-pdf" : "to-pdf");
    switchConvertTab(defaultTab);
    convertModal.classList.remove("hidden");
  }

  openConvertBtn?.addEventListener("click", () => openConvertModal());
  emptyConvertBtn?.addEventListener("click", () => openConvertModal("to-pdf"));

  document.querySelectorAll(".conv-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchConvertTab(tab.dataset.convTab));
  });

  function renderQueuedConvertFiles() {
    if (!convFilesList) return;
    if (!queuedConvertFiles.length) {
      convFilesList.classList.add("hidden");
      convFilesList.innerHTML = "";
      if (convOpenInEditorBtn) convOpenInEditorBtn.disabled = true;
      if (convDownloadPdfBtn) convDownloadPdfBtn.disabled = true;
      return;
    }
    convFilesList.classList.remove("hidden");
    convFilesList.innerHTML = "";
    queuedConvertFiles.forEach((f, idx) => {
      const row = document.createElement("div");
      row.className = "conv-file-item";
      const sizeKb = Math.max(1, Math.round(f.size / 1024));
      const isImg =
        /^image\//i.test(f.type || "") || /\.(png|jpe?g|webp|bmp|gif|svg)$/i.test(f.name || "");
      const rot = queuedConvertRotations[idx] || 0;
      row.innerHTML = `
        <span class="conv-file-name">${idx + 1}. ${escapeHtml(f.name)} <small style="color:#64748b;">(${sizeKb} KB${rot ? ` · rotated ${rot}°` : ""})</small></span>
        <span class="conv-file-btns">
          ${isImg ? `<button type="button" class="btn btn-xs btn-ghost" data-rot-img="${idx}" title="Rotate image 90° clockwise before converting">↻${rot ? ` ${rot}°` : ""}</button>` : ""}
          ${queuedConvertFiles.length > 1 ? `<button type="button" class="btn btn-xs btn-ghost" data-move-up="${idx}" title="Move up">↑</button><button type="button" class="btn btn-xs btn-ghost" data-move-down="${idx}" title="Move down">↓</button>` : ""}
          <button type="button" class="btn btn-xs btn-ghost" data-remove-idx="${idx}" title="Remove">✕</button>
        </span>
      `;
      convFilesList.appendChild(row);
    });

    convFilesList.querySelectorAll("[data-rot-img]").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.rotImg);
        queuedConvertRotations[i] = ((queuedConvertRotations[i] || 0) + 90) % 360;
        renderQueuedConvertFiles();
      });
    });
    convFilesList.querySelectorAll("[data-move-up]").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.moveUp);
        if (i > 0) {
          [queuedConvertFiles[i - 1], queuedConvertFiles[i]] = [queuedConvertFiles[i], queuedConvertFiles[i - 1]];
          [queuedConvertRotations[i - 1], queuedConvertRotations[i]] = [queuedConvertRotations[i] || 0, queuedConvertRotations[i - 1] || 0];
          renderQueuedConvertFiles();
        }
      });
    });
    convFilesList.querySelectorAll("[data-move-down]").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.moveDown);
        if (i < queuedConvertFiles.length - 1) {
          [queuedConvertFiles[i + 1], queuedConvertFiles[i]] = [queuedConvertFiles[i], queuedConvertFiles[i + 1]];
          [queuedConvertRotations[i + 1], queuedConvertRotations[i]] = [queuedConvertRotations[i] || 0, queuedConvertRotations[i + 1] || 0];
          renderQueuedConvertFiles();
        }
      });
    });
    convFilesList.querySelectorAll("[data-remove-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        const rm = Number(b.dataset.removeIdx);
        queuedConvertFiles.splice(rm, 1);
        queuedConvertRotations.splice(rm, 1);
        renderQueuedConvertFiles();
      });
    });

    if (convOpenInEditorBtn) convOpenInEditorBtn.disabled = false;
    if (convDownloadPdfBtn) convDownloadPdfBtn.disabled = false;
  }

  function addFilesToConverterQueue(files) {
    const incoming = Array.from(files || []);
    if (!incoming.length) return;
    // If a .docx / text document is added, replace queue with that document; if images, append
    const hasDoc = incoming.some((f) => /\.(docx|doc|txt|md|html?)$/i.test(f.name || ""));
    if (hasDoc) {
      queuedConvertFiles = [incoming[0]];
      queuedConvertRotations = [0];
    } else {
      const existingHasDoc = queuedConvertFiles.some((f) => /\.(docx|doc|txt|md|html?)$/i.test(f.name || ""));
      if (existingHasDoc) {
        queuedConvertFiles = incoming;
        queuedConvertRotations = incoming.map(() => 0);
      } else {
        queuedConvertFiles = [...queuedConvertFiles, ...incoming];
        queuedConvertRotations = [...queuedConvertRotations, ...incoming.map(() => 0)];
      }
    }
    renderQueuedConvertFiles();
  }

  convFilesInput?.addEventListener("change", () => {
    if (convFilesInput.files?.length) {
      addFilesToConverterQueue(convFilesInput.files);
      convFilesInput.value = "";
    }
  });

  convDropBox?.addEventListener("dragover", (e) => {
    e.preventDefault();
    convDropBox.classList.add("drag-over");
  });
  convDropBox?.addEventListener("dragleave", () => convDropBox.classList.remove("drag-over"));
  convDropBox?.addEventListener("drop", (e) => {
    e.preventDefault();
    convDropBox.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) {
      addFilesToConverterQueue(e.dataTransfer.files);
    }
  });

  async function runQueuedToPdfConversion({ openInEditor = true } = {}) {
    if (!queuedConvertFiles.length) return;
    if (convOpenInEditorBtn) convOpenInEditorBtn.disabled = true;
    if (convDownloadPdfBtn) convDownloadPdfBtn.disabled = true;
    try {
      const res = await convertIncomingFilesToPdf(queuedConvertFiles, {
        pageSize: convPageSize?.value || "auto",
        orientation: convOrientation?.value || "auto",
        margin: convMargin?.value || "compact",
        rotations: queuedConvertRotations,
        onProgress: (msg) => {
          if (convProgressStatus) convProgressStatus.textContent = msg;
        },
      });
      if (openInEditor) {
        closeModal("convert-modal");
        queuedConvertFiles = [];
        queuedConvertRotations = [];
        renderQueuedConvertFiles();
        await loadPdfBytes(res.bytes, res.fileName);
        logAction("CONVERT", `Converted ${res.sourceKind} → ${res.fileName}`);
        showStatus(`Converted and opened "${res.fileName}".`, "success", "CONVERTED");
      } else {
        downloadBytesAsFile(res.bytes, res.fileName, "application/pdf");
        if (convProgressStatus) convProgressStatus.textContent = `Downloaded "${res.fileName}"!`;
        logAction("CONVERT", `Downloaded converted PDF "${res.fileName}"`);
        showStatus(`Converted and downloaded "${res.fileName}".`, "success", "SAVED");
      }
    } catch (err) {
      console.error(err);
      if (convProgressStatus) convProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`Conversion failed: ${err?.message || err}`, "error", "ERROR");
    } finally {
      renderQueuedConvertFiles();
    }
  }

  convOpenInEditorBtn?.addEventListener("click", () => runQueuedToPdfConversion({ openInEditor: true }));
  convDownloadPdfBtn?.addEventListener("click", () => runQueuedToPdfConversion({ openInEditor: false }));

  async function handleExportPdfToDocx(modeOverride = null) {
    if (!core.getState().pageCount) {
      showStatus("Open a PDF first before converting to Word.", "error", "NO PDF");
      return;
    }
    if (convExportDocxBtn) convExportDocxBtn.disabled = true;
    try {
      const mode = modeOverride || convDocxMode?.value || "editable";
      showStatus("Converting PDF to Word (.docx)...", "info", "CONVERT");
      const res = await convertPdfToDocx(core, {
        mode,
        formFields,
        formValues,
        fileName,
        onProgress: (msg) => {
          if (convProgressStatus) convProgressStatus.textContent = msg;
        },
      });
      downloadBytesAsFile(res.bytes, res.downloadName, res.mimeType);
      if (convProgressStatus) convProgressStatus.textContent = `Downloaded "${res.downloadName}"!`;
      logAction("CONVERT", `Exported PDF → Word "${res.downloadName}"`);
      showStatus(`Exported Word document "${res.downloadName}".`, "success", "WORD (.DOCX)");
    } catch (err) {
      console.error(err);
      if (convProgressStatus) convProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`PDF → Word failed: ${err?.message || err}`, "error", "ERROR");
    } finally {
      if (convExportDocxBtn) convExportDocxBtn.disabled = !core.getState().pageCount;
    }
  }

  async function handleExportPdfToImages({ formatOverride = null } = {}) {
    if (!core.getState().pageCount) {
      showStatus("Open a PDF first before exporting images.", "error", "NO PDF");
      return;
    }
    if (convExportImgBtn) convExportImgBtn.disabled = true;
    try {
      const fmt = formatOverride || convImgFormat?.value || "png";
      const scope = convImgScope?.value || "all";
      const scale = Number(convImgDpi?.value || 2);
      showStatus(`Rendering PDF pages to ${fmt.toUpperCase()}...`, "info", "CONVERT");
      const res = await convertPdfToImages(core, {
        format: fmt,
        scale,
        scope,
        currentPageIndex: core.getCurrentPage() || 0,
        formFields,
        formValues,
        fileName,
        onProgress: (msg) => {
          if (convProgressStatus) convProgressStatus.textContent = msg;
        },
      });
      downloadBytesAsFile(res.bytes, res.downloadName, res.mimeType);
      if (convProgressStatus) convProgressStatus.textContent = `Downloaded "${res.downloadName}"!`;
      logAction("CONVERT", `Exported ${res.pageCount} page(s) → "${res.downloadName}"`);
      showStatus(
        `Exported ${res.pageCount} page(s) as "${res.downloadName}".`,
        "success",
        "IMAGES"
      );
    } catch (err) {
      console.error(err);
      if (convProgressStatus) convProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`PDF → Images failed: ${err?.message || err}`, "error", "ERROR");
    } finally {
      if (convExportImgBtn) convExportImgBtn.disabled = !core.getState().pageCount;
    }
  }

  convExportDocxBtn?.addEventListener("click", () => handleExportPdfToDocx());
  convExportImgBtn?.addEventListener("click", () => handleExportPdfToImages());

  // Offline Text Extraction Modal Wiring (Non-Destructive PDF Text + Offline Image/Scan OCR)
  let userSelectedExtractLangManually = false;
  extractLangSelect?.addEventListener("change", () => {
    userSelectedExtractLangManually = true;
  });

  function getPreferredExtractLang(explicitLang = null) {
    if (explicitLang) {
      if (extractLangSelect) extractLangSelect.value = explicitLang;
      return explicitLang;
    }
    if (userSelectedExtractLangManually && extractLangSelect?.value) {
      return extractLangSelect.value;
    }
    const speechLang = speechLangSelect?.value || "english";
    const inferred = speechLang === "chinese" || speechLang === "auto" ? "chi_sim+eng" : "eng";
    if (extractLangSelect && !userSelectedExtractLangManually) {
      extractLangSelect.value = inferred;
    }
    return extractLangSelect?.value || inferred;
  }

  function syncExtractOutputActions() {
    const hasText = Boolean(extractTextOutput?.value?.trim());
    if (extractCopyBtn) extractCopyBtn.disabled = !hasText || isExtractingText;
    if (extractTxtBtn) extractTxtBtn.disabled = !hasText || isExtractingText;
    if (extractDocxBtn) extractDocxBtn.disabled = !hasText || isExtractingText;
  }

  extractTextOutput?.addEventListener("input", () => {
    syncExtractOutputActions();
    if (extractStatsBadge && extractTextOutput) {
      const txt = extractTextOutput.value;
      const lines = txt ? txt.split(/\r?\n/).filter((l) => l.trim()).length : 0;
      extractStatsBadge.textContent = txt ? `${lines} line(s) · ${txt.length} chars` : "";
    }
  });

  async function handleRunTextExtraction({
    scope = null,
    mode = null,
    lang = null,
    openModal = true,
  } = {}) {
    if (!core.getState().pageCount || isExtractingText) return null;
    if (core.originalEdit) {
      core.finishOriginalEdit?.();
      await commitPendingInlineEditsNow();
    }

    if (scope && extractScopeSelect) extractScopeSelect.value = scope;
    if (mode && extractModeSelect) extractModeSelect.value = mode;
    const chosenLang = getPreferredExtractLang(lang);
    const chosenScope = extractScopeSelect?.value || scope || "current";
    const chosenMode = extractModeSelect?.value || mode || "auto";

    if (openModal && extractModal) {
      extractModal.classList.remove("hidden");
    }

    isExtractingText = true;
    if (runExtractBtn) {
      runExtractBtn.disabled = true;
      runExtractBtn.textContent = "Extracting...";
    }
    syncExtractOutputActions();
    updateControls();

    try {
      if (extractStatusMsg) {
        extractStatusMsg.textContent = "Extracting text (100% offline)...";
      }
      const res = await extractDocumentText(core, {
        scope: chosenScope,
        mode: chosenMode,
        lang: chosenLang,
        formFields,
        formValues,
        onProgress: (info) => {
          if (info?.message && extractStatusMsg) {
            extractStatusMsg.textContent = info.message;
          }
        },
      });

      if (extractTextOutput) {
        extractTextOutput.value = res.text || "";
      }

      const methodSummary =
        res.ocrPagesCount > 0 && res.nativePagesCount > 0
          ? `${res.nativePagesCount} PDF page(s) + ${res.ocrPagesCount} OCR page(s)`
          : res.ocrPagesCount > 0
          ? `Offline OCR (${res.ocrPagesCount} page${res.ocrPagesCount > 1 ? "s" : ""})`
          : `PDF Vector Text (${res.nativePagesCount} page${res.nativePagesCount > 1 ? "s" : ""})`;

      if (extractStatsBadge) {
        extractStatsBadge.textContent = res.charCount
          ? `${res.lineCount} line(s) · ${res.charCount} chars`
          : "0 chars";
      }

      if (res.charCount > 0) {
        if (extractStatusMsg) {
          extractStatusMsg.textContent = `Extracted via ${methodSummary} — original page untouched.`;
        }
        logAction("EXTRACT TEXT", `Extracted ${res.lineCount} line(s) (${methodSummary})`);
        showStatus(
          `Extracted ${res.lineCount} line(s) via ${methodSummary}. Copy or save as .txt / .docx.`,
          "success",
          "TEXT EXTRACTED"
        );
      } else {
        if (extractStatusMsg) {
          extractStatusMsg.textContent =
            "No text detected (try switching OCR Language to '中文 + English' or rotating the page upright).";
        }
        showStatus("No text detected on the selected page(s).", "info", "EXTRACT TEXT");
      }
      return res;
    } catch (err) {
      console.error(err);
      if (extractStatusMsg) {
        extractStatusMsg.textContent = `Error: ${err?.message || err}`;
      }
      showStatus(`Text extraction failed: ${err?.message || err}`, "error", "EXTRACT ERROR");
      return null;
    } finally {
      isExtractingText = false;
      if (runExtractBtn) {
        runExtractBtn.disabled = false;
        runExtractBtn.textContent = "✨ Extract";
      }
      syncExtractOutputActions();
      updateControls();
    }
  }

  openExtractBtn?.addEventListener("click", () => {
    if (!core.getState().pageCount || isExtractingText) return;
    getPreferredExtractLang();
    extractModal?.classList.remove("hidden");
    handleRunTextExtraction({ openModal: false });
  });

  runExtractBtn?.addEventListener("click", () => handleRunTextExtraction({ openModal: false }));

  extractCopyBtn?.addEventListener("click", async () => {
    const text = extractTextOutput?.value || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      extractTextOutput.focus();
      extractTextOutput.select();
      document.execCommand("copy");
    }
    const prevLabel = extractCopyBtn.textContent;
    extractCopyBtn.textContent = "✓ Copied!";
    setTimeout(() => {
      extractCopyBtn.textContent = prevLabel;
    }, 1600);
    showStatus("Copied extracted text to clipboard.", "success", "COPIED");
  });

  extractTxtBtn?.addEventListener("click", () => {
    const text = extractTextOutput?.value || "";
    if (!text) return;
    const base = String(fileName || "document").replace(/\.[^.]+$/, "");
    const utf8Bytes = new TextEncoder().encode(text);
    downloadBytesAsFile(utf8Bytes, `${base}_extracted.txt`, "text/plain;charset=utf-8");
    logAction("EXTRACT TEXT", `Saved "${base}_extracted.txt"`);
    showStatus(`Downloaded "${base}_extracted.txt".`, "success", "SAVED .TXT");
  });

  extractDocxBtn?.addEventListener("click", async () => {
    const text = extractTextOutput?.value || "";
    if (!text) return;
    try {
      extractDocxBtn.disabled = true;
      const docx = await buildDocxFromPlainText(text, { fileName });
      downloadBytesAsFile(docx.bytes, docx.downloadName, docx.mimeType);
      logAction("EXTRACT TEXT", `Saved "${docx.downloadName}"`);
      showStatus(`Downloaded Word document "${docx.downloadName}".`, "success", "SAVED .DOCX");
    } catch (err) {
      showStatus(`Could not build .docx: ${err?.message || err}`, "error", "ERROR");
    } finally {
      syncExtractOutputActions();
    }
  });

  // Merge & Split PDF Modal Wiring
  function compressPageNumbersToRangeString(numsSorted) {
    if (!numsSorted.length) return "";
    const groups = [];
    let start = numsSorted[0];
    let prev = numsSorted[0];
    for (let i = 1; i < numsSorted.length; i++) {
      const cur = numsSorted[i];
      if (cur === prev + 1) {
        prev = cur;
      } else {
        groups.push(start === prev ? `${start}` : `${start}-${prev}`);
        start = cur;
        prev = cur;
      }
    }
    groups.push(start === prev ? `${start}` : `${start}-${prev}`);
    return groups.join(", ");
  }

  function syncChipsFromRangeInput() {
    const total = core.getState().pageCount || 0;
    selectedChipPages.clear();
    if (total > 0 && splitRangeInput?.value.trim()) {
      try {
        const indices = parsePageRangeSpec(splitRangeInput.value, total);
        indices.forEach((idx) => selectedChipPages.add(idx + 1));
      } catch {
        // Ignore partial typing in range box
      }
    }
    splitPageChips?.querySelectorAll(".page-chip").forEach((chip) => {
      const p = Number(chip.dataset.pageNum);
      chip.classList.toggle("selected", selectedChipPages.has(p));
    });
  }

  function updateSplitModeUi() {
    const mode = splitActionMode?.value || "extract";
    const hasPdf = Boolean(core.getState().pageCount);
    const isEvery = mode === "every";
    const isRotate = mode === "rotate";
    splitEveryGroup?.classList.toggle("hidden", !isEvery);
    splitRangeGroup?.classList.toggle("hidden", isEvery);
    splitRotateGroup?.classList.toggle("hidden", !isRotate);

    if (splitRangeLabel) {
      if (mode === "extract") {
        splitRangeLabel.innerHTML =
          'Pages to Extract (e.g. <code>1-3, 5</code> or <code>3, 1, 2</code> to reorder)';
      } else if (mode === "ranges") {
        splitRangeLabel.innerHTML =
          'Comma-Separated Range Groups for .zip (e.g. <code>1-2, 3-4, 5</code>)';
      } else if (mode === "rotate") {
        splitRangeLabel.innerHTML =
          'Pages to Rotate in Current PDF (e.g. <code>1-3, 5</code> or <code>all</code>)';
      } else if (mode === "delete") {
        splitRangeLabel.innerHTML =
          'Pages to Delete from Current PDF (e.g. <code>2, 4-5</code> — Undoable)';
      }
    }

    if (splitOpenBtn) {
      splitOpenBtn.classList.toggle("hidden", mode !== "extract");
      splitOpenBtn.disabled = !hasPdf;
    }
    if (splitRunBtn) {
      splitRunBtn.disabled = !hasPdf;
      splitRunBtn.classList.remove("btn-danger", "btn-primary");
      if (mode === "delete") {
        splitRunBtn.classList.add("btn-danger");
        splitRunBtn.textContent = "🗑️ Delete Selected Pages";
      } else if (mode === "rotate") {
        splitRunBtn.classList.add("btn-primary");
        splitRunBtn.textContent = "🔄 Rotate Selected Pages";
      } else {
        splitRunBtn.classList.add("btn-primary");
        splitRunBtn.textContent =
          mode === "extract" ? "⬇ Extract & Download PDF" : "⬇ Split & Download .zip";
      }
    }
  }

  function refreshSplitModalState() {
    const total = core.getState().pageCount || 0;
    const hasPdf = total > 0;
    if (mergeAddCurrentBtn) mergeAddCurrentBtn.disabled = !hasPdf;

    if (splitDocInfo) {
      splitDocInfo.textContent = hasPdf
        ? `${fileName} (${total} page${total > 1 ? "s" : ""})`
        : "No PDF currently open — choose a PDF to split or extract:";
    }
    splitControlsWrap?.classList.toggle("disabled-area", !hasPdf);

    if (splitPageChips) {
      splitPageChips.innerHTML = "";
      if (hasPdf) {
        const curPage1Based = (core.getCurrentPage() || 0) + 1;
        if (!splitRangeInput.value.trim()) {
          splitRangeInput.value = total > 1 ? `1-${Math.min(2, total)}` : "1";
        }
        for (let p = 1; p <= total; p++) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "page-chip";
          btn.dataset.pageNum = String(p);
          btn.textContent = String(p);
          btn.title = p === curPage1Based ? `Page ${p} (current view)` : `Page ${p}`;
          btn.addEventListener("click", () => {
            if (selectedChipPages.has(p)) selectedChipPages.delete(p);
            else selectedChipPages.add(p);
            const sorted = Array.from(selectedChipPages).sort((a, b) => a - b);
            splitRangeInput.value =
              splitActionMode?.value === "ranges"
                ? sorted.join(", ")
                : compressPageNumbersToRangeString(sorted);
            syncChipsFromRangeInput();
          });
          splitPageChips.appendChild(btn);
        }
        syncChipsFromRangeInput();
      }
    }
    updateSplitModeUi();
  }

  function switchPagesTab(tabName) {
    document.querySelectorAll(".pages-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.pagesTab === tabName);
    });
    document.querySelectorAll(".pages-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `pages-panel-${tabName}`);
    });
    refreshSplitModalState();
  }

  function openPagesModal(preferredTab = null) {
    if (!pagesModal) return;
    if (pagesProgressStatus) pagesProgressStatus.textContent = "";
    const tab = preferredTab || "merge";
    switchPagesTab(tab);
    renderQueuedMergeItems();
    pagesModal.classList.remove("hidden");
  }

  openPagesBtn?.addEventListener("click", () => openPagesModal(core.getState().pageCount > 1 ? "split" : "merge"));
  emptyPagesBtn?.addEventListener("click", () => openPagesModal("merge"));

  document.querySelectorAll(".pages-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchPagesTab(tab.dataset.pagesTab));
  });

  function renderQueuedMergeItems() {
    if (!mergeFilesList) return;
    const hasItems = queuedMergeItems.length > 0;
    mergeFilesList.classList.toggle("hidden", !hasItems);
    mergeClearBtn?.classList.toggle("hidden", !hasItems);
    if (mergeOpenBtn) mergeOpenBtn.disabled = !hasItems;
    if (mergeDownloadBtn) mergeDownloadBtn.disabled = !hasItems;

    if (!hasItems) {
      mergeFilesList.innerHTML = "";
      return;
    }

    mergeFilesList.innerHTML = "";
    queuedMergeItems.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "merge-item-row";
      row.innerHTML = `
        <div class="merge-item-meta">
          <span class="merge-item-title" title="${escapeHtml(item.name)}">${idx + 1}. ${escapeHtml(item.name)}</span>
          <span class="merge-page-badge">${item.pageCount} p</span>
        </div>
        <input
          type="text"
          class="merge-range-input"
          data-range-idx="${idx}"
          value="${escapeHtml(item.rangeSpec || "")}"
          placeholder="All (e.g. 1-${item.pageCount})"
          title="Leave blank for all ${item.pageCount} page(s), or enter a range like 1-2, 4"
        />
        <span class="conv-file-btns">
          ${queuedMergeItems.length > 1 ? `<button type="button" class="btn btn-xs btn-ghost" data-m-up="${idx}" title="Move up">↑</button><button type="button" class="btn btn-xs btn-ghost" data-m-down="${idx}" title="Move down">↓</button>` : ""}
          <button type="button" class="btn btn-xs btn-ghost" data-m-del="${idx}" title="Remove">✕</button>
        </span>
      `;
      mergeFilesList.appendChild(row);
    });

    mergeFilesList.querySelectorAll("[data-range-idx]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const i = Number(inp.dataset.rangeIdx);
        if (queuedMergeItems[i]) queuedMergeItems[i].rangeSpec = inp.value;
      });
    });
    mergeFilesList.querySelectorAll("[data-m-up]").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.mUp);
        if (i > 0) {
          [queuedMergeItems[i - 1], queuedMergeItems[i]] = [queuedMergeItems[i], queuedMergeItems[i - 1]];
          renderQueuedMergeItems();
        }
      });
    });
    mergeFilesList.querySelectorAll("[data-m-down]").forEach((b) => {
      b.addEventListener("click", () => {
        const i = Number(b.dataset.mDown);
        if (i < queuedMergeItems.length - 1) {
          [queuedMergeItems[i + 1], queuedMergeItems[i]] = [queuedMergeItems[i], queuedMergeItems[i + 1]];
          renderQueuedMergeItems();
        }
      });
    });
    mergeFilesList.querySelectorAll("[data-m-del]").forEach((b) => {
      b.addEventListener("click", () => {
        queuedMergeItems.splice(Number(b.dataset.mDel), 1);
        renderQueuedMergeItems();
      });
    });
  }

  async function addFilesToMergeQueue(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    try {
      for (const f of files) {
        if (pagesProgressStatus) pagesProgressStatus.textContent = `Inspecting "${f.name}"...`;
        const item = await prepareMergeItemFromFile(f, {
          onProgress: (msg) => {
            if (pagesProgressStatus) pagesProgressStatus.textContent = msg;
          },
        });
        queuedMergeItems.push(item);
      }
      if (pagesProgressStatus) {
        const totalPages = queuedMergeItems.reduce((acc, it) => acc + it.pageCount, 0);
        pagesProgressStatus.textContent = `${queuedMergeItems.length} file(s) queued (${totalPages} total pages).`;
      }
      renderQueuedMergeItems();
    } catch (err) {
      console.error(err);
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`Could not queue file for merge: ${err?.message || err}`, "error", "MERGE");
    }
  }

  mergeFilesInput?.addEventListener("change", async () => {
    if (mergeFilesInput.files?.length) {
      await addFilesToMergeQueue(mergeFilesInput.files);
      mergeFilesInput.value = "";
    }
  });

  mergeDropBox?.addEventListener("dragover", (e) => {
    e.preventDefault();
    mergeDropBox.classList.add("drag-over");
  });
  mergeDropBox?.addEventListener("dragleave", () => mergeDropBox.classList.remove("drag-over"));
  mergeDropBox?.addEventListener("drop", async (e) => {
    e.preventDefault();
    mergeDropBox.classList.remove("drag-over");
    if (e.dataTransfer?.files?.length) {
      await addFilesToMergeQueue(e.dataTransfer.files);
    }
  });

  mergeAddCurrentBtn?.addEventListener("click", async () => {
    if (!core.getState().pageCount) return;
    try {
      mergeAddCurrentBtn.disabled = true;
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Capturing active PDF "${fileName}"...`;
      const exported = await exportHybridPdf(core, {
        formFields,
        formValues,
        flattenForms: false,
      });
      queuedMergeItems.push({
        name: `${fileName} (open)`,
        baseName: fileName.replace(/\.pdf$/i, ""),
        bytes: exported.bytes,
        pageCount: core.getState().pageCount,
        rangeSpec: "",
      });
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Added "${fileName}" to merge queue.`;
      renderQueuedMergeItems();
    } catch (err) {
      showStatus(`Could not add active PDF: ${err?.message || err}`, "error", "MERGE");
    } finally {
      mergeAddCurrentBtn.disabled = !core.getState().pageCount;
    }
  });

  mergeClearBtn?.addEventListener("click", () => {
    queuedMergeItems = [];
    if (pagesProgressStatus) pagesProgressStatus.textContent = "";
    renderQueuedMergeItems();
  });

  async function executeMergeQueue({ openInEditor = true } = {}) {
    if (!queuedMergeItems.length) return;
    if (mergeOpenBtn) mergeOpenBtn.disabled = true;
    if (mergeDownloadBtn) mergeDownloadBtn.disabled = true;
    try {
      const res = await mergePdfItems(queuedMergeItems, {
        onProgress: (msg) => {
          if (pagesProgressStatus) pagesProgressStatus.textContent = msg;
        },
      });
      if (openInEditor) {
        closeModal("pages-modal");
        const mergedCount = queuedMergeItems.length;
        queuedMergeItems = [];
        renderQueuedMergeItems();
        await loadPdfBytes(res.bytes, res.fileName);
        logAction("MERGE", `Merged ${mergedCount} file(s) → ${res.fileName} (${res.pageCount} pages)`);
        showStatus(`Merged into "${res.fileName}" (${res.pageCount} pages).`, "success", "MERGED");
      } else {
        downloadBytesAsFile(res.bytes, res.fileName, "application/pdf");
        if (pagesProgressStatus) {
          pagesProgressStatus.textContent = `Downloaded "${res.fileName}" (${res.pageCount} pages)!`;
        }
        logAction("MERGE", `Downloaded merged PDF "${res.fileName}" (${res.pageCount} pages)`);
        showStatus(`Merged and downloaded "${res.fileName}" (${res.pageCount} pages).`, "success", "SAVED");
      }
    } catch (err) {
      console.error(err);
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`Merge failed: ${err?.message || err}`, "error", "MERGE");
    } finally {
      renderQueuedMergeItems();
    }
  }

  mergeOpenBtn?.addEventListener("click", () => executeMergeQueue({ openInEditor: true }));
  mergeDownloadBtn?.addEventListener("click", () => executeMergeQueue({ openInEditor: false }));

  splitFileInput?.addEventListener("change", async () => {
    const f = splitFileInput.files?.[0];
    if (!f) return;
    const buf = await f.arrayBuffer();
    await loadPdfBytes(new Uint8Array(buf), f.name);
    splitFileInput.value = "";
    if (splitRangeInput) splitRangeInput.value = "";
    refreshSplitModalState();
  });

  splitActionMode?.addEventListener("change", updateSplitModeUi);
  splitRangeInput?.addEventListener("input", syncChipsFromRangeInput);

  splitSelectAllBtn?.addEventListener("click", () => {
    const total = core.getState().pageCount || 0;
    if (!total) return;
    splitRangeInput.value = total === 1 ? "1" : `1-${total}`;
    syncChipsFromRangeInput();
  });

  splitClearSelBtn?.addEventListener("click", () => {
    splitRangeInput.value = "";
    syncChipsFromRangeInput();
    splitRangeInput.focus();
  });

  async function handleExtractPagesAction(rangeSpec, { openInEditor = false } = {}) {
    if (!core.getState().pageCount) {
      showStatus("Open a PDF first before extracting pages.", "error", "NO PDF");
      return;
    }
    const res = await extractPagesFromCore(core, rangeSpec, {
      formFields,
      formValues,
      fileName,
      onProgress: (msg) => {
        if (pagesProgressStatus) pagesProgressStatus.textContent = msg;
      },
    });
    if (openInEditor) {
      closeModal("pages-modal");
      await loadPdfBytes(res.bytes, res.fileName);
      logAction("EXTRACT", `Extracted ${res.pageCount} page(s) (${rangeSpec}) → ${res.fileName}`);
      showStatus(`Opened extracted PDF "${res.fileName}" (${res.pageCount} page${res.pageCount > 1 ? "s" : ""}).`, "success", "EXTRACTED");
    } else {
      downloadBytesAsFile(res.bytes, res.fileName, "application/pdf");
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Downloaded "${res.fileName}"!`;
      logAction("EXTRACT", `Downloaded ${res.pageCount} extracted page(s) → "${res.fileName}"`);
      showStatus(`Downloaded extracted PDF "${res.fileName}" (${res.pageCount} page${res.pageCount > 1 ? "s" : ""}).`, "success", "EXTRACTED");
    }
  }

  async function handleDeletePagesAction(rangeSpec) {
    if (!core.getState().pageCount) {
      showStatus("Open a PDF first before deleting pages.", "error", "NO PDF");
      return;
    }
    if (core.originalEdit) {
      core.finishOriginalEdit?.();
      await commitPendingInlineEditsNow();
    }
    const priorSnap = captureDocSnapshot();
    const res = await deletePagesFromCore(core, rangeSpec, {
      formFields,
      formValues,
      fileName,
      onProgress: (msg) => {
        if (pagesProgressStatus) pagesProgressStatus.textContent = msg;
      },
    });
    if (priorSnap) {
      docUndoBytesStack.push(priorSnap);
      docRedoBytesStack = [];
    }
    await loadPdfBytes(res.bytes, fileName, {
      resetHistory: false,
      preserveViewport: false,
      preserveOverlays: false,
      silent: true,
    });
    if (splitRangeInput) splitRangeInput.value = "";
    refreshSplitModalState();
    logAction("PAGES", `Deleted ${res.deletedCount} page(s) (${rangeSpec}); ${res.remainingCount} remaining`);
    showStatus(
      `Deleted ${res.deletedCount} page(s) (${res.remainingCount} page${res.remainingCount > 1 ? "s" : ""} left). Click ↩ Undo to restore.`,
      "success",
      "DELETED PAGES"
    );
  }

  async function handleSplitToZipAction({ mode = "every", everyN = 1, rangesSpec = "" } = {}) {
    if (!core.getState().pageCount) {
      showStatus("Open a PDF first before splitting pages.", "error", "NO PDF");
      return;
    }
    const res = await splitCorePdfToZip(core, {
      mode,
      everyN,
      rangesSpec,
      formFields,
      formValues,
      fileName,
      onProgress: (msg) => {
        if (pagesProgressStatus) pagesProgressStatus.textContent = msg;
      },
    });
    downloadBytesAsFile(res.bytes, res.downloadName, res.mimeType);
    if (pagesProgressStatus) pagesProgressStatus.textContent = `Downloaded "${res.downloadName}"!`;
    logAction("SPLIT", `Split PDF into ${res.partCount} file(s) → "${res.downloadName}"`);
    showStatus(
      `Split PDF into ${res.partCount} file(s) ("${res.downloadName}").`,
      "success",
      "SPLIT"
    );
  }

  splitOpenBtn?.addEventListener("click", async () => {
    try {
      splitOpenBtn.disabled = true;
      splitRunBtn.disabled = true;
      await handleExtractPagesAction(splitRangeInput?.value || "1", { openInEditor: true });
    } catch (err) {
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`Extract failed: ${err?.message || err}`, "error", "EXTRACT");
    } finally {
      updateSplitModeUi();
    }
  });

  splitRunBtn?.addEventListener("click", async () => {
    const mode = splitActionMode?.value || "extract";
    try {
      splitRunBtn.disabled = true;
      if (splitOpenBtn) splitOpenBtn.disabled = true;
      if (mode === "extract") {
        await handleExtractPagesAction(splitRangeInput?.value || "1", { openInEditor: false });
      } else if (mode === "every") {
        await handleSplitToZipAction({ mode: "every", everyN: Number(splitEveryN?.value || 1) });
      } else if (mode === "ranges") {
        await handleSplitToZipAction({ mode: "ranges", rangesSpec: splitRangeInput?.value || "" });
      } else if (mode === "rotate") {
        await handleRotatePagesAction({
          deltaDegrees: Number(splitRotateDeg?.value || 90),
          rangeSpec: splitRangeInput?.value || "all",
        });
        closeModal("pages-modal");
      } else if (mode === "delete") {
        await handleDeletePagesAction(splitRangeInput?.value || "");
        closeModal("pages-modal");
      }
    } catch (err) {
      if (pagesProgressStatus) pagesProgressStatus.textContent = `Error: ${err?.message || err}`;
      showStatus(`Page operation failed: ${err?.message || err}`, "error", "PAGES");
    } finally {
      updateSplitModeUi();
    }
  });

  verbalHelpBtn.addEventListener("click", () => {
    examplesPopover.classList.add("hidden");
    helpModal.classList.remove("hidden");
  });

  // Verbal Command Execution (with PDF-Vocabulary Fuzzy Snapping & 1-Click Confirmation)
  async function executeVerbalCommand(
    raw,
    { fromSpeech = false, preParsedCommand = null, skipFuzzy = false } = {}
  ) {
    hideVoiceConfirmBar();
    let cmd = preParsedCommand || window.VerbalCommandParser.parse(raw, { fromSpeech });
    if (cmd.type === "empty") return;

    if (cmd.type === "undo") return doUndo();
    if (cmd.type === "redo") return doRedo();
    if (cmd.type === "zoom_in") return core.zoomIn();
    if (cmd.type === "zoom_out") return core.zoomOut();
    if (cmd.type === "open_converter") {
      if (fromSpeech) verbalInput.value = "";
      openConvertModal();
      return;
    }
    if (cmd.type === "open_merge") {
      if (fromSpeech) verbalInput.value = "";
      openPagesModal("merge");
      return;
    }
    if (cmd.type === "open_split") {
      if (fromSpeech) verbalInput.value = "";
      openPagesModal("split");
      return;
    }

    if (!core.getState().pageCount) {
      showStatus("Open a PDF (or click Sample) before running commands.", "error", "NO PDF");
      return;
    }

    if (cmd.type === "unknown") {
      if (fromSpeech) {
        verbalInput.value = raw;
        verbalInput.focus();
        showStatus(
          `Heard "${raw}" — edit in the command bar above (e.g. replace "..." with "...") and press Enter.`,
          "info",
          "VOICE"
        );
      } else {
        showStatus(
          `Didn't recognize "${raw}". Click "Examples ▾" to see supported commands.`,
          "error",
          "COMMAND"
        );
      }
      return;
    }

    let snapNote = "";
    const needsDocTarget = [
      "replace",
      "delete_text",
      "insert_around",
      "highlight",
      "fill_field",
      "check_field",
    ].includes(cmd.type);

    if (!skipFuzzy && needsDocTarget) {
      const speechIndex = await getOrBuildSpeechIndex();
      const resolved = resolveSpokenCommandAgainstPdf(cmd, speechIndex);
      if (resolved.snaps.length > 0) {
        const s0 = resolved.snaps[0];
        snapNote = ` (matched "${s0.from}" → "${s0.to}")`;
      }

      if (fromSpeech && resolved.confidence === "medium") {
        // Medium confidence fuzzy match: pre-fill command input and offer 1-click confirmation
        pendingConfirmCommand = resolved;
        if (resolved.formatted) {
          verbalInput.value = resolved.formatted;
        }
        const snapSummary =
          resolved.snaps.length > 0
            ? `Heard "${resolved.snaps[0].from}" → matched "${resolved.snaps[0].to}" in PDF.`
            : `Confirm voice command: ${resolved.formatted || raw}`;
        if (voiceConfirmText && voiceConfirmBar) {
          voiceConfirmText.textContent = `${snapSummary} Run ${resolved.formatted}?`;
          voiceConfirmBar.classList.remove("hidden");
        }
        showStatus(`${snapSummary} Click "✓ Apply" to run or "✎ Edit" to adjust.`, "info", "CONFIRM");
        return;
      }

      cmd = resolved.command;
      if (fromSpeech && resolved.formatted) {
        verbalInput.value = resolved.formatted;
      }
    }

    switch (cmd.type) {
      case "replace": {
        const outcome = await runBulkReplace({
          find: cmd.find,
          replace: cmd.replace,
          pageIndex: cmd.pageIndex,
        });
        if (outcome.total > 0) {
          if (fromSpeech) verbalInput.value = "";
          logAction("REPLACE", `"${cmd.find}" → "${cmd.replace}" (${outcome.total}x)`);
          showStatus(
            `Replaced "${cmd.find}" with "${cmd.replace}" (${outcome.total}x)${snapNote}.`,
            "success",
            "EDITED"
          );
        } else {
          showStatus(`Could not find "${cmd.find}" in this PDF.`, "error", "NOT FOUND");
        }
        break;
      }
      case "delete_text": {
        const outcome = await runBulkReplace({
          find: cmd.find,
          replace: "",
          pageIndex: cmd.pageIndex,
        });
        if (outcome.total > 0) {
          if (fromSpeech) verbalInput.value = "";
          logAction("DELETE", `Deleted "${cmd.find}" (${outcome.total}x)`);
          showStatus(`Deleted "${cmd.find}" (${outcome.total}x)${snapNote}.`, "success", "DELETED");
        } else {
          showStatus(`Could not find "${cmd.find}" to delete.`, "error", "NOT FOUND");
        }
        break;
      }
      case "insert_around": {
        const priorSnap = captureDocSnapshot();
        const res = await insertAroundWithPdfium(core, {
          ...cmd,
          strictBlack: Boolean(formatGuardStrict?.checked),
          formFields,
          formValues,
        });
        if (res.changed > 0 && res.bytes) {
          if (fromSpeech) verbalInput.value = "";
          if (priorSnap) {
            docUndoBytesStack.push(priorSnap);
            docRedoBytesStack = [];
          }
          await loadPdfBytes(res.bytes, fileName, {
            resetHistory: false,
            preserveViewport: true,
            preserveOverlays: true,
            silent: true,
          });
          logAction("INSERT", `Inserted "${cmd.insertText}" ${cmd.position} "${cmd.anchor}"`);
          showStatus(
            `Inserted "${cmd.insertText}" ${cmd.position} "${cmd.anchor}"${snapNote}.`,
            "success",
            "INSERTED"
          );
        } else {
          showStatus(`Could not find anchor "${cmd.anchor}".`, "error", "NOT FOUND");
        }
        break;
      }
      case "unify_font":
        if (fromSpeech) verbalInput.value = "";
        await handleUnifyFont(cmd.font);
        break;
      case "highlight": {
        if (!core.pdf) break;
        const matches = await findFallbackTextMatches(core.pdf, core.getPages(), cmd.find, {
          pageIndex: cmd.pageIndex,
        });
        if (!matches.length) {
          showStatus(`Could not find "${cmd.find}" to highlight.`, "error", "NOT FOUND");
          break;
        }
        for (const m of matches) {
          core.addShape("rect", {
            pageIndex: m.pageIndex,
            x: Math.max(0, m.x - 1),
            y: Math.max(0, m.y - 1),
            width: Math.max(12, m.width + 2),
            height: Math.max(10, m.height + 2),
            fill: "#fde047",
            opacity: 0.42,
            stroke: null,
            strokeWidth: 0,
          });
        }
        if (fromSpeech) verbalInput.value = "";
        logAction("HIGHLIGHT", `Highlighted "${cmd.find}" (${matches.length}x)`);
        setMode("select", "fill");
        showStatus(`Highlighted "${cmd.find}" (${matches.length}x)${snapNote}.`, "success", "HIGHLIGHTED");
        break;
      }
      case "check_format": {
        if (fromSpeech) verbalInput.value = "";
        switchDrawerTab("format");
        const rep = await runFormatAudit({ syncToolStyle: false });
        if (rep) {
          showStatus(
            rep.issuesCount === 0
              ? "Format Check: Clean! Colors, font sizes, and spacing look consistent."
              : `Format Check found ${rep.issuesCount} item(s). Click Auto-Fix in the Format tab.`,
            rep.issuesCount === 0 ? "success" : "info",
            "FORMAT"
          );
        }
        break;
      }
      case "fix_format":
        if (fromSpeech) verbalInput.value = "";
        switchDrawerTab("format");
        await runFormatAutoFix();
        break;
      case "fill_field": {
        const target = setFormField(cmd.field, cmd.value);
        if (target) {
          if (fromSpeech) verbalInput.value = "";
          core.goToPage(target.pageIndex || 0);
          showStatus(`Filled "${target.name}" with "${cmd.value}"${snapNote}.`, "success", "FORM");
        } else {
          showStatus(`No form field matching "${cmd.field}" found.`, "error", "NO FIELD");
        }
        break;
      }
      case "check_field": {
        const target = setFormField(cmd.field, cmd.checked);
        if (target) {
          if (fromSpeech) verbalInput.value = "";
          core.goToPage(target.pageIndex || 0);
          showStatus(
            `${cmd.checked ? "Checked" : "Unchecked"} "${target.name}"${snapNote}.`,
            "success",
            "FORM"
          );
        } else {
          showStatus(`No checkbox matching "${cmd.field}" found.`, "error", "NO FIELD");
        }
        break;
      }
      case "sign": {
        if (fromSpeech) verbalInput.value = "";
        if (cmd.name) {
          const sig = window.SignaturePadController.renderTypedSignature(cmd.name, "script", "#1e3a8a");
          if (sig) {
            addSavedSignature({ ...sig, label: cmd.name });
            const pages = core.getPages();
            let targetIdx = pages.length - 1;
            let p = pages[targetIdx];
            let sigX = Math.max(48, p.width * 0.1);
            let sigY = Math.max(60, p.height * 0.62);
            if (core.pdf) {
              const cues = await findFallbackTextMatches(core.pdf, pages, "signature");
              if (cues.length) {
                const cue = cues[cues.length - 1];
                targetIdx = cue.pageIndex;
                p = pages[targetIdx];
                sigX = Math.max(36, cue.x + 12);
                sigY = Math.min(p.height - 60, cue.y + cue.height + 8);
              }
            }
            await core.addImage(sig.dataUrl, {
              pageIndex: targetIdx,
              x: sigX,
              y: sigY,
              width: 170,
              lockAspect: true,
            });
            logAction("SIGN", `Signed as "${cmd.name}" on p.${targetIdx + 1}`);
            core.goToPage(targetIdx);
            setMode("select", "fill");
            showStatus(`Signed as "${cmd.name}" on Page ${targetIdx + 1}. Drag to adjust.`, "success", "SIGNED");
          }
        } else {
          openSignatureModal();
        }
        break;
      }
      case "add_date":
        if (fromSpeech) verbalInput.value = "";
        stampTodayDate();
        break;
      case "goto_page":
        if (fromSpeech) verbalInput.value = "";
        core.goToPage(cmd.pageIndex);
        break;
      case "next_page":
        if (fromSpeech) verbalInput.value = "";
        nextPageBtn.click();
        break;
      case "prev_page":
        if (fromSpeech) verbalInput.value = "";
        prevPageBtn.click();
        break;
      case "export":
        if (fromSpeech) verbalInput.value = "";
        exportPdfBtn.click();
        break;
      case "export_word":
        if (fromSpeech) verbalInput.value = "";
        await handleExportPdfToDocx("editable");
        break;
      case "export_images":
        if (fromSpeech) verbalInput.value = "";
        await handleExportPdfToImages({ formatOverride: cmd.format || "png" });
        break;
      case "split_pdf":
        if (fromSpeech) verbalInput.value = "";
        await handleSplitToZipAction({
          mode: cmd.mode || "every",
          everyN: cmd.everyN || 1,
          rangesSpec: cmd.rangesSpec || "",
        });
        break;
      case "extract_pages":
        if (fromSpeech) verbalInput.value = "";
        await handleExtractPagesAction(cmd.rangeSpec, { openInEditor: false });
        break;
      case "delete_pages":
        if (fromSpeech) verbalInput.value = "";
        await handleDeletePagesAction(cmd.rangeSpec);
        break;
      case "rotate_pages": {
        if (fromSpeech) verbalInput.value = "";
        const spec =
          cmd.rangeSpec ||
          (typeof cmd.pageIndex === "number" && cmd.pageIndex >= 0
            ? String(cmd.pageIndex + 1)
            : "");
        await handleRotatePagesAction({
          deltaDegrees: cmd.deltaDegrees || 90,
          rangeSpec: spec,
        });
        break;
      }
      case "extract_text":
        if (fromSpeech) verbalInput.value = "";
        await handleRunTextExtraction({
          scope: cmd.scope || "current",
          mode: cmd.mode || "auto",
          lang: cmd.lang || null,
          openModal: true,
        });
        break;
      default:
        showStatus(
          `Didn't recognize "${raw}". Click "Examples ▾" to see supported commands.`,
          "error",
          "COMMAND"
        );
    }
  }

  voiceConfirmApply?.addEventListener("click", async () => {
    if (!pendingConfirmCommand) return;
    const toRun = pendingConfirmCommand;
    hideVoiceConfirmBar();
    verbalInput.value = "";
    await executeVerbalCommand(toRun.formatted, {
      fromSpeech: false,
      preParsedCommand: toRun.command,
      skipFuzzy: true,
    });
  });

  voiceConfirmEdit?.addEventListener("click", () => {
    hideVoiceConfirmBar();
    verbalInput.focus();
    verbalInput.select();
  });

  voiceConfirmDismiss?.addEventListener("click", hideVoiceConfirmBar);

  runVerbalBtn.addEventListener("click", async () => {
    const val = verbalInput.value.trim();
    if (!val) return;
    verbalInput.value = "";
    await executeVerbalCommand(val);
  });

  verbalInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runVerbalBtn.click();
    }
  });

  // Examples Popover Chips
  document.querySelectorAll(".cmd-chip").forEach((chip) => {
    chip.addEventListener("click", async () => {
      examplesPopover.classList.add("hidden");
      examplesToggleBtn.setAttribute("aria-expanded", "false");
      const tpl = chip.dataset.cmd || "";
      if (!tpl) return;
      if (chip.dataset.autorun === "true") {
        await executeVerbalCommand(tpl);
        return;
      }
      verbalInput.value = tpl;
      verbalInput.focus();
      const firstEmpty = tpl.indexOf('""');
      if (firstEmpty !== -1) {
        verbalInput.setSelectionRange(firstEmpty + 1, firstEmpty + 1);
      }
    });
  });

  // 100% Local Offline Speech Recognition (Whisper Base WASM Web Worker)
  const micDot = voiceMicBtn.querySelector(".mic-dot");
  let isSpeechBusy = false;

  const savedSpeechLang = (() => {
    try {
      return localStorage.getItem("verbalpdf_speech_lang") || "english";
    } catch {
      return "english";
    }
  })();

  function syncSpeechLangPlaceholder(lang) {
    if (!verbalInput) return;
    if (lang === "chinese") {
      verbalInput.placeholder =
        '输入或语音说出指令 — 例如：把 "February 1" 改成 "March 15"  或  填写 "Full Name" 为 "张三"';
    } else {
      verbalInput.placeholder =
        'Tell VerbalPDF what to change — e.g. replace "February 1" with "March 15"  or  sign as "Jane Doe"';
    }
  }

  if (speechLangSelect) {
    speechLangSelect.value = ["english", "chinese", "auto"].includes(savedSpeechLang)
      ? savedSpeechLang
      : "english";
    syncSpeechLangPlaceholder(speechLangSelect.value);
    speechLangSelect.addEventListener("change", () => {
      syncSpeechLangPlaceholder(speechLangSelect.value);
      try {
        localStorage.setItem("verbalpdf_speech_lang", speechLangSelect.value);
      } catch {}
    });
  }

  const localSpeech = new LocalSpeechRecognizer({
    onReady: ({ model, threads }) => {
      voiceMicBtn.dataset.speechModel = `${model}:${threads}t`;
    },
    onStatus: (stage, message) => {
      if (stage === "error") {
        voiceMicBtn.dataset.speechError = message;
        showStatus(`Local speech error: ${message}`, "error", "LOCAL VOICE");
        return;
      }
      if (!isSpeechBusy) return;
      if (stage === "loading") {
        voiceMicLabel.textContent = "Loading...";
        showStatus(message, "info", "LOCAL VOICE");
      } else if (stage === "listening") {
        voiceMicLabel.textContent = "Stop";
        showStatus(message, "info", "LOCAL VOICE");
      } else if (stage === "decoding" || stage === "transcribing") {
        voiceMicLabel.textContent = "Thinking...";
        showStatus(message, "info", "LOCAL VOICE");
      }
    },
    onVolume: (rms) => {
      if (!micDot) return;
      const scale = Math.min(1.85, 1 + rms * 9);
      micDot.style.transform = `scale(${scale.toFixed(2)})`;
    },
  });

  voiceMicBtn.addEventListener("pointerenter", () => localSpeech.preload(), { once: true });

  function resetMicUi() {
    voiceMicBtn.classList.remove("listening");
    voiceMicLabel.textContent = "🎙️ Speak";
    if (micDot) micDot.style.transform = "";
  }

  voiceMicBtn.addEventListener("click", async () => {
    if (localSpeech.isRecording()) {
      localSpeech.stopRecording();
      return;
    }
    if (isSpeechBusy) return;

    hideVoiceConfirmBar();
    isSpeechBusy = true;
    voiceMicBtn.classList.add("listening");
    voiceMicLabel.textContent = "Starting...";
    const activeLang = speechLangSelect?.value || "english";
    const langLabel = activeLang === "chinese" ? "中文" : activeLang === "auto" ? "Auto" : "EN";
    showStatus(`Starting microphone (100% offline Whisper Base · ${langLabel})...`, "info", "LOCAL VOICE");

    try {
      const transcript = await localSpeech.listenOnce({ language: activeLang });
      resetMicUi();
      if (!transcript) {
        showStatus(
          "No speech heard. Click Speak, say a command clearly, then pause ~1s (or click Stop).",
          "error",
          "LOCAL VOICE"
        );
        return;
      }
      verbalInput.value = transcript;
      showStatus(`Heard: "${transcript}"`, "info", "LOCAL VOICE");
      await executeVerbalCommand(transcript, { fromSpeech: true });
    } catch (err) {
      resetMicUi();
      const msg = err?.message || String(err);
      const friendly = /Permission denied|NotAllowedError/i.test(msg)
        ? "Microphone permission denied. Please allow mic access for localhost in your browser."
        : /NotFoundError|Requested device not found/i.test(msg)
        ? "No microphone detected on this computer."
        : `Voice input error: ${msg}`;
      showStatus(friendly, "error", "LOCAL VOICE");
      verbalInput.focus();
    } finally {
      isSpeechBusy = false;
      resetMicUi();
    }
  });

  // Save / Export PDF
  exportPdfBtn.addEventListener("click", async () => {
    if (!core.getState().pageCount) return;
    try {
      exportPdfBtn.disabled = true;
      exportPdfBtn.textContent = "Saving...";
      const { bytes, mode } = await exportHybridPdf(core, {
        formFields,
        formValues,
        flattenForms: flattenCheckbox.checked,
      });
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const base = fileName.replace(/\.pdf$/i, "");
      a.href = url;
      a.download = `${base}_edited.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showStatus(
        mode === "unlocked-raster"
          ? `Saved "${a.download}" (unlocked restricted PDF).`
          : `Saved "${a.download}".`,
        "success",
        "SAVED"
      );
    } catch (err) {
      console.error(err);
      showStatus(`Save failed: ${err?.message || err}`, "error", "ERROR");
    } finally {
      exportPdfBtn.disabled = false;
      exportPdfBtn.textContent = "⬇ Save PDF";
    }
  });

  // Keyboard Shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    const editingField =
      tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && core.getState().pageCount) {
      e.preventDefault();
      openFindModal();
    } else if (e.key === "Escape") {
      examplesPopover.classList.add("hidden");
      closeModal("signature-modal");
      closeModal("find-modal");
      closeModal("extract-modal");
      closeModal("convert-modal");
      closeModal("pages-modal");
      closeModal("help-modal");
    } else if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "z" &&
      !editingField &&
      !core.getState().canUndo &&
      docUndoBytesStack.length > 0
    ) {
      e.preventDefault();
      doUndo();
    } else if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "y" &&
      !editingField &&
      !core.getState().canRedo &&
      docRedoBytesStack.length > 0
    ) {
      e.preventDefault();
      doRedo();
    }
  });

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  setMode("text-edit", "text-edit");
})();
