/**
 * Adobe / Resolve `.cube` 3D LUT parser & writer.
 * Spec: red index varies fastest, then green, then blue.
 */
export interface CubeLut {
  title: string;
  size: number;
  /** RGB float triplets, normalised to 0..1 (domain applied). */
  data: Float32Array;
}

export class LutParseError extends Error {}

export function parseCube(text: string, fallbackTitle = "Untitled LUT"): CubeLut {
  let title = fallbackTitle;
  let size = 0;
  let dMin: [number, number, number] = [0, 0, 0];
  let dMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  const lines = text.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith("TITLE")) {
      const m = line.match(/"(.*)"/);
      title = m ? m[1] : line.slice(5).trim() || title;
      continue;
    }
    if (upper.startsWith("LUT_1D_SIZE")) {
      throw new LutParseError("1D LUTs are not supported — use a 3D .cube");
    }
    if (upper.startsWith("LUT_3D_SIZE")) {
      size = parseInt(line.split(/\s+/)[1], 10);
      continue;
    }
    if (upper.startsWith("DOMAIN_MIN")) {
      dMin = line.split(/\s+/).slice(1, 4).map(Number) as [number, number, number];
      continue;
    }
    if (upper.startsWith("DOMAIN_MAX")) {
      dMax = line.split(/\s+/).slice(1, 4).map(Number) as [number, number, number];
      continue;
    }
    if (/^[A-Z_]/.test(upper)) continue; // unknown keyword (LUT_3D_INPUT_RANGE etc.)
    const parts = line.split(/\s+/);
    if (parts.length < 3) continue;
    values.push(+parts[0], +parts[1], +parts[2]);
  }

  if (!size || size < 2 || size > 256) throw new LutParseError("Missing or invalid LUT_3D_SIZE");
  const expected = size * size * size * 3;
  if (values.length < expected) {
    throw new LutParseError(`LUT truncated: expected ${expected / 3} entries, got ${values.length / 3}`);
  }
  const data = new Float32Array(expected);
  for (let i = 0; i < expected; i += 3) {
    for (let c = 0; c < 3; c++) {
      const v = values[i + c];
      if (!Number.isFinite(v)) throw new LutParseError("LUT contains non-numeric values");
      data[i + c] = (v - dMin[c]) / (dMax[c] - dMin[c] || 1);
    }
  }
  return { title, size, data };
}

/** Write a LUT back to `.cube` text — used to bake the live grade for ffmpeg `lut3d`. */
export function writeCube(lut: CubeLut): string {
  const lines = [
    `TITLE "${lut.title.replace(/"/g, "'")}"`,
    `# Baked by KROMA // LABS`,
    `LUT_3D_SIZE ${lut.size}`,
    `DOMAIN_MIN 0.0 0.0 0.0`,
    `DOMAIN_MAX 1.0 1.0 1.0`,
  ];
  for (let i = 0; i < lut.data.length; i += 3) {
    lines.push(
      `${lut.data[i].toFixed(6)} ${lut.data[i + 1].toFixed(6)} ${lut.data[i + 2].toFixed(6)}`,
    );
  }
  return lines.join("\n") + "\n";
}
