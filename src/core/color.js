// Colour channels. One meaning per channel:
//   hue  = ring 1 group          tint (hue deg + lightness % shift) = ring 2 sub-group, same shift everywhere
//   ramp = a measurement lens (low -> high), quantised so the canvas batches dots into few paths.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

const parse = (c) => {
  let m = /^#([0-9a-f]{6})$/i.exec(c); if (m) { const v = parseInt(m[1], 16); return [v >> 16, (v >> 8) & 255, v & 255]; }
  m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(c); if (m) return m.slice(1).map(Number);
  m = /^hsl\(([\d.]+),\s*([\d.]+)%,\s*([\d.]+)%\)$/.exec(c); if (m) return { h: +m[1], s: +m[2], l: +m[3] };
  return null;
};

// Shift a colour (hex, rgb() or hsl()) by [hue deg, lightness %]; returns hsl(). Lightness stays in
// 18..88 so tints read on both the night and day themes. Unparseable input comes back unchanged.
export function shade(c, [dh, dl] = [0, 0]) {
  let v = parse(c); if (!v) return c;
  if (Array.isArray(v)) {
    const [r, g, b] = v.map((x) => x / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0, h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    v = { h: h * 60, s: s * 100, l: l * 100 };
  }
  return `hsl(${Math.round((v.h + dh + 360) % 360)},${Math.round(v.s)}%,${Math.round(clamp(v.l + dl, 18, 88))}%)`;
}

// Default lens ramps (rgb stops, low -> high).
export const RAMPS = Object.freeze({
  coolWarm: [[64, 120, 220], [95, 211, 220], [236, 232, 223], [244, 178, 90], [234, 92, 84]],
  darkLight: [[110, 70, 40], [196, 132, 60], [240, 214, 150], [220, 246, 255]],
  quietLoud: [[70, 92, 110], [95, 211, 220], [255, 214, 102], [255, 110, 150]],
});

export const ramp = (stops, x) => {
  x = clamp(x, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x)), k = x - i, a = stops[i], b = stops[i + 1];
  return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(",")})`;
};
// Tenths: keeps the number of distinct colour strings (canvas batches) small.
export const quant = (x) => Math.round(clamp(x, 0, 1) * 10) / 10;
export const gradient = (stops, dir = "90deg") => `linear-gradient(${dir},${stops.map((s) => `rgb(${s})`).join(",")})`;
