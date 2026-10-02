/** Build/runtime info for /health and the admin "Salud del sistema" card. */
import { useFakeData } from "../db/prisma";

const STARTED_AT = new Date();

/**
 * Git commit of the running build. Railway sets RAILWAY_GIT_COMMIT_SHA; on other
 * hosts (InstaCloud, Docker) set GIT_COMMIT_SHA (or SOURCE_COMMIT).
 */
export function getCommitSha(): string | null {
  const sha =
    process.env.RAILWAY_GIT_COMMIT_SHA?.trim() ||
    process.env.GIT_COMMIT_SHA?.trim() ||
    process.env.SOURCE_COMMIT?.trim() ||
    "";
  return sha || null;
}

export function getVersionInfo(now: Date = new Date()) {
  const sha = getCommitSha();
  return {
    version: sha ? sha.slice(0, 7) : "dev",
    commit: sha,
    branch: process.env.RAILWAY_GIT_BRANCH?.trim() || process.env.GIT_BRANCH?.trim() || null,
    startedAt: STARTED_AT.toISOString(),
    uptimeSeconds: Math.max(0, Math.round((now.getTime() - STARTED_AT.getTime()) / 1000)),
    dataMode: useFakeData ? ("fake" as const) : ("database" as const),
  };
}
