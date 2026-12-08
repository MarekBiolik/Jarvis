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
  return `<pre class="md-diff"><code>${lines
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
    .join("\n")}</code></pre>`;
}

/**
 * Safe Markdown subset: paragraphs, lists, fenced code, fenced diffs.
 * Never injects raw HTML from the source.
 */
export function renderMarkdown(source) {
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
        return `<pre class="md-code"><code>${escapeHtml(block.value)}</code></pre>`;
      }
      return renderTextBlock(block.value);
    })
    .join("");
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

export { escapeHtml };
