import { escapeHtml } from "./utils.js";

function safeUrl(url, { image = false } = {}) {
  const value = String(url || "").trim();
  if (!value) return "";
  if (/^(https?:|mailto:)/i.test(value)) return value;
  if (image && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(value)) return value;
  if (/^[./#]/.test(value)) return value;
  return "";
}

function inline(source) {
  const codeSpans = [];
  let text = escapeHtml(source).replace(/`([^`]+)`/g, (_, code) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<code>${code}</code>`);
    return token;
  });

  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, alt, src, title) => {
    const url = safeUrl(src, { image: true });
    if (!url) return escapeHtml(alt);
    return `<img src="${url}" alt="${alt}"${title ? ` title="${title}"` : ""} />`;
  });

  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, href, title) => {
    const url = safeUrl(href);
    if (!url) return label;
    return `<a href="${url}"${title ? ` title="${title}"` : ""} target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  text = text.replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");
  text = text.replace(/~~([^~]+)~~/g, "<s>$1</s>");
  text = text.replace(/==([^=]+)==/g, "<mark>$1</mark>");

  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, index) => codeSpans[Number(index)] || "");
  return text;
}

function isBlockStart(line) {
  return (
    /^\s*(```|~~~)/.test(line) ||
    /^\s{0,3}#{1,6}\s+/.test(line) ||
    /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line) ||
    /^\s{0,3}>\s?/.test(line) ||
    /^\s{0,3}([-*+]|\d+\.)\s+/.test(line) ||
    /^\s*\|.*\|\s*$/.test(line)
  );
}

function parseTable(lines, start) {
  const header = lines[start].trim();
  const separator = lines[start + 1]?.trim() || "";
  if (!/^\|?[\s:|-]+\|?$/.test(separator) || !separator.includes("-")) return null;
  const split = (row) =>
    row
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  const heads = split(header);
  const aligns = split(separator).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    return right && left ? "center" : right ? "right" : left ? "left" : "";
  });
  let i = start + 2;
  const rows = [];
  while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
    rows.push(split(lines[i]));
    i += 1;
  }
  const cell = (tag, content, index) =>
    `<${tag}${aligns[index] ? ` style="text-align:${aligns[index]}"` : ""}>${inline(content)}</${tag}>`;
  const head = `<thead><tr>${heads.map((c, idx) => cell("th", c, idx)).join("")}</tr></thead>`;
  const body = rows.length
    ? `<tbody>${rows
        .map((row) => `<tr>${heads.map((_, idx) => cell("td", row[idx] || "", idx)).join("")}</tr>`)
        .join("")}</tbody>`
    : "";
  return { html: `<table>${head}${body}</table>`, next: i };
}

function parseList(lines, start, ctx = { task: 0 }) {
  const first = lines[start].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  if (!first) return null;
  const baseIndent = first[1].length;
  const ordered = /^\d+\.$/.test(first[2]);
  const items = [];
  let i = start;
  let hasTask = false;

  while (i < lines.length) {
    const match = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (!match) break;
    const indent = match[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) break;
    if (/^\d+\.$/.test(match[2]) !== ordered) break;

    let content = match[3];
    let task = null;
    const taskMatch = content.match(/^\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      task = taskMatch[1].toLowerCase() === "x";
      hasTask = true;
      content = taskMatch[2];
    }

    const bodyLines = [content];
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        const next = lines[i + 1];
        if (next && /^\s{2,}/.test(next)) {
          bodyLines.push("");
          i += 1;
          continue;
        }
        break;
      }
      const nested = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
      if (nested && nested[1].length > baseIndent) {
        bodyLines.push(line.replace(new RegExp(`^\\s{${baseIndent + 2}}`), ""));
        i += 1;
        continue;
      }
      if (nested) break;
      if (/^\s{2,}/.test(line)) {
        bodyLines.push(line.replace(new RegExp(`^\\s{${baseIndent + 2}}`), ""));
        i += 1;
        continue;
      }
      break;
    }

    const bodyHtml = bodyLines.length > 1 ? parseBlocks(bodyLines, ctx) : inline(bodyLines[0]);
    items.push({
      task,
      html:
        task === null
          ? bodyHtml
          : `<input type="checkbox" disabled data-task-index="${ctx.task++}"${task ? " checked" : ""} /> ${bodyHtml}`,
      cls: task !== null ? (task ? "done" : "") : "",
    });
  }

  const tag = ordered ? "ol" : "ul";
  const startNumber = ordered ? parseInt(first[2], 10) : 1;
  const cls = hasTask ? ' class="task-list"' : "";
  const startAttr = ordered && startNumber !== 1 ? ` start="${startNumber}"` : "";
  const html = `<${tag}${cls}${startAttr}>${items
    .map((item) => `<li${item.cls ? ` class="${item.cls}"` : ""}>${item.html}</li>`)
    .join("")}</${tag}>`;
  return { html, next: i };
}

