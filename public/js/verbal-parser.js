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
