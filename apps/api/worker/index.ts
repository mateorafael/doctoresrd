/**
 * Cloudflare Workers entry (Free plan). The whole Express API runs inside ONE Durable
 * Object per environment (ApiHost "main"):
 *  - keeps the in-memory store cache single-instance, as data/persistence requires;
 *  - Durable Objects get 30 s CPU per request on Free (plain Workers: 10 ms), enough for
 *    bcrypt, Prisma, PDFs and e-CF signing.
 * This thin Worker only stamps the client IP and forwards. Jobs: hourly DO alarm plus
 * throttled runs after requests (jobs.ts), never Cron Triggers.
 */
import { DurableObject } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";

type Env = { API: DurableObjectNamespace<ApiHost>; DATABASE_URL?: string; ECF_DB?: D1Database; ECF_KV?: KVNamespace; [k: string]: unknown };

const PORT = 3001;
const ALARM_MS = 60 * 60_000;
const MIN_ALARM_MS = 60_000;
// Deploy with `--define __DRD_DEPLOY_STAMP__:'"<stamp>"'` to change the bundle, which resets the
// Durable Object so its store cache reloads from Neon (needed after a data sync).
declare const __DRD_DEPLOY_STAMP__: string | undefined;
const DEPLOY_STAMP = typeof __DRD_DEPLOY_STAMP__ === "string" ? __DRD_DEPLOY_STAMP__ : "dev";

type Booted = { handler: { fetch: (r: Request, e: unknown, c: unknown) => Promise<Response> }; runDue: () => Promise<string[]> };
// A Durable Object that sleeps and wakes again can land in the SAME warm isolate: a new ApiHost, but
// every module (stores, limiters, registries, the listening Express app) is still loaded. Build the app
// once per isolate and reuse it; never call createApp()/listen() twice.
const lastJobs = new Map<string, number>();
let isolateBoot: { instance: string; ready: Promise<Booted> } | null = null;

