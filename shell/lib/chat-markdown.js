import { LONG_CODE_LINES } from "./chat-ui.js";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderInline(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
  return out;
}

function renderDiffBlock(code) {
  const lines = String(code).split("\n");
  return wrapCodeBlock(
    `<pre class="md-diff"><code>${lines
      .map((line) => {
        const cls = line.startsWith("+")
          ? "diff-add"
          : line.startsWith("-")
            ? "diff-del"
            : line.startsWith("@@")
              ? "diff-hunk"
              : "diff-ctx";
        return `<span class="${cls}">${escapeHtml(line)}</span>`;
      })
      .join("\n")}</code></pre>`,
    lines.length,
    "diff",
  );
}

function wrapCodeBlock(inner, lineCount, lang = "") {
  const copy = `<button type="button" class="md-copy" data-md-copy>Copy</button>`;
  const labeled = lang ? `<span class="md-code-lang">${escapeHtml(lang)}</span>` : "";
  if (lineCount >= LONG_CODE_LINES) {
    return `<details class="md-code-fold">
      <summary>Code · ${lineCount} lines ${labeled}</summary>
      <div class="md-code-wrap">${copy}${inner}</div>
    </details>`;
  }
  return `<div class="md-code-wrap">${labeled}${copy}${inner}</div>`;
}

function renderTextBlock(value) {
  const lines = String(value).replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let list = null;
  const flushList = () => {
    if (!list) return;
    out.push(`<ul>${list.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
    list = null;
  };
  for (const line of lines) {
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushList();
      const level = heading[1].length;
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (bullet) {
      list = list || [];
      list.push(bullet[1]);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    out.push(`<p>${renderInline(line)}</p>`);
  }
  flushList();
  return out.join("");
}

/** Fallback Markdown when marked/DOMPurify globals are absent (Node tests). */
function renderMarkdownFallback(source) {
  const text = String(source ?? "");
  if (!text.trim()) return "";
  const blocks = [];
  const fence = /```([^\n`]*)\n([\s\S]*?)```/g;
  let last = 0;
  let match;
  while ((match = fence.exec(text))) {
    if (match.index > last) {
      blocks.push({ type: "text", value: text.slice(last, match.index) });
    }
    const lang = String(match[1] || "").trim().toLowerCase();
    const code = match[2].replace(/\n$/, "");
    blocks.push({
      type: lang === "diff" ? "diff" : "code",
      lang,
      value: code,
    });
    last = match.index + match[0].length;
  }
  if (last < text.length) blocks.push({ type: "text", value: text.slice(last) });

  return blocks
    .map((block) => {
      if (block.type === "diff") return renderDiffBlock(block.value);
      if (block.type === "code") {
        const lines = block.value.split("\n");
        return wrapCodeBlock(
          `<pre class="md-code"><code>${escapeHtml(block.value)}</code></pre>`,
          lines.length,
          block.lang,
        );
      }
      return renderTextBlock(block.value);
    })
    .join("");
}

function enhanceSanitizedHtml(html) {
  // marked emits <pre><code class="language-x">; wrap with copy + optional fold.
  return String(html).replace(
    /<pre([^>]*)><code([^>]*)>([\s\S]*?)<\/code><\/pre>/gi,
    (_all, preAttrs, codeAttrs, body) => {
      const langMatch = String(codeAttrs).match(/language-([a-z0-9_+-]+)/i);
      const lang = langMatch?.[1]?.toLowerCase() ?? "";
      const plain = body
        .replace(/<[^>]+>/g, "")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"');
      const lines = plain.replace(/\n$/, "").split("\n");
      if (lang === "diff") {
        return renderDiffBlock(plain.replace(/\n$/, ""));
      }
      const inner = `<pre class="md-code"${preAttrs}><code${codeAttrs}>${body}</code></pre>`;
      return wrapCodeBlock(inner, lines.length, lang);
    },
  );
}

/**
 * Safe Markdown: prefers marked + DOMPurify when present in the page;
 * otherwise uses the local subset. Never keeps raw HTML from the source.
 */
export function renderMarkdown(source) {
  const text = String(source ?? "");
  if (!text.trim()) return "";
  const markedApi = globalThis.marked;
  const purify = globalThis.DOMPurify;
  if (markedApi?.parse && purify?.sanitize) {
    const raw = markedApi.parse(text, { async: false, gfm: true, breaks: false });
    const clean = purify.sanitize(raw, {
      FORBID_TAGS: ["style", "form", "input", "button", "img", "svg", "iframe", "script"],
      FORBID_ATTR: ["style"],
    });
    // Re-add our controlled Copy buttons after sanitize stripped them.
    return enhanceSanitizedHtml(clean);
  }
  return renderMarkdownFallback(text);
}

export { escapeHtml };
