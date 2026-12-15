// Lets `node --test` import the extension-less, TypeScript engine modules
// directly (Node ≥ 22 strips the types).
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, next) {
    let s = specifier.startsWith("@/") ? new URL(`../../src/${specifier.slice(2)}`, import.meta.url).href : specifier;
    if (/^(\.|file:)/.test(s) && !/\.[cm]?[jt]s$/.test(s)) {
      const url = new URL(`${s}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) s = url.href;
    }
    return next(s, context);
  },
});
