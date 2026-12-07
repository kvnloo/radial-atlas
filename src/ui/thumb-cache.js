// Generic bounded async thumbnail & procedural SVG image cache for radial-atlas visual leaf cards.
// Any adapter (Taste specimens, Film posters, Cookbook covers, Memory previews) plugs in a resolver
// returning either `{ url, fallbackUrl? }` or `{ svg, width?, height? }` and receives ready
// CanvasImageSource objects without GC churn or pop-in.

let uidSeq = 0;

// Namespace internal SVG id="..." and url(#...) references so multiple inline/cached SVGs never collide.
export function namespaceSVG(rawInner, { width = 160, height = 200, prefix = `ra${++uidSeq}_`, fit = "meet" } = {}) {
  const scoped = String(rawInner ?? "")
    .replace(/\bid="([^"]+)"/g, (_, id) => `id="${prefix}${id}"`)
    .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${prefix}${id})`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid ${fit}">${scoped}</svg>`;
}

export function createThumbCache({
  resolve,
  onReady = null,
  maxEntries = 420,
  ImageCtor = typeof Image !== "undefined" ? Image : null,
  schedule = typeof requestAnimationFrame !== "undefined" ? requestAnimationFrame : (fn) => setTimeout(fn, 16),
} = {}) {
  if (typeof resolve !== "function") throw new Error("createThumbCache requires a resolve(item, pxSize, nowMs) function");
  const cache = new Map();
  let notified = false;

  const ping = () => {
    if (!onReady || notified) return;
    notified = true;
    schedule(() => { notified = false; onReady(); });
  };

  function remember(key, entry) {
    if (cache.has(key)) cache.delete(key);
    else if (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, entry);
  }

  function loadUrl(url) {
    if (!url || !ImageCtor) return null;
    const key = "u:" + url;
    const hit = cache.get(key);
    if (hit) {
      if (hit === "err") return null;
      remember(key, hit);
      return hit.complete && hit.naturalWidth > 0 ? hit : null;
    }
    const img = new ImageCtor();
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.onload = ping;
    img.onerror = () => cache.set(key, "err");
    img.src = url;
    remember(key, img);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  function loadSvg(key, svg, width, height) {
    if (!svg || !ImageCtor) return null;
    const fullKey = "s:" + key;
    const hit = cache.get(fullKey);
    if (hit) {
      remember(fullKey, hit);
      return hit.complete && hit.naturalWidth > 0 ? hit : null;
    }
    const img = width && height ? new ImageCtor(width, height) : new ImageCtor();
    img.decoding = "async";
    img.onload = ping;
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    remember(fullKey, img);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  function leafImage(item, pxSize = 60, nowMs = 0) {
    if (!item) return null;
    const spec = resolve(item, pxSize, nowMs);
    if (!spec) return null;
    if (spec.url) {
      const ready = loadUrl(spec.url);
      if (ready) return ready;
      if (spec.fallbackUrl && spec.fallbackUrl !== spec.url) {
        const fb = loadUrl(spec.fallbackUrl);
        if (fb) return fb;
      }
    }
    if (spec.svg) {
      return loadSvg(spec.key ?? `${item.id}:${pxSize}`, spec.svg, spec.width, spec.height);
    }
    return null;
  }

  function prewarm(items, { batch = 12, delayMs = 40, stepMs = 16, pxSize = 64, filter = () => true } = {}) {
    if (!ImageCtor || !Array.isArray(items) || !items.length) return () => {};
    let i = 0, alive = true, t = 0;
    const step = () => {
      if (!alive) return;
      const end = Math.min(items.length, i + batch);
      for (; i < end; i++) {
        const it = items[i];
        if (filter(it)) leafImage(it, pxSize, 0);
      }
      if (i < items.length) t = setTimeout(step, stepMs);
    };
    t = setTimeout(step, delayMs);
    return () => { alive = false; clearTimeout(t); };
  }

  return {
    leafImage,
    prewarm,
    clear() { cache.clear(); },
    get size() { return cache.size; },
  };
}
