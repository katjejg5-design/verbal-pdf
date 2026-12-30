/**
 * VerbalCommandParser: Parses spoken or typed natural-language instructions
 * (in both English and Chinese) into structured PDF editing actions.
 */
window.VerbalCommandParser = (() => {
  const EN_WORD_NUMS = {
    one: "1", first: "1",
    two: "2", second: "2", to: "2", too: "2",
    three: "3", third: "3",
    four: "4", fourth: "4", for: "4",
    five: "5", fifth: "5",
    six: "6", sixth: "6",
    seven: "7", seventh: "7",
    eight: "8", eighth: "8",
    nine: "9", ninth: "9",
    ten: "10", tenth: "10",
  };

  const ZH_CHAR_NUMS = {
    "一": 1, "二": 2, "两": 2, "三": 3, "四": 4,
    "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10,
  };

  function parseChinesePageNumber(str) {
    const s = String(str || "").trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (ZH_CHAR_NUMS[s]) return ZH_CHAR_NUMS[s];
    if (s.length === 2 && s[0] === "十" && ZH_CHAR_NUMS[s[1]]) return 10 + ZH_CHAR_NUMS[s[1]];
    if (s.length === 2 && ZH_CHAR_NUMS[s[0]] && s[1] === "十") return ZH_CHAR_NUMS[s[0]] * 10;
    return null;
  }

  function cleanQuotes(str) {
    return (str || "")
      .trim()
      .replace(/^["'“”‘’「」『』《》]+|["'“”‘’「」『』《》]+$/g, "")
      .trim();
  }

  function normalizeSpokenEnglishArtifacts(input) {
    let s = input
      // Collapse split compound verbs common in ASR output
      .replace(/^re[\s-]+place\b/i, "replace")
      .replace(/^up[\s-]+date\b/i, "update")
      .replace(/^un[\s-]+check\b/i, "uncheck")
      .replace(/^un[\s-]+tick\b/i, "untick")
      .replace(/^un[\s-]+do\b/i, "undo")
      .replace(/^re[\s-]+do\b/i, "redo")
      .replace(/^high[\s-]+light\b/i, "highlight")
      .replace(/^(?:uni\s*fy|unified)\s+font/i, "unify font")
      // Spoken quote cues: "quote X unquote" -> "X"
      .replace(/\b(?:open\s+quote|quote)\s+(.+?)\s+(?:unquote|end\s+quote|close\s+quote)\b/gi, '"$1"');

    // Collapse spelled-out uppercase acronyms like "D W D S" or "T R C" -> "DWDS" / "TRC"
    s = s.replace(/\b(?:[A-Z]\.?\s+){2,5}[A-Z]\.?\b/g, (seq) => seq.replace(/[\s.]+/g, ""));

    // Convert spoken page numbers ("on page two" / "page four")
    s = s.replace(
      /\bpage\s+(one|first|two|second|to|too|three|third|four|fourth|for|five|fifth|six|sixth|seven|seventh|eight|eighth|nine|ninth|ten|tenth)\b/gi,
      (_, w) => `page ${EN_WORD_NUMS[w.toLowerCase()] || w}`
    );

    return s;
  }

  function extractPageModifier(raw) {
    let pageIndex = null;
    let stripped = raw
      .replace(/\s+(?:on|at|in)\s+page\s+(\d+)\s*$/i, (_, p) => {
        pageIndex = Math.max(0, parseInt(p, 10) - 1);
        return "";
      })
      .trim();

    // Chinese page modifier at start or end: "在第2页..." / "...在第 二 页"
    stripped = stripped
      .replace(/^(?:在)?第\s*([0-9一二两三四五六七八九十]+)\s*页[上里中，,\s]*/u, (_, p) => {
        const n = parseChinesePageNumber(p);
        if (n && n > 0) pageIndex = n - 1;
        return "";
      })
      .replace(/[，,\s]*(?:在)?第\s*([0-9一二两三四五六七八九十]+)\s*页(?:上|里|中)?$/u, (_, p) => {
        const n = parseChinesePageNumber(p);
        if (n && n > 0) pageIndex = n - 1;
        return "";
      })
      .trim();

    return { text: stripped, pageIndex };
  }

  function resolveFontKeyword(rawFont) {
    const f = String(rawFont || "").toLowerCase();
    if (/times|serif|宋体|衬线|新罗马/i.test(f)) return "times";
    if (/courier|mono|等宽/i.test(f)) return "courier";
    return "helvetica";
  }

  function formatCommand(cmd) {
    if (!cmd || !cmd.type) return "";
    const pageSuffix =
      typeof cmd.pageIndex === "number" && cmd.pageIndex >= 0 ? ` on page ${cmd.pageIndex + 1}` : "";
    switch (cmd.type) {
      case "replace":
        return `replace "${cmd.find}" with "${cmd.replace}"${pageSuffix}`;
      case "delete_text":
        return `delete "${cmd.find}"${pageSuffix}`;
      case "insert_around":
        return `insert "${cmd.insertText}" ${cmd.position} "${cmd.anchor}"${pageSuffix}`;
      case "highlight":
        return `highlight "${cmd.find}"${pageSuffix}`;
      case "fill_field":
        return `fill "${cmd.field}" with "${cmd.value}"`;
      case "check_field":
        return `${cmd.checked ? "check" : "uncheck"} "${cmd.field}"`;
      case "unify_font":
        return `unify font to ${cmd.font === "times" ? "Times" : cmd.font === "courier" ? "Courier" : "Arial"}`;
      case "sign":
        return cmd.name ? `sign as "${cmd.name}"` : "sign";
      case "add_date":
        return "add date";
      case "check_format":
        return "check format";
      case "fix_format":
        return "fix format";
      case "goto_page":
        return `go to page ${(cmd.pageIndex || 0) + 1}`;
      case "next_page":
        return "next page";
      case "prev_page":
        return "previous page";
      case "zoom_in":
        return "zoom in";
      case "zoom_out":
        return "zoom out";
      case "undo":
        return "undo";
      case "redo":
        return "redo";
      case "export":
        return "export pdf";
      case "export_word":
        return "convert to word";
      case "export_images":
        return `convert to ${cmd.format || "png"}`;
      case "open_converter":
        return "open converter";
      case "open_merge":
        return "merge pdf";
      case "open_split":
        return "open split";
      case "split_pdf":
        return cmd.mode === "ranges"
          ? `split pages ${cmd.rangesSpec}`
          : cmd.everyN && cmd.everyN > 1
          ? `split every ${cmd.everyN} pages`
          : "split pdf";
      case "extract_pages":
        return `extract pages ${cmd.rangeSpec}`;
      case "delete_pages":
        return `delete pages ${cmd.rangeSpec}`;
      case "rotate_pages":
        return `rotate ${cmd.rangeSpec ? `pages ${cmd.rangeSpec} ` : "page "}${
          cmd.deltaDegrees === -90 ? "left" : cmd.deltaDegrees === 180 ? "180" : "right"
        }`;
      case "extract_text":
        return cmd.scope === "all" ? "extract all text" : "extract text";
      default:
        return cmd.raw || "";
    }
  }

  function parse(rawInput, { fromSpeech = false } = {}) {
    if (!rawInput || !rawInput.trim()) {
      return { type: "empty" };
    }

    let cleaned = rawInput
      .trim()
      .replace(/[“”]/g, '"')
      .replace(/[‘’]/g, "'");

    if (fromSpeech || !/["'」』》]\s*$/.test(cleaned)) {
      cleaned = cleaned.replace(/[.!?。！？,，;；]+$/g, "").trim();
    }
    if (fromSpeech) {
      cleaned = cleaned
        .replace(/^(?:please|okay|ok|hey|um|uh|well|so|can you|could you|would you)\s+/i, "")
        .replace(/^(?:请|麻烦|帮我|请帮我|把文档里的|把页面上的)\s*/u, (m) =>
          m.includes("把") ? "把" : ""
        )
        .trim();
      cleaned = normalizeSpokenEnglishArtifacts(cleaned);
    }

    // Normalize spoken page range connectors before page-level command matching
    function normalizeRangeTokens(rawSpec) {
      let r = String(rawSpec || "")
        .trim()
        .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "");
      // Replace Chinese numbers (一..十) inside page expressions
      r = r.replace(/[一二两三四五六七八九十]+/gu, (zh) => {
        const n = parseChinesePageNumber(zh);
        return n ? String(n) : zh;
      });
      // Replace spoken English words ("one".."ten")
      r = r.replace(
        /\b(one|first|two|second|three|third|four|fourth|five|fifth|six|sixth|seven|seventh|eight|eighth|nine|ninth|ten|tenth)\b/gi,
        (w) => EN_WORD_NUMS[w.toLowerCase()] || w
      );
      r = r
        .replace(/\s*(?:to|through|thru|至|到)\s*/giu, "-")
        .replace(/\s*(?:and|&|、|以及|和|与)\s*/giu, ", ")
        .replace(/第|页/gu, "")
        .trim();
      return r;
    }

    const cleanedLower = cleaned.toLowerCase();

    // -------------------------------------------------------------------------
    // 0. Page-level Merge / Split / Extract / Delete-Page / Go-to-Page commands
    //    (Matched BEFORE extractPageModifier so trailing "第 2 页" isn't stripped!)
    // -------------------------------------------------------------------------
    if (
      /^(?:open\s+merge|merge|merge\s+pdfs?|merge\s+files?|merge\s+documents?|combine\s+pdfs?|combine\s+files?|join\s+pdfs?|合并|合并\s*pdf|合并文件|合并文档|打开合并)$/iu.test(
        cleanedLower
      )
    ) {
      return { type: "open_merge" };
    }
    if (/^(?:open\s+split|打开拆分|页面管理)$/iu.test(cleanedLower)) {
      return { type: "open_split" };
    }
    let pm = cleaned.match(
      /^(?:split|burst)(?:\s+pdf|\s+document|\s+pages?)?\s+every\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+pages?$/i
    );
    if (pm) {
      const n = parseInt(EN_WORD_NUMS[pm[1].toLowerCase()] || pm[1], 10) || 1;
      return { type: "split_pdf", mode: "every", everyN: Math.max(1, n) };
    }
    pm = cleaned.match(
      /^(?:按)?每\s*([0-9一二两三四五六七八九十]+)\s*页\s*(?:拆分|分割)(?:\s*pdf)?$/iu
    );
    if (pm) {
      const n = parseChinesePageNumber(pm[1]) || parseInt(pm[1], 10) || 1;
      return { type: "split_pdf", mode: "every", everyN: Math.max(1, n) };
    }
    pm = cleaned.match(
      /^(?:split(?:\s+pdf)?\s+(?:by\s+ranges?|into\s+ranges?|pages)|按范围拆分)\s+([0-9,\s\-–—~至到andthrough]+)$/iu
    );
    if (pm) {
      return { type: "split_pdf", mode: "ranges", rangesSpec: normalizeRangeTokens(pm[1]) };
    }
    if (
      /^(?:split|split\s+pdf|split\s+pages|split\s+all\s+pages|burst\s+pdf|separate\s+pages|拆分|拆分\s*pdf|分割\s*pdf|按页拆分|分页导出)$/iu.test(
        cleanedLower
      )
    ) {
      return { type: "split_pdf", mode: "every", everyN: 1 };
    }

    // Extract pages: "extract page 2", "extract pages 1-3, 5", "提取第 1 到 3 页"
    pm = cleaned.match(
      /^(?:extract|keep|export\s+only)\s+pages?\s+(.+)$/i
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[1]);
      if (/^\d/.test(spec)) return { type: "extract_pages", rangeSpec: spec };
    }
    pm = cleaned.match(
      /^(?:提取|抽取|保留|单独导出)\s*第?\s*([0-9一二两三四五六七八九十,\s、，\-–—~至到和与]+?)\s*页$/u
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[1]);
      if (/^\d/.test(spec)) return { type: "extract_pages", rangeSpec: spec };
    }

    // Delete pages: "delete page 2", "remove pages 2-4", "删除第 2 页"
    pm = cleaned.match(
      /^(?:delete|remove|drop)\s+pages?\s+(.+)$/i
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[1]);
      if (/^\d/.test(spec)) return { type: "delete_pages", rangeSpec: spec };
    }
    pm = cleaned.match(
      /^(?:删除|删掉|移除|去掉)\s*第\s*([0-9一二两三四五六七八九十,\s、，\-–—~至到和与]+?)\s*页$/u
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[1]);
      if (/^\d/.test(spec)) return { type: "delete_pages", rangeSpec: spec };
    }
    pm = cleaned.match(
      /^(?:删除|删掉|移除)\s*([0-9]+(?:\s*[-–—~至到,，、]\s*[0-9]+)*)\s*页$/u
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[1]);
      if (/^\d/.test(spec)) return { type: "delete_pages", rangeSpec: spec };
    }

    // Text Extraction commands (PDF text & offline OCR): "extract text", "extract all text", "ocr", "提取文字", "提取全文"
    if (
      /^(?:extract\s+texts?|copy\s+texts?|get\s+texts?|read\s+texts?|ocr|ocr\s+text|ocr\s+page|ocr\s+current\s+page|run\s+ocr|recognize\s+text|scan\s+text)$/i.test(
        cleanedLower
      )
    ) {
      return {
        type: "extract_text",
        scope: "current",
        mode: /^ocr|recognize|scan/i.test(cleanedLower) ? "ocr" : "auto",
        lang: null,
      };
    }
    if (
      /^(?:extract\s+all\s+texts?|extract\s+full\s+text|extract\s+document\s+text|ocr\s+all|ocr\s+all\s+pages?|ocr\s+document|recognize\s+all\s+pages?)$/i.test(
        cleanedLower
      )
    ) {
      return {
        type: "extract_text",
        scope: "all",
        mode: /^ocr|recognize/i.test(cleanedLower) ? "ocr" : "auto",
        lang: null,
      };
    }
    if (
      /^(?:ocr\s+chinese|ocr\s+in\s+chinese|ocr\s+bilingual|extract\s+chinese\s+text|提取文字|提取文本|提取图片文字|提取当前页文字|文字提取|识别|识别文字|ocr\s*识别|文字识别|识别图片文字)$/iu.test(
        cleanedLower
      )
    ) {
      return {
        type: "extract_text",
        scope: "current",
        mode: /ocr|识别/iu.test(cleanedLower) ? "ocr" : "auto",
        lang: /chinese|中文|提取|识别|文字|文本/iu.test(cleanedLower) ? "chi_sim+eng" : null,
      };
    }
    if (/^(?:提取全文|提取全部文字|提取所有页面文字|识别所有页面|识别全部页面|全文识别|全文提取|全文\s*ocr)$/iu.test(cleanedLower)) {
      return {
        type: "extract_text",
        scope: "all",
        mode: /ocr|识别/iu.test(cleanedLower) ? "ocr" : "auto",
        lang: "chi_sim+eng",
      };
    }

    // Rotate pages: "rotate", "rotate page", "rotate left", "rotate all pages", "rotate page 2", "旋转页面", "向左旋转"
    if (
      /^(?:rotate|rotate\s+page|rotate\s+current\s+page|rotate\s+right|rotate\s+page\s+right|rotate\s+clockwise|rotate\s+cw|rotate\s+90(?:\s*deg(?:rees?)?)?|turn\s+right|旋转|旋转页面|旋转当前页|向右旋转|顺时针旋转|顺时针旋转页面|旋转\s*90\s*度?)$/iu.test(
        cleanedLower
      )
    ) {
      return { type: "rotate_pages", deltaDegrees: 90, rangeSpec: "" };
    }
    if (
      /^(?:rotate\s+left|rotate\s+page\s+left|rotate\s+counter[-\s]?clockwise|rotate\s+anticlockwise|rotate\s+ccw|rotate\s+-90(?:\s*deg(?:rees?)?)?|rotate\s+270(?:\s*deg(?:rees?)?)?|turn\s+left|向左旋转|逆时针旋转|逆时针旋转页面|旋转\s*270\s*度?)$/iu.test(
        cleanedLower
      )
    ) {
      return { type: "rotate_pages", deltaDegrees: -90, rangeSpec: "" };
    }
    if (
      /^(?:rotate\s+180(?:\s*deg(?:rees?)?)?|rotate\s+page\s+180|flip\s+page|upside\s+down|旋转\s*180\s*度?|翻转页面|倒转页面)$/iu.test(
        cleanedLower
      )
    ) {
      return { type: "rotate_pages", deltaDegrees: 180, rangeSpec: "" };
    }
    pm = cleaned.match(
      /^rotate\s+all\s+pages?(?:\s+(left|counter[-\s]?clockwise|ccw|right|clockwise|cw|180))?$/i
    );
    if (pm) {
      const dir = (pm[1] || "").toLowerCase();
      const deg = /left|counter|ccw/.test(dir) ? -90 : dir === "180" ? 180 : 90;
      return { type: "rotate_pages", deltaDegrees: deg, rangeSpec: "all" };
    }
    pm = cleaned.match(
      /^(?:(向左|逆时针|向右|顺时针))?\s*(?:旋转|翻转)(?:全部|所有|整篇)(?:页面|页)(?:\s*(180)\s*度?)?$/u
    );
    if (pm) {
      const deg = pm[2] === "180" ? 180 : /向左|逆时针/.test(pm[1] || "") ? -90 : 90;
      return { type: "rotate_pages", deltaDegrees: deg, rangeSpec: "all" };
    }
    pm = cleaned.match(
      /^rotate\s+pages?\s+([0-9,\s\-–—~toandthrough]+?)(?:\s+(left|counter[-\s]?clockwise|ccw|right|clockwise|cw|90|-90|180|270))?$/i
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[1]);
      if (/^\d/.test(spec)) {
        const dir = (pm[2] || "").toLowerCase();
        const deg =
          /left|counter|ccw|-90|270/.test(dir) ? -90 : dir === "180" ? 180 : 90;
        return { type: "rotate_pages", deltaDegrees: deg, rangeSpec: spec };
      }
    }
    pm = cleaned.match(
      /^(?:(向左|逆时针|向右|顺时针))?\s*旋转\s*第?\s*([0-9一二两三四五六七八九十,\s、，\-–—~至到和与]+?)\s*页(?:\s*(90|180|270)\s*度?)?$/u
    );
    if (pm) {
      const spec = normalizeRangeTokens(pm[2]);
      if (/^\d/.test(spec)) {
        const deg =
          pm[3] === "180"
            ? 180
            : pm[3] === "270" || /向左|逆时针/.test(pm[1] || "")
            ? -90
            : 90;
        return { type: "rotate_pages", deltaDegrees: deg, rangeSpec: spec };
      }
    }

    const { text, pageIndex } = extractPageModifier(cleaned);
    const lower = text.toLowerCase();

    // -------------------------------------------------------------------------
    // 1. Single-intent commands (English & Chinese)
    // -------------------------------------------------------------------------
    if (/^(undo|undo last|revert|撤销|撤回|回退|上一步)$/i.test(lower)) {
      return { type: "undo" };
    }
    if (/^(redo|redo last|重做|恢复|下一步)$/i.test(lower)) {
      return { type: "redo" };
    }
    if (/^(export|export pdf|download|download pdf|save|save pdf|导出|导出\s*pdf|保存|保存\s*pdf|下载|下载\s*pdf)$/i.test(lower)) {
      return { type: "export" };
    }
    if (
      /^(?:convert|export|save|turn)(?:\s+pdf|\s+document|\s+file)?\s+(?:to|as|into)\s+(?:word|docx|doc|\.docx)$/i.test(
        lower
      ) ||
      /^(?:转为|转成|转换为|转换成|导出|导出为|保存为)\s*(?:word|docx|word\s*文档)$/iu.test(lower)
    ) {
      return { type: "export_word" };
    }
    let imgMatch = lower.match(
      /^(?:convert|export|save|turn)(?:\s+pdf|\s+pages?)?\s+(?:to|as|into)\s+(png|jpg|jpeg|images?|pictures?)(?:\s+images?)?$/i
    );
    if (imgMatch) {
      const fmt = /jpg|jpeg/i.test(imgMatch[1]) ? "jpg" : "png";
      return { type: "export_images", format: fmt };
    }
    imgMatch = lower.match(
      /^(?:转为|转成|转换为|转换成|导出|导出为|保存为)\s*(png|jpg|jpeg)?\s*(?:图片|图像)?$/iu
    );
    if (imgMatch && (imgMatch[1] || /图片|图像/u.test(lower))) {
      const fmt = /jpg|jpeg/i.test(imgMatch[1] || "") ? "jpg" : "png";
      return { type: "export_images", format: fmt };
    }
    if (
      /^(?:open\s+converter|format\s+converter|convert\s+file|convert\s+format|converter|格式转换|打开转换器|文件转换)$/iu.test(
        lower
      )
    ) {
      return { type: "open_converter" };
    }
    if (/^(next page|page next|turn page|下一页|下页|往后翻)$/i.test(lower)) {
      return { type: "next_page" };
    }
    if (/^(prev|previous page|prev page|back page|上一页|上页|往前翻)$/i.test(lower)) {
      return { type: "prev_page" };
    }
    if (/^(zoom in|bigger|make bigger|放大|放大页面)$/i.test(lower)) {
      return { type: "zoom_in" };
    }
    if (/^(zoom out|smaller|make smaller|缩小|缩小页面)$/i.test(lower)) {
      return { type: "zoom_out" };
    }
    if (/^(add date|date|insert date|stamp date|today'?s date|put today'?s date|添加日期|插入日期|填上日期|盖日期|今天日期)$/i.test(lower)) {
      return { type: "add_date" };
    }
    if (/^(check format|audit format|vmock check|format check|check formatting|检查格式|格式检查|审核格式)$/i.test(lower)) {
      return { type: "check_format" };
    }
    if (/^(fix format|fix formatting|auto[- ]?fix format|normalize spacing|auto[- ]?fix|修复格式|自动修复格式|优化格式|统一格式)$/i.test(lower)) {
      return { type: "fix_format" };
    }
    if (/^(sign|add signature|open signature|create signature|签名|添加签名|手写签名|打开签名)$/i.test(lower)) {
      return { type: "sign", name: null };
    }

    // Go to page N (English & Chinese)
    let m = text.match(/^(?:go\s+to\s+|jump\s+to\s+|open\s+)?page\s+(\d+)$/i);
    if (m) {
      return { type: "goto_page", pageIndex: Math.max(0, parseInt(m[1], 10) - 1) };
    }
    m = text.match(/^(?:跳到|跳转到|转到|去|打开)?第\s*([0-9一二两三四五六七八九十]+)\s*页$/u);
    if (m) {
      const n = parseChinesePageNumber(m[1]);
      if (n && n > 0) return { type: "goto_page", pageIndex: n - 1 };
    }

    // Unify document font (English & Chinese)
    m = text.match(
      /^(?:unify|normalize|set\s+all|change\s+all)\s+(?:document\s+|the\s+)?fonts?(?:\s+to|\s+as|\s+into)?\s+(arial|helvetica|sans|times|times\s+new\s+roman|times\s+roman|serif|courier|mono|monospace)$/i
    );
    if (m) {
      return { type: "unify_font", font: resolveFontKeyword(m[1]) };
    }
    m = text.match(
      /^(?:统一|规范|设置)(?:全文|所有|文档)?字体(?:为|成|到)?\s*(arial|helvetica|sans|times|times\s*roman|serif|courier|mono|无衬线|衬线|新罗马|宋体|等宽)/iu
    );
    if (m) {
      return { type: "unify_font", font: resolveFontKeyword(m[1]) };
    }

    // Sign as "Name" (English & Chinese)
    m = text.match(/^(?:sign\s+(?:as|with|name)|signature\s+(?:as|for))\s+(.+)$/i);
    if (m) {
      return { type: "sign", name: cleanQuotes(m[1]) };
    }
    m = text.match(/^(?:签名为|署名|签署为|签名)\s+(.+)$/u);
    if (m && cleanQuotes(m[1])) {
      return { type: "sign", name: cleanQuotes(m[1]) };
    }

    // -------------------------------------------------------------------------
    // 2. Chinese Replace / Insert / Delete / Highlight / Form Commands
    // -------------------------------------------------------------------------
    // 把 "X" 改成/替换为/换成/改为 "Y"  OR  将 X 替换为 Y
    m = text.match(
      /^(?:把|将)\s*(.+?)\s*(?:改成|改为|替换为|替换成|换成|修改为|修改成|变成)\s*(.+)$/u
    );
    if (m) {
      return {
        type: "replace",
        find: cleanQuotes(m[1]),
        replace: cleanQuotes(m[2]),
        pageIndex,
      };
    }
    // 替换 X 为 Y
    m = text.match(/^(?:替换|修改)\s*(.+?)\s*(?:为|成)\s*(.+)$/u);
    if (m) {
      return {
        type: "replace",
        find: cleanQuotes(m[1]),
        replace: cleanQuotes(m[2]),
        pageIndex,
      };
    }

    // 在 Y 后面/前面 插入/添加 X
    m = text.match(/^在\s*(.+?)\s*(后面|之后|前面|之前)\s*(?:插入|添加|加上|写入)\s*(.+)$/u);
    if (m) {
      const pos = m[2].startsWith("前") || m[2].endsWith("前") ? "before" : "after";
      return {
        type: "insert_around",
        insertText: cleanQuotes(m[3]),
        position: pos,
        anchor: cleanQuotes(m[1]),
        pageIndex,
      };
    }

    // 删除 / 去掉 / 擦除 X
    m = text.match(/^(?:删除|删掉|去掉|移除|擦除|清除)\s*(.+)$/u);
    if (m) {
      return {
        type: "delete_text",
        find: cleanQuotes(m[1]),
        pageIndex,
      };
    }

    // 高亮 / 标黄 X
    m = text.match(/^(?:高亮|标黄|标记)\s*(.+)$/u);
    if (m) {
      return {
        type: "highlight",
        find: cleanQuotes(m[1]),
        pageIndex,
      };
    }

    // 填写 Field 为 Value / 在 Field 填入 Value
    m = text.match(/^(?:填写|设置|把表单|将字段)\s*(.+?)\s*(?:设为|为|填为|填写为)\s*(.+)$/u);
    if (m) {
      return {
        type: "fill_field",
        field: cleanQuotes(m[1]),
        value: cleanQuotes(m[2]),
      };
    }
    m = text.match(/^在\s*(.+?)\s*(?:里|中)?(?:填入|填写|输入|选择)\s*(.+)$/u);
    if (m) {
      return {
        type: "fill_field",
        field: cleanQuotes(m[1]),
        value: cleanQuotes(m[2]),
      };
    }

    // 勾选 / 取消勾选 Field
    m = text.match(/^(取消勾选|取消选择|不选|勾选|勾上|选中)\s*(.+)$/u);
    if (m) {
      const checked = !/^(取消|不)/.test(m[1]);
      return {
        type: "check_field",
        field: cleanQuotes(m[2]),
        checked,
      };
    }

    // -------------------------------------------------------------------------
    // 3. English Replace / Insert / Delete / Highlight / Form Commands
    // -------------------------------------------------------------------------
    // Quoted form: replace "old" with "new"
    m = text.match(
      /^(?:replace|change|substitute|swap|fix|update)\s+"([^"]+)"\s+(?:with|to|into|for|by)\s+"([^"]*)"$/i
    );
    if (m) {
      return {
        type: "replace",
        find: m[1],
        replace: m[2],
        pageIndex,
      };
    }

    // Unquoted spoken form: replace old phrase with new phrase / change X to Y
    m = text.match(
      /^(?:replace|change|substitute|swap|fix|update)\s+(.+?)\s+(?:with|to|into|by)\s+(.+)$/i
    );
    if (m) {
      return {
        type: "replace",
        find: cleanQuotes(m[1]),
        replace: cleanQuotes(m[2]),
        pageIndex,
      };
    }

    // Insert text before/after anchor
    m = text.match(/^(?:insert|add)\s+"([^"]+)"\s+(before|after)\s+"([^"]+)"$/i);
    if (m) {
      return {
        type: "insert_around",
        insertText: m[1],
        position: m[2].toLowerCase(),
        anchor: m[3],
        pageIndex,
      };
    }
    m = text.match(/^(?:insert|add)\s+(.+?)\s+(before|after)\s+(.+)$/i);
    if (m) {
      return {
        type: "insert_around",
        insertText: cleanQuotes(m[1]),
        position: m[2].toLowerCase(),
        anchor: cleanQuotes(m[3]),
        pageIndex,
      };
    }

    // Delete / Remove / Erase words or sentences
    m = text.match(/^(?:delete|remove|erase|clear\s+text|get\s+rid\s+of)\s+(.+)$/i);
    if (m) {
      return {
        type: "delete_text",
        find: cleanQuotes(m[1]),
        pageIndex,
      };
    }

    // Highlight phrase
    m = text.match(/^(?:highlight|mark)\s+(.+)$/i);
    if (m) {
      return {
        type: "highlight",
        find: cleanQuotes(m[1]),
        pageIndex,
      };
    }

    // Form Filling: fill "Field" with "Value" / set "Field" to "Value"
    m = text.match(
      /^(?:fill(?:\s+in|\s+out)?|set|enter|write)\s+(?:the\s+)?(?:field\s+)?"([^"]+)"\s+(?:with|to|as|=)\s+"([^"]*)"$/i
    );
    if (m) {
      return { type: "fill_field", field: m[1], value: m[2] };
    }
    m = text.match(
      /^(?:fill(?:\s+in|\s+out)?|set|enter|write)\s+(?:the\s+)?(?:field\s+)?(.+?)\s+(?:with|to|as|=)\s+(.+)$/i
    );
    if (m) {
      return {
        type: "fill_field",
        field: cleanQuotes(m[1]),
        value: cleanQuotes(m[2]),
      };
    }

    // Alternate: type "Value" in/into "Field"
    m = text.match(
      /^(?:type|put)\s+"([^"]*)"\s+(?:in|into|for)\s+(?:the\s+)?(?:field\s+)?"([^"]+)"$/i
    );
    if (m) {
      return { type: "fill_field", field: m[2], value: m[1] };
    }
    m = text.match(
      /^(?:type|put)\s+(.+?)\s+(?:in|into|for)\s+(?:the\s+)?(?:field\s+)?(.+)$/i
    );
    if (m) {
      return { type: "fill_field", field: cleanQuotes(m[2]), value: cleanQuotes(m[1]) };
    }

    // Dropdown: select "Option" in "Field"
    m = text.match(/^(?:select|choose|pick)\s+"([^"]+)"\s+(?:in|from|for)\s+"([^"]+)"$/i);
    if (m) {
      return { type: "fill_field", field: m[2], value: m[1] };
    }
    m = text.match(/^(?:select|choose|pick)\s+(.+?)\s+(?:in|from|for)\s+(.+)$/i);
    if (m) {
      return {
        type: "fill_field",
        field: cleanQuotes(m[2]),
        value: cleanQuotes(m[1]),
      };
    }

    // Checkboxes: check "Field" / uncheck "Field"
    m = text.match(
      /^(check|tick|select\s+checkbox|check\s+box|uncheck|untick|deselect)\s+(?:the\s+)?(?:box\s+)?(.+)$/i
    );
    if (m) {
      const verb = m[1].toLowerCase();
      const checked = !(verb.startsWith("un") || verb.startsWith("de"));
      return {
        type: "check_field",
        field: cleanQuotes(m[2]),
        checked,
      };
    }

    return { type: "unknown", raw: rawInput };
  }

  return { parse, formatCommand };
})();
