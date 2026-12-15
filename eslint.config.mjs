import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next*/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "public/ffmpeg/**",
      "chrome-extension/**",
    ],
  },
  {
    // Every <img> in KROMA renders a local blob:/data: URL produced on-device;
    // next/image optimisation would require uploading pixels to a server.
    rules: { "@next/next/no-img-element": "off" },
  },
];

export default eslintConfig;