function parseBlocks(lines, ctx = { task: 0 }) {
  let html = "";
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)\s*$/);
    if (fence) {
      const marker = fence[1];
      const lang = fence[2];
      const body = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^\\s*${marker}\\s*$`).test(lines[i])) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      html += `<pre><code${lang ? ` class="language-${escapeHtml(lang)}"` : ""}>${escapeHtml(
        body.join("\n")
      )}</code></pre>`;
      continue;
    }

    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      html += `<h${level}>${inline(heading[2])}</h${level}>`;
      i += 1;
      continue;
    }

    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      html += "<hr />";
      i += 1;
      continue;
    }

    if (/^\s{0,3}>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s{0,3}>\s?/, ""));
        i += 1;
      }
      html += `<blockquote>${parseBlocks(quote, ctx)}</blockquote>`;
      continue;
    }

    if (/^\s{0,3}([-*+]|\d+\.)\s+/.test(line)) {
      const list = parseList(lines, i, ctx);
      if (list) {
        html += list.html;
        i = list.next;
        continue;
      }
    }

    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length) {
      const table = parseTable(lines, i);
      if (table) {
        html += table.html;
        i = table.next;
        continue;
      }
    }

    const paragraph = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    html += `<p>${paragraph.map((row) => inline(row)).join("<br />")}</p>`;
  }

  return html;
}

export function markdownToHtml(markdown = "") {
  const source = String(markdown).replace(/\r\n?/g, "\n");
  if (!source.trim()) return "";
  return parseBlocks(source.split("\n"), { task: 0 });
}

/* ------------------------------ HTML -> Markdown ------------------------------ */

function escapeMd(text = "") {
  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/([`*_[\]])/g, "\\$1")
    .replace(/^(\s*)(#{1,6}|>|[-+]\s|\d+\.\s)/gm, "$1\\$2");
}

function inlineMd(node) {
  let out = "";
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      out += escapeMd(child.nodeValue || "");
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const tag = child.tagName;
    if (tag === "BR") {
      out += "\n";
    } else if (tag === "STRONG" || tag === "B") {
      out += `**${inlineMd(child)}**`;
    } else if (tag === "EM" || tag === "I") {
      out += `*${inlineMd(child)}*`;
    } else if (tag === "U") {
      out += `<u>${inlineMd(child)}</u>`;
    } else if (tag === "S" || tag === "DEL" || tag === "STRIKE") {
      out += `~~${inlineMd(child)}~~`;
    } else if (tag === "CODE") {
      out += `\`${child.textContent || ""}\``;
    } else if (tag === "MARK") {
      out += `==${inlineMd(child)}==`;
    } else if (tag === "A") {
      const href = child.getAttribute("href") || "";
      const label = inlineMd(child);
      out += label === href ? `<${href}>` : `[${label}](${href})`;
    } else if (tag === "IMG") {
      out += `![${child.getAttribute("alt") || ""}](${child.getAttribute("src") || ""})`;
    } else if (tag === "INPUT") {
      if (child.getAttribute("type") === "checkbox") {
        out += child.hasAttribute("checked") ? "[x] " : "[ ] ";
      }
    } else {
      out += inlineMd(child);
    }
  });
  return out;
}

