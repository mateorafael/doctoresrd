/** Build/runtime info for /health and the admin "Salud del sistema" card. */
import { readFileSync } from "fs";
import { join } from "path";
import { useFakeData } from "../db/prisma";

const STARTED_AT = new Date();

const SHA_RE = /^[0-9a-f]{7,40}$/i;

/** Commit recorded at image build time (Dockerfile → dist/BUILD_COMMIT), if any. */
function readBuildCommit(): string | null {
  if (process.env.BUILD_COMMIT && SHA_RE.test(process.env.BUILD_COMMIT)) return process.env.BUILD_COMMIT;
  if (typeof __dirname !== "string") return null; // Workers bundle: no files
  for (const p of [join(__dirname, "..", "BUILD_COMMIT"), join(__dirname, "BUILD_COMMIT")]) {
    try {
      const v = readFileSync(p, "utf8").trim();
      if (SHA_RE.test(v)) return v;
    } catch {
      /* not a container build */
    }
  }
  return null;
}
const BUILD_COMMIT = readBuildCommit();

/** Source fingerprint recorded at image build time (apps/api/source-hash.cjs). */
function readBuildSourceHash(): string | null {
  try {
    const v = readFileSync(join(__dirname, "..", "BUILD_SOURCE_HASH"), "utf8").trim();
    return /^[0-9a-f]{64}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}
const BUILD_SOURCE_HASH = readBuildSourceHash();

export type CommitSource = "railway" | "build" | "env" | null;

/**
 * Git commit of the running build, and where it came from. Railway sets
 * RAILWAY_GIT_COMMIT_SHA; container builds record the commit in dist/BUILD_COMMIT
 * (preferred over a hand-set GIT_COMMIT_SHA / SOURCE_COMMIT, which can go stale).
 */
export function getCommitInfo(buildCommit: string | null = BUILD_COMMIT): { sha: string | null; source: CommitSource } {
  const railway = process.env.RAILWAY_GIT_COMMIT_SHA?.trim();
  if (railway) return { sha: railway, source: "railway" };
  if (buildCommit) return { sha: buildCommit, source: "build" };
  const env = process.env.GIT_COMMIT_SHA?.trim() || process.env.SOURCE_COMMIT?.trim();
  if (env) return { sha: env, source: "env" };
  return { sha: null, source: null };
}

export function getCommitSha(): string | null {
  return getCommitInfo().sha;
}

/**
 * Human-readable version: the short commit when known; otherwise the short source
 * fingerprint ("src-<12 hex>", resolve it to commits with
 * `node apps/api/source-hash.cjs --find <sourceHash>`); "dev" only for local runs
 * that were not built from a Docker image.
 */
export function versionLabel(sha: string | null, sourceHash: string | null): string {
  if (sha) return sha.slice(0, 7);
  if (sourceHash) return `src-${sourceHash.slice(0, 12)}`;
  return "dev";
}

export function getVersionInfo(now: Date = new Date()) {
  const { sha, source } = getCommitInfo();
  return {
    version: versionLabel(sha, BUILD_SOURCE_HASH),
    commit: sha,
    commitSource: source,
    /** Compare with `node apps/api/source-hash.cjs` in a checkout. */
    sourceHash: BUILD_SOURCE_HASH,
    branch: process.env.RAILWAY_GIT_BRANCH?.trim() || process.env.GIT_BRANCH?.trim() || null,
    startedAt: STARTED_AT.toISOString(),
    uptimeSeconds: Math.max(0, Math.round((now.getTime() - STARTED_AT.getTime()) / 1000)),
    dataMode: useFakeData ? ("fake" as const) : ("database" as const),
  };
}
