#!/usr/bin/env node
/**
 * KROMA // LABS release helper — SemVer bump + CHANGELOG + git commit + tag.
 *
 *   npm run release -- <patch|minor|major|x.y.z> [--message "feat: …"] [--trailer "Key: value"] [--push] [--dry-run]
 *
 * 1. Requires CHANGELOG.md to have bullet points under `## [Unreleased]`.
 * 2. Moves them to `## [x.y.z] - YYYY-MM-DD` and leaves a fresh empty Unreleased.
 * 3. Sets the version in package.json + package-lock.json.
 * 4. `git add -A` (respects .gitignore), commits with --message (default
 *    `chore(release): vX.Y.Z`) and creates the annotated tag vX.Y.Z.
 * 5. --push also pushes the branch and the tag to `origin`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const values = new Set([opt("--message"), opt("--trailer")]);
const bump = args.find((a) => !a.startsWith("--") && !values.has(a)) ?? "patch";
const dry = flag("--dry-run");
const push = flag("--push");

const fail = (msg) => {
  console.error(`\n  ✖ release: ${msg}\n`);
  process.exit(1);
};
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();

// ---------------------------------------------------------- version --
const pkgPath = path.join(root, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const cur = pkg.version.split(".").map(Number);
if (cur.length !== 3 || cur.some((n) => !Number.isInteger(n))) fail(`package.json version "${pkg.version}" is not x.y.z`);
let next;
if (/^\d+\.\d+\.\d+$/.test(bump)) next = bump;
else if (bump === "major") next = `${cur[0] + 1}.0.0`;
else if (bump === "minor") next = `${cur[0]}.${cur[1] + 1}.0`;
else if (bump === "patch") next = `${cur[0]}.${cur[1]}.${cur[2] + 1}`;
else fail(`unknown bump "${bump}" — use patch, minor, major or x.y.z`);
const gt = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
if (!gt(next, pkg.version)) fail(`${next} is not greater than ${pkg.version}`);
const tag = `v${next}`;

// --------------------------------------------------------------- git --
try {
  git("rev-parse", "--is-inside-work-tree");
} catch {
  fail("not a git repository");
}
if (git("tag", "--list", tag)) fail(`tag ${tag} already exists`);

// --------------------------------------------------------- changelog --
const clPath = path.join(root, "CHANGELOG.md");
const cl = fs.readFileSync(clPath, "utf8").replace(/\r\n/g, "\n");
const m = /^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|(?![\s\S]))/m.exec(cl);
if (!m) fail("CHANGELOG.md has no `## [Unreleased]` section");
const body = m[1].trim();
if (!/^\s*[-*]\s+\S/m.test(body)) fail("`## [Unreleased]` has no bullet points — describe the batch first");
const d = new Date();
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; // local date
const nextCl = cl.replace(m[0], `## [Unreleased]\n\n## [${next}] - ${today}\n\n${body}\n\n`);

console.log(`\n  KROMA // LABS release  ${pkg.version} → ${next}${dry ? "  (dry run)" : ""}\n`);
console.log(body.split("\n").map((l) => `    ${l}`).join("\n"));
if (dry) process.exit(0);

// -------------------------------------------------------------- write --
fs.writeFileSync(clPath, nextCl);
pkg.version = next;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
const lockPath = path.join(root, "package-lock.json");
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  lock.version = next;
  if (lock.packages?.[""]) lock.packages[""].version = next;
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
}

const message = opt("--message") ?? `chore(release): ${tag}`;
git("add", "-A");
const trailer = opt("--trailer");
execFileSync(
  "git",
  ["commit", "-m", message, "-m", `Release ${tag}. See CHANGELOG.md.`, ...(trailer ? ["--trailer", trailer] : [])],
  { cwd: root, stdio: "inherit" },
);
git("tag", "-a", tag, "-m", `KROMA // LABS ${tag}`);
console.log(`\n  ✔ committed and tagged ${tag}`);

if (push) {
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  execFileSync("git", ["push", "origin", branch], { cwd: root, stdio: "inherit" });
  execFileSync("git", ["push", "origin", tag], { cwd: root, stdio: "inherit" });
  console.log(`  ✔ pushed ${branch} + ${tag}`);
} else {
  console.log(`  → push with: git push origin HEAD --follow-tags`);
}
console.log("");
