import type { CurvePoint, CurveSet } from "./params";

/**
 * Monotone cubic (Fritsch–Carlson) spline through the control points.
 * Monotonicity guarantees the curve never overshoots and inverts tones,
 * which a naive natural cubic spline does with steep 5-point curves.
 */
export function buildSpline(points: CurvePoint[]): (x: number) => number {
  const pts = [...points].sort((a, b) => a.x - b.x);
  const n = pts.length;
  if (n < 2) return (x) => x;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const d: number[] = [];
  const m: number[] = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) {
    const dx = xs[i + 1] - xs[i] || 1e-6;
    d.push((ys[i + 1] - ys[i]) / dx);
  }
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i] || 1e-6;
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1];
  };
}

export const CURVE_RES = 256;

/** Pack the four curves into one RGBA float row: r, g, b channel + a = luma. */
export function bakeCurveTexture(curves: CurveSet): Float32Array {
  const out = new Float32Array(CURVE_RES * 4);
  const fr = buildSpline(curves.r);
  const fg = buildSpline(curves.g);
  const fb = buildSpline(curves.b);
  const fl = buildSpline(curves.luma);
  for (let i = 0; i < CURVE_RES; i++) {
    const x = i / (CURVE_RES - 1);
    out[i * 4] = clamp(fr(x));
    out[i * 4 + 1] = clamp(fg(x));
    out[i * 4 + 2] = clamp(fb(x));
    out[i * 4 + 3] = clamp(fl(x));
  }
  return out;
}

const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function splinePath(points: CurvePoint[], w: number, h: number, samples = 96): string {
  const f = buildSpline(points);
  let d = "";
  for (let i = 0; i <= samples; i++) {
    const x = i / samples;
    const y = clamp(f(x));
    d += `${i === 0 ? "M" : "L"}${(x * w).toFixed(2)},${((1 - y) * h).toFixed(2)}`;
  }
  return d;
}
