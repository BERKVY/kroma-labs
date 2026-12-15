/**
 * KROMA // LABS — automatic horizon / verticals detection.
 *
 * Gradient-orientation histogram on a ≤512 px grey proxy: every strong,
 * coherent edge (smoothed structure tensor) votes, weighted by magnitude, for its deviation from the nearest
 * axis, near-horizontal lines fully, near-verticals at reduced weight
 * (perspective makes them less trustworthy). The smoothed histogram peak in a
 * ±20° window is the tilt; the returned angle is the *correction* to put into
 * `GradeParams.straighten` (positive = rotate the picture clockwise).
 */

export interface HorizonEstimate {
  /** Degrees, the value for `straighten` (−20..20). */
  angle: number;
  /** 0..1 — how dominant one straight orientation is among all edges. */
  confidence: number;
}

const WINDOW = 20; // degrees either side of each axis
const BIN = 0.1; // degrees per histogram bin
const PROXY = 512;
const VERTICAL_WEIGHT = 0.6;

type Pixels = Pick<ImageData, "data" | "width" | "height">;

export function detectHorizon(img: Pixels): HorizonEstimate {
  const { width: W, height: H, data } = img;
  if (W < 8 || H < 8) return { angle: 0, confidence: 0 };

  // 1. Grey proxy — true area average, so downscaled edges stay anti-aliased
  //    (point sampling turns gentle slopes into 0° stair-steps).
  const s = Math.min(1, PROXY / Math.max(W, H));
  const w = Math.max(8, Math.round(W * s));
  const h = Math.max(8, Math.round(H * s));
  const grey = new Float32Array(w * h);
  const cnt = new Float32Array(w * h);
  const xmap = new Int32Array(W);
  for (let x = 0; x < W; x++) xmap[x] = Math.min(w - 1, Math.floor((x * w) / W));
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor((y * h) / H)) * w;
    let i = y * W * 4;
    for (let x = 0; x < W; x++, i += 4) {
      const o = row + xmap[x];
      grey[o] += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      cnt[o]++;
    }
  }
  for (let i = 0; i < grey.length; i++) grey[i] = cnt[i] > 0 ? grey[i] / (cnt[i] * 255) : 0;

  // 2. Scharr gradients → structure tensor (gx², gx·gy, gy²).
  const jxx = new Float32Array(w * h);
  const jxy = new Float32Array(w * h);
  const jyy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    const u = (y - 1) * w, c = y * w, d = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      const a = grey[u + x - 1], b = grey[u + x], cc = grey[u + x + 1];
      const dd = grey[c + x - 1], f = grey[c + x + 1];
      const g = grey[d + x - 1], hh = grey[d + x], ii = grey[d + x + 1];
      const gx = (3 * (cc - a) + 10 * (f - dd) + 3 * (ii - g)) / 32;
      const gy = (3 * (g - a) + 10 * (hh - b) + 3 * (ii - cc)) / 32;
      jxx[c + x] = gx * gx;
      jxy[c + x] = gx * gy;
      jyy[c + x] = gy * gy;
    }
  }

  // 3. Smooth the tensor (5×5 box ×2, separable): averages out residual steps and
  //    pixel noise; coherence then tells straight edges from texture/corners.
  const box = (src: Float32Array) => {
    const t = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 2; x < w - 2; x++) t[r + x] = src[r + x - 2] + src[r + x - 1] + src[r + x] + src[r + x + 1] + src[r + x + 2];
    }
    for (let y = 2; y < h - 2; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) src[r + x] = (t[r + x - 2 * w] + t[r + x - w] + t[r + x] + t[r + x + w] + t[r + x + 2 * w]) / 25;
    }
  };
  // Two passes ≈ 9×9 triangle window.
  for (const j of [jxx, jxy, jyy]) {
    box(j);
    box(j);
  }

  const n = (w - 12) * (h - 12);
  const mags = new Float32Array(n);
  const angs = new Float32Array(n);
  let k = 0;
  let magSum = 0;
  for (let y = 6; y < h - 6; y++) {
    for (let x = 6; x < w - 6; x++) {
      const o = y * w + x;
      const xx = jxx[o], xy = jxy[o], yy = jyy[o];
      const tr = xx + yy;
      const coh = tr > 1e-9 ? Math.sqrt((xx - yy) ** 2 + 4 * xy * xy) / tr : 0;
      const m = Math.sqrt(tr) * coh * coh;
      mags[k] = m;
      // Dominant gradient direction; the edge line runs perpendicular to it
      // (y-down, clockwise-positive).
      angs[k] = 0.5 * Math.atan2(2 * xy, xx - yy) * (180 / Math.PI) + 90;
      magSum += m;
      k++;
    }
  }
  const thr = Math.max(0.012, (magSum / Math.max(1, n)) * 2);

  // 4. Magnitude × coherence weighted deviation histogram.
  const bins = Math.round((2 * WINDOW) / BIN) + 1;
  const hist = new Float64Array(bins);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const m = mags[i];
    if (m < thr) continue;
    const wgt = Math.min(m, 0.5);
    total += wgt;
    let phi = angs[i];
    phi = ((((phi + 90) % 180) + 180) % 180) - 90; // (-90, 90]
    let dev: number;
    let vw = 1;
    if (Math.abs(phi) <= WINDOW) dev = phi;
    else if (Math.abs(phi) >= 90 - WINDOW) {
      dev = phi > 0 ? phi - 90 : phi + 90;
      vw = VERTICAL_WEIGHT;
    } else continue;
    hist[Math.round((dev + WINDOW) / BIN)] += wgt * vw;
  }
  if (total <= 0) return { angle: 0, confidence: 0 };

  // 5. Gaussian-smooth (σ ≈ 0.4°) and find the peak; refine by centroid.
  const sig = 0.4 / BIN;
  const rad = Math.ceil(sig * 3);
  const kern = Array.from({ length: 2 * rad + 1 }, (_, j) => Math.exp(-((j - rad) ** 2) / (2 * sig * sig)));
  const sm = new Float64Array(bins);
  let peak = 0;
  let windowSum = 0;
  for (let i = 0; i < bins; i++) {
    let acc = 0;
    for (let j = -rad; j <= rad; j++) {
      const q = i + j;
      if (q >= 0 && q < bins) acc += hist[q] * kern[j + rad];
    }
    sm[i] = acc;
    windowSum += hist[i];
    if (acc > sm[peak]) peak = i;
  }
  const span = Math.round(0.8 / BIN);
  let cw = 0, cs = 0, peakMass = 0;
  for (let i = Math.max(0, peak - span); i <= Math.min(bins - 1, peak + span); i++) {
    cw += hist[i] * (i * BIN - WINDOW);
    cs += hist[i];
  }
  for (let i = Math.max(0, peak - 2 * span); i <= Math.min(bins - 1, peak + 2 * span); i++) peakMass += hist[i];
  const tilt = cs > 0 ? cw / cs : peak * BIN - WINDOW;

  // Confidence: share of all strong-edge energy that agrees (±1.6°) with the
  // peak, times its prominence over the rest of the ±20° window.
  const share = peakMass / total;
  const meanBin = windowSum / bins;
  const prominence = meanBin > 0 ? sm[peak] / (meanBin * kern.reduce((a, b) => a + b, 0)) : 0;
  const confidence = clamp01((share - 0.02) / 0.18) * clamp01((prominence - 1.5) / 6);

  const angle = Math.max(-WINDOW, Math.min(WINDOW, -tilt));
  return { angle: Math.round(angle * 100) / 100 || 0, confidence: Math.round(confidence * 1000) / 1000 };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
