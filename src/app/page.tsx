import fs from "node:fs";
import path from "node:path";
import { Studio } from "@/components/studio/Studio";

/** CHANGELOG.md is read at build time and shipped with the page (no runtime fs). */
function readChangelog() {
  try {
    return fs.readFileSync(path.join(process.cwd(), "CHANGELOG.md"), "utf8");
  } catch {
    return "# Changelog\n";
  }
}

export default function Page() {
  return <Studio changelog={readChangelog()} />;
}
