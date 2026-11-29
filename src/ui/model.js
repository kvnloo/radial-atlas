// Semantic search in the browser: the query is embedded with all-MiniLM-L6-v2 (q8), the model the data build
// embedded the items with, so "vet clinic that needs follow-up" lands near items described that way. The model
// (~23 MB, cached by the browser after the first load) runs in embed-worker.js, falling back to the page.
import { DIM, quantise } from "../core/search.js";

export const TF = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
export const MODEL = "Xenova/all-MiniLM-L6-v2";
let embedder = null, loading = null;
function inWorker() {
  const w = new Worker(new URL("./embed-worker.js", import.meta.url), { type: "module" }), wait = new Map();
  let n = 0;
  const call = (msg, tr) => new Promise((res, rej) => { const id = ++n; wait.set(id, { res, rej }); w.postMessage({ id, ...msg }, tr || []); });
  w.onmessage = ({ data }) => { const p = wait.get(data.id); wait.delete(data.id); data.err ? p?.rej(new Error(data.err)) : p?.res(data.data); };
  w.onerror = (e) => { for (const p of wait.values()) p.rej(new Error(e.message || "embed worker failed")); wait.clear(); };
  return call({ op: "load", tf: TF, model: MODEL }).then(() => (texts) => call({ op: "embed", texts }));
}
async function onPage() {
  const { pipeline, env } = await import(/* @vite-ignore */ TF);
  env.allowLocalModels = false;
  const p = await pipeline("feature-extraction", MODEL, { dtype: "q8" });
  return async (texts) => (await p(texts, { pooling: "mean", normalize: true })).data;
}
export function loadModel(onState) {
  if (embedder) return Promise.resolve(embedder);
  loading ??= (async () => {
    onState?.("loading");
    embedder = await (typeof Worker === "function" ? inWorker().catch((e) => (console.warn("embed worker unusable, using the page", e), onPage())) : onPage());
    onState?.("ready");
    return embedder;
  })().catch((e) => { loading = null; onState?.("off", e); throw e; });
  return loading;
}
export const modelReady = () => !!embedder;
const qcache = new Map(); // a query typed, then backspaced to, is embedded once
export async function embed(texts) {
  if (!embedder) return null;
  const one = texts.length === 1 ? texts[0] : null;
  if (one != null && qcache.has(one)) return [qcache.get(one)];
  const data = await embedder(texts).catch((e) => (console.warn("embed failed; lexical ranking only", e), null)); // a crashed worker must not break search
  if (!data) return null;
  const vs = texts.map((_, k) => quantise(data, DIM, k));
  if (one != null) { if (qcache.size > 200) qcache.delete(qcache.keys().next().value); qcache.set(one, vs[0]); }
  return vs;
}
