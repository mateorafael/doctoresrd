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

module.exports = { sourceHash };
if (require.main === module) process.stdout.write(sourceHash() + "\n");
