// Small DOM helpers shared by the app shell: query, escape, time format, toast, copy, a bottom-sheet dialog.
export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const mmss = (s) => (s == null || !isFinite(s) ? "–:––" : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`);
export function toast(msg, ms = 2400) { const t = $("#toast"); if (!t) return; t.textContent = msg; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("on"), ms); }
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { const t = Object.assign(document.createElement("textarea"), { value: text }); document.body.appendChild(t); t.select(); const ok = document.execCommand("copy"); t.remove(); return ok; }
}
// A modal card rising from the bottom (share, QR, import). Tap outside to close.
export function sheetUI(cls, html) {
  document.querySelector(".shm")?.close();
  const m = document.createElement("div"); m.className = `shm ${cls}`; m.innerHTML = `<div class="shc" role="dialog" aria-modal="true">${html}</div>`;
  document.body.append(m); requestAnimationFrame(() => m.classList.add("on"));
  m.close = () => { m.classList.remove("on"); setTimeout(() => m.remove(), 260); };
  m.addEventListener("click", (e) => { if (e.target === m) m.close(); });
  return m;
}
export async function sendLink(url, title, what) {
  if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  await copy(url); toast(`${what} copied`);
}