function blockMd(node, depth = 0) {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.nodeValue || "").trim();
    return text ? `${escapeMd(text)}\n\n` : "";
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const tag = node.tagName;

  if (tag === "H1" || tag === "H2" || tag === "H3" || tag === "H4" || tag === "H5" || tag === "H6") {
    return `${"#".repeat(Number(tag[1]))} ${inlineMd(node)}\n\n`;
  }
  if (tag === "P") return `${inlineMd(node)}\n\n`;
  if (tag === "BR") return "\n";
  if (tag === "HR") return "---\n\n";
  if (tag === "BLOCKQUOTE") {
    const inner = Array.from(node.childNodes)
      .map((child) => blockMd(child, depth))
      .join("")
      .trim();
    return `${inner
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n")}\n\n`;
  }
  if (tag === "PRE") {
    const code = node.querySelector("code");
    const className = code?.className || "";
    const lang = (className.match(/language-([\w+-]+)/) || [])[1] || "";
    return `\`\`\`${lang}\n${(code ? code.textContent : node.textContent) || ""}\n\`\`\`\n\n`;
  }
  if (tag === "UL" || tag === "OL") {
    const ordered = tag === "OL";
    const lines = Array.from(node.children)
      .filter((child) => child.tagName === "LI")
      .map((li, index) => {
        const checkbox = li.querySelector('input[type="checkbox"]');
        const nested = Array.from(li.children).filter((child) =>
          ["UL", "OL"].includes(child.tagName)
        );
        nested.forEach((child) => child.remove());
        let content = inlineMd(li).trim();
        if (checkbox) {
          content = content.replace(/^\[[ xX]\]\s*/, "");
          content = `${checkbox.hasAttribute("checked") ? "[x]" : "[ ]"} ${content}`;
        }
        const prefix = ordered ? `${index + 1}. ` : "- ";
        const indent = "  ".repeat(depth);
        const nestedText = nested
          .map((child) => blockMd(child, depth + 1).trimEnd())
          .filter(Boolean)
          .join("\n");
        return `${indent}${prefix}${content}${nestedText ? `\n${nestedText}` : ""}`;
      });
    return `${lines.join("\n")}\n\n`;
  }
  if (tag === "TABLE") {
    const rows = Array.from(node.querySelectorAll("tr"));
    if (!rows.length) return "";
    const cells = rows.map((row) =>
      Array.from(row.children).map((cell) => inlineMd(cell).trim().replace(/\|/g, "\\|"))
    );
    const width = Math.max(...cells.map((row) => row.length));
    const normalized = cells.map((row) => [...row, ...Array(width - row.length).fill("")]);
    const header = normalized[0];
    const separator = header.map(() => "---");
    const body = normalized.slice(1);
    const table = [header, separator, ...body].map((row) => `| ${row.join(" | ")} |`).join("\n");
    return `${table}\n\n`;
  }
  if (tag === "DIV" || tag === "SECTION" || tag === "ARTICLE" || tag === "FIGURE" || tag === "FIGCAPTION") {
    const blockChildren = Array.from(node.children).filter((child) =>
      /^(P|H[1-6]|UL|OL|BLOCKQUOTE|PRE|TABLE|HR|DIV)$/.test(child.tagName)
    );
    if (blockChildren.length) {
      return Array.from(node.childNodes)
        .map((child) => blockMd(child, depth))
        .join("");
    }
    return `${inlineMd(node)}\n\n`;
  }
  return `${inlineMd(node)}\n\n`;
}

export function htmlToMarkdown(html = "") {
  const template = document.createElement("template");
  template.innerHTML = String(html);
  const markdown = Array.from(template.content.childNodes)
    .map((node) => blockMd(node))
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return markdown;
}

export function markdownToPlain(markdown = "") {
  return String(markdown)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~|-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}