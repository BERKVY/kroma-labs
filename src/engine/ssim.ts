/**
 * Structural Similarity (Wang et al. 2004) on BT.709 luma.
 * Both images are area-downsampled to ≤ `maxEdge` first; 8×8 windows, stride 4.
 */
function lumaPlane(img: ImageData, maxEdge: number): { p: Float32Array; w: number; h: number } {
  const s = Math.min(1, maxEdge / Math.max(img.width, img.height));
  const w = Math.max(8, Math.round(img.width * s));
  const h = Math.max(8, Math.round(img.height * s));
  const p = new Float32Array(w * h);
  const cnt = new Float32Array(w * h);
  const d = img.data;
  const sx = w / img.width;
  const sy = h / img.height;
  for (let y = 0; y < img.height; y++) {
    const ty = Math.min(h - 1, (y * sy) | 0) * w;
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const t = ty + Math.min(w - 1, (x * sx) | 0);
      p[t] += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      cnt[t]++;
    }
  }
  for (let i = 0; i < p.length; i++) p[i] /= cnt[i] || 1;
  return { p, w, h };
}

export function ssim(a: ImageData, b: ImageData, maxEdge = 2048): number {
  const A = lumaPlane(a, maxEdge);
  const B = lumaPlane(b, maxEdge);
  const w = Math.min(A.w, B.w);
  const h = Math.min(A.h, B.h);
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const win = 8;
  let total = 0;
  let n = 0;
  for (let y = 0; y + win <= h; y += 4) {
    for (let x = 0; x + win <= w; x += 4) {
      let ma = 0, mb = 0;
      for (let j = 0; j < win; j++)
        for (let i = 0; i < win; i++) {
          ma += A.p[(y + j) * A.w + x + i];
          mb += B.p[(y + j) * B.w + x + i];
        }
      const N = win * win;
      ma /= N;
      mb /= N;
      let va = 0, vb = 0, cov = 0;
      for (let j = 0; j < win; j++)
        for (let i = 0; i < win; i++) {
          const da = A.p[(y + j) * A.w + x + i] - ma;
          const db = B.p[(y + j) * B.w + x + i] - mb;
          va += da * da;
          vb += db * db;
          cov += da * db;
        }
      va /= N - 1;
      vb /= N - 1;
      cov /= N - 1;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      n++;
    }
  }
  return n ? total / n : 1;
}
