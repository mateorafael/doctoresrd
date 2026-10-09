#!/usr/bin/env node
/**
 * Deterministic fingerprint of the API's source (what the Docker image is built
 * from). The image records it at build time (dist/BUILD_SOURCE_HASH) and /health
 * reports it as `sourceHash`, so anyone can check which code production runs:
 *
 *   node apps/api/source-hash.cjs        # in a checkout of the commit to compare
 *
 * Needed because InstaCloud builds without .git and passes no commit build arg.
 * Only files that are always in the Docker build context are included (tests
 * are excluded there by .dockerignore, so they are excluded here too).
 */
const { createHash } = require("crypto");
const { readdirSync, readFileSync, statSync } = require("fs");
const { join, relative, sep } = require("path");

const ROOT = join(__dirname, "..", "..");
const DIRS = ["apps/api/src", "apps/api/prisma", "packages/shared/src"];
const FILES = ["apps/api/package.json", "packages/shared/package.json", "package-lock.json"];
const EXT = /\.(ts|prisma|sql|json|toml|cjs|mjs|js)$/;
const SKIP_DIR = new Set(["__tests__", "node_modules", "dist"]);

function walk(dir, out) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const p = join(dir, n);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIR.has(n)) walk(p, out);
    } else if (EXT.test(n) && !/\.test\.ts$/.test(n)) out.push(p);
  }
}

function sourceHash(root = ROOT) {
  const files = [];
  for (const d of DIRS) walk(join(root, d), files);
  for (const f of FILES) files.push(join(root, f));
  const h = createHash("sha256");
  for (const f of files.map((f) => relative(root, f).split(sep).join("/")).sort()) {
    let data;
    try {
      data = readFileSync(join(root, f));
    } catch {
      continue;
    }
    h.update(f).update("\0").update(createHash("sha256").update(data).digest("hex")).update("\n");
  }
  return h.digest("hex");
}

/** Same filters as walk(), applied to a repo-relative path (for --find over git history). */
function included(rel) {
  if (FILES.includes(rel)) return true;
  if (!DIRS.some((d) => rel.startsWith(d + "/"))) return false;
  const parts = rel.split("/");
  if (parts.slice(0, -1).some((p) => SKIP_DIR.has(p))) return false;
  const name = parts[parts.length - 1];
  return EXT.test(name) && !/\.test\.ts$/.test(name);
}

/**
 * Source hash of a git commit, computed from git objects (no checkout needed).
 * Matches sourceHash() on a checkout of that commit.
 */
function sourceHashAtCommit(commit, root = ROOT) {
  const { execFileSync } = require("child_process");
  const git = (args, input) =>
    execFileSync("git", args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024 });
  const entries = git(["ls-tree", "-r", "-z", commit, "--", ...DIRS, ...FILES])
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [meta, path] = line.split("\t");
      return { blob: meta.split(" ")[2], path };
    })
    .filter((e) => included(e.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const h = createHash("sha256");
  for (const e of entries) {
    const data = git(["cat-file", "blob", e.blob]);
    h.update(e.path).update("\0").update(createHash("sha256").update(data).digest("hex")).update("\n");
  }
  return h.digest("hex");
}

/**
 * Find the commit(s) whose API source matches `hash` (e.g. /health.sourceHash),
 * newest first, among the last `max` commits of `ref`. Several commits can share a
 * hash when they only changed files outside the API image (web, docs, CI).
 */
function findCommits(hash, ref = "HEAD", max = 300, root = ROOT) {
  const { execFileSync } = require("child_process");
  const commits = execFileSync("git", ["rev-list", `--max-count=${max}`, ref], { cwd: root })
    .toString()
    .split("\n")
    .filter(Boolean);
  const out = [];
  for (const c of commits) {
    if (sourceHashAtCommit(c, root) === hash) out.push(c);
    else if (out.length) break; // matches are contiguous; stop at the first older change
  }
  return out;
}

module.exports = { sourceHash, sourceHashAtCommit, findCommits };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] === "--find") {
    // node apps/api/source-hash.cjs --find <sourceHash> [ref]
    const commits = findCommits(args[1], args[2] || "HEAD");
    if (!commits.length) {
      process.stderr.write("No commit in the recent history of that ref has this source hash.\n");
      process.exit(1);
    }
    process.stdout.write(commits.join("\n") + "\n");
  } else if (args[0] === "--commit") {
    process.stdout.write(sourceHashAtCommit(args[1] || "HEAD") + "\n");
  } else {
    process.stdout.write(sourceHash() + "\n");
  }
}