/** Durable Object that hosts the Express API; state lives in Postgres, not in the DO. */
export class ApiHost extends DurableObject<Env> {
  private ready: Promise<Booted> | null = null;
  private lastKick = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Background work started by request handlers (e.g. sending an e-CF after the webhook answered).
    (globalThis as { __drdWaitUntil?: (p: Promise<unknown>) => void }).__drdWaitUntil = (p) => this.ctx.waitUntil(p);
  }

  private boot() {
    if (this.ready) return this.ready;
    const instance = this.ctx.id.toString();
    if (isolateBoot) {
      const prev = isolateBoot;
      if (prev.instance === instance) {
        this.ready = prev.ready; // same object woke up again: its in-memory store is current
      } else {
        // Different instance (DO_INSTANCE bumped after a data sync) in a warm isolate: keep the app,
        // reload the stores from Neon so the post-sync data is what gets served.
        this.ready = prev.ready.then(async (app) => {
          const { getDataBackend } = await import("../src/data/persistence");
          await getDataBackend().init();
          return app;
        });
        isolateBoot = { instance, ready: this.ready };
      }
      this.ready.catch(() => {
        this.ready = null;
        if (isolateBoot?.instance === instance) isolateBoot = null;
      });
      return this.ready;
    }
    this.ready = (async () => {
      console.log(JSON.stringify({ boot: DEPLOY_STAMP }));
      // DoctoresRD's own e-CFs: D1 (index + XML) and KV (PDF). Free plan, hard caps.
      if (this.env.ECF_DB && this.env.ECF_KV) {
        const { setEcfBindings } = await import("../src/platformEcf/bindings");
        setEcfBindings({ db: this.env.ECF_DB as never, kv: this.env.ECF_KV as never });
      }
      if (this.env.DATABASE_URL && process.env.USE_FAKE_DATA !== "true") {
        const { PrismaNeon } = await import("@prisma/adapter-neon");
        (globalThis as { __drdPrismaAdapter?: unknown }).__drdPrismaAdapter = new PrismaNeon({ connectionString: String(this.env.DATABASE_URL) });
      }
      const { checkSecurityConfig } = await import("../src/config/security");
      const { demoModeProblems } = await import("../src/config/demoMode");
      const problems = [...checkSecurityConfig().errors, ...demoModeProblems()];
      if (problems.length) throw new Error(`Refusing to start: ${problems.join("; ")}`);
      const { ensureAuthSeeded } = await import("../src/data/authStore");
      ensureAuthSeeded();
      const { createApp } = await import("../src/app");
      const { initDataBackendWithRetry } = await import("../src/data/persistence");
      const { useFakeData } = await import("../src/db/prisma");
      const { runDueJobs } = await import("../src/jobs");
      createApp().listen(PORT);
      void initDataBackendWithRetry().then(async () => {
        if (useFakeData) return;
        const { prisma } = await import("../src/db/prisma");
        const { startRateLimitPersistence } = await import("../src/services/rateLimit");
        // timers:false: no intervals (they would keep the Durable Object awake all day); hits are flushed after requests.
        await startRateLimitPersistence(prisma.rateLimitHit as never, () => {}, { timers: false }).catch(() => {});
        await import("../src/azul/service").then((m) => m.loadPricingOverride()).catch(() => {});
      });
      void import("../src/clinicalCodes/paho").then((m) => m.ensureCie10()).catch(() => {});
      return { handler: httpServerHandler({ port: PORT }) as never, runDue: () => runDueJobs(lastJobs) };
    })();
    isolateBoot = { instance, ready: this.ready };
    this.ready.catch(() => {
      this.ready = null;
      if (isolateBoot?.instance === instance) isolateBoot = null; // boot failed: a retry may rebuild
    });
    return this.ready;
  }

  /**
   * One alarm, never a timer: the hourly sweep (backup at 03:00 DR, padrón, reconciliations), pulled
   * earlier only while an e-CF is waiting for its next attempt (then at most once a minute).
   * Between alarms and requests the object has nothing scheduled, so it can sleep.
   */
  private async scheduleAlarm(): Promise<void> {
    const now = Date.now();
    let at = now + ALARM_MS;
    try {
      const due = await (await import("../src/platformEcf/service")).platformEcfNextDue();
      if (due != null) at = Math.min(at, Math.max(due, now + MIN_ALARM_MS));
    } catch {
      // keep the hourly alarm
    }
    const cur = await this.ctx.storage.getAlarm();
    if (cur == null || cur > at || cur <= now) await this.ctx.storage.setAlarm(at);
  }

  async fetch(request: Request): Promise<Response> {
    let app;
    try {
      app = await this.boot();
    } catch (err) {
      console.error("boot failed", String((err as Error)?.message ?? err).slice(0, 300));
      return Response.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
    }
    // A wake reloads the store cache from Neon (~1-2 s): hold requests instead of 503-ing them.
    if (new URL(request.url).pathname !== "/health") await waitForData(15_000);
    const res = await app.handler.fetch(request, this.env, this.ctx);
    // After the response: write rate-limit hits (so none is lost if the object sleeps), and, at most
    // once a minute, run due jobs and re-arm the single alarm (Neon stays asleep without traffic).
    const now = Date.now();
    const { rateLimitTick } = await import("../src/services/rateLimit");
    this.ctx.waitUntil(rateLimitTick());
    if (now - this.lastKick > 60_000) {
      this.lastKick = now;
      this.ctx.waitUntil(app.runDue().catch(() => []).then(() => this.scheduleAlarm()));
    }
    return res;
  }

  async alarm(): Promise<void> {
    // A retired instance (after DO_INSTANCE changed) must not run jobs alongside the live one.
    if (this.ctx.id.toString() !== this.env.API.idFromName(instanceName(this.env)).toString()) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const app = await this.boot();
    try {
      await waitForData(60_000);
      const ran = await app.runDue();
      const { rateLimitTick } = await import("../src/services/rateLimit");
      await rateLimitTick();
      console.log(JSON.stringify({ alarm: true, ran }));
    } finally {
      await this.scheduleAlarm(); // always re-arm, even if a job threw (hourly, or sooner for a pending e-CF)
    }
  }
}

/** Bump the DO_INSTANCE var to move traffic to a fresh instance (fresh store cache from Neon). */
function instanceName(env: Env): string {
  return String((env as { DO_INSTANCE?: string }).DO_INSTANCE || "main");
}

/** Waits until the in-memory data has loaded, up to maxMs. */
async function waitForData(maxMs: number): Promise<void> {
  const { getDataBackend } = await import("../src/data/persistence");
  for (let t = 0; t < maxMs && !getDataBackend().ready; t += 100) await new Promise((r) => setTimeout(r, 100));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = new Headers(request.headers);
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) headers.set("x-forwarded-for", ip);
    else headers.delete("x-forwarded-for");
    const stub = env.API.get(env.API.idFromName(instanceName(env)));
    return stub.fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;
