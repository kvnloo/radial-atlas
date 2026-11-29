// Ask panel helpers: an incremental Server-Sent-Events reader and a small, safe text formatter for answers.
// Pure functions (no DOM), so node tests cover them. The panel itself lives in app.js (askHTML / askSend).
import { esc } from "./dom.js";

// sseReader() -> push(chunk) returns the complete events in that chunk as [{ event, data }] (data JSON-parsed when
// it parses). Partial events wait for the next chunk. Comments (":" lines) and ids are ignored.
export function sseReader() {
  let buf = "";
  return (chunk) => {
    buf += chunk.replace(/\r\n?/g, "\n");
    const out = []; let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      let event = "message"; const data = [];
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const c = line.indexOf(":"), k = c < 0 ? line : line.slice(0, c), v = c < 0 ? "" : line.slice(c + 1).replace(/^ /, "");
        if (k === "event") event = v; else if (k === "data") data.push(v);
      }
      if (!data.length) continue;
      const raw = data.join("\n"); let d = raw; try { d = JSON.parse(raw); } catch { /* plain text */ }
      out.push({ event, data: d });
    }
    return out;
  };
}

// Escape first, then a few marks: **bold**, `code`, [label](https://...), "- " / "* " / "1. " lists, blank-line
// paragraphs. Nothing else becomes markup, so an answer can never inject HTML.
export function formatAnswer(text) {
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, l, u) => `<a href="${u}" target="_blank" rel="noopener">${l}</a>`);
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const para of String(text ?? "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = para.split("\n").filter((l) => l.trim());
    if (!lines.length) continue;
    for (const l of lines) {
      const ul = l.match(/^\s*[-*•]\s+(.*)$/), ol = l.match(/^\s*\d+[.)]\s+(.*)$/), h = l.match(/^\s*#{1,4}\s+(.*)$/);
      if (ul || ol) { const kind = ul ? "ul" : "ol"; if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; } out.push(`<li>${inline((ul ?? ol)[1])}</li>`); continue; }
      close();
      out.push(h ? `<p><b>${inline(h[1])}</b></p>` : `<p>${inline(l)}</p>`);
    }
    close();
  }
  return out.join("");
}
