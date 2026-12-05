import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  RATE_LIMIT_RETENTION_MS,
  RateLimitPersistence,
  SlidingWindowRateLimiter,
  setRateLimitPersistence,
  startRateLimitPersistence,
  rateLimitTick,
  type RateLimitHitDelegate,
  type RateLimitHitRow,
} from "../services/rateLimit";

let seq = 0;
function fakeTable(rows: RateLimitHitRow[] = []) {
  for (const r of rows) r.id ??= ++seq;
  const t: RateLimitHitDelegate & { rows: RateLimitHitRow[] } = {
    rows,
    async createMany({ data }) {
      rows.push(...data.map((d) => ({ ...d, id: ++seq })));
      return { count: data.length };
    },
    async findMany(args: any) {
      const gt = args.where.at.gt.getTime();
      return rows.filter((r) => r.at.getTime() > gt && r.instance !== args.where.instance.not) as any;
    },
    async deleteMany(args: any) {
      const lt = args.where.at.lt.getTime();
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].at.getTime() < lt) rows.splice(i, 1);
      return { count: before - rows.length };
    },
  };
  return t;
}

let n = 0;
const uniq = (s: string) => `test.${s}.${++n}`;

describe("rate limiter backed by Postgres (rate_limit_hits)", () => {
  afterEach(() => setRateLimitPersistence(null));

  it("writes hits of named limiters and restores them after a restart", async () => {
    let now = 1_000_000_000;
    const table = fakeTable();
    const name = uniq("login");
    const before = new SlidingWindowRateLimiter(3, 60_000, () => now, name);
    const p1 = new RateLimitPersistence(table, () => now);
    setRateLimitPersistence(p1);
    for (let i = 0; i < 3; i++) before.record("ip-a");
    assert.equal(await p1.flush(), 3);
    assert.equal(table.rows.length, 3);
    assert.equal(table.rows[0].limiter, name);

    // "Restart": empty memory, new instance id → loads the hits back.
    before.reset();
    assert.equal(before.isLimited("ip-a"), false);
    const p2 = new RateLimitPersistence(table, () => now);
    setRateLimitPersistence(p2);
    assert.equal(await p2.sync(), 3);
    assert.equal(before.isLimited("ip-a"), true);
    assert.ok(before.retryAfterSeconds("ip-a") >= 1);
    // A second sync does not double count.
    now += 1000;
    assert.equal(await p2.sync(), 0);
    now += 60_000;
    assert.equal(before.isLimited("ip-a"), false);
  });

  it("an instance skips its own rows; another instance's hits count", async () => {
    const now = 2_000_000_000;
    const table = fakeTable();
    const name = uniq("shared");
    const l = new SlidingWindowRateLimiter(2, 60_000, () => now, name);
    const mine = new RateLimitPersistence(table, () => now);
    setRateLimitPersistence(mine);
    l.record("k");
    await mine.flush();
    assert.equal(await mine.sync(), 0);
    table.rows.push({ id: ++seq, limiter: name, key: "k", at: new Date(now - 10), instance: "other" });
    assert.equal(await mine.sync(), 1);
    assert.equal(l.isLimited("k"), true);
  });

  it("unnamed limiters stay in memory; cleanup prunes old rows; DB errors don't break limits", async () => {
    const now = 3_000_000_000;
    const table = fakeTable([{ limiter: "x", key: "k", at: new Date(now - RATE_LIMIT_RETENTION_MS - 1), instance: "o" }]);
    const p = new RateLimitPersistence(table, () => now);
    setRateLimitPersistence(p);
    const anon = new SlidingWindowRateLimiter(1, 60_000, () => now);
    anon.record("k");
    assert.equal(await p.flush(), 0);
    assert.equal(await p.cleanup(), 1);
    assert.equal(table.rows.length, 0);

    const errors: unknown[] = [];
    const broken: RateLimitHitDelegate = {
      createMany: async () => Promise.reject(new Error("db down")),
      findMany: async () => Promise.reject(new Error("db down")),
      deleteMany: async () => Promise.reject(new Error("db down")),
    };
    const pb = new RateLimitPersistence(broken, () => now, (e) => errors.push(e));
    setRateLimitPersistence(pb);
    const l = new SlidingWindowRateLimiter(1, 60_000, () => now, uniq("broken"));
    l.record("k");
    assert.equal(l.isLimited("k"), true);
    assert.equal(await pb.flush(), 0);
    assert.equal(await pb.sync(), 0);
    assert.equal(errors.length, 2);
  });

  it("a duplicate limiter name replaces the old limiter instead of throwing (warm-isolate reboot)", async () => {
    const name = uniq("dup");
    const first = new SlidingWindowRateLimiter(1, 60_000, Date.now, name);
    const second = new SlidingWindowRateLimiter(1, 60_000, Date.now, name);
    const table = fakeTable([{ limiter: name, key: "k", at: new Date(), instance: "other" }]);
    setRateLimitPersistence(new RateLimitPersistence(table));
    await (await startRateLimitPersistence(table, undefined, { timers: false })).sync();
    assert.equal(second.isLimited("k"), true); // newest limiter receives persisted hits
    assert.equal(first.isLimited("k"), false);
    setRateLimitPersistence(null);
  });

  it("Workers mode (timers:false): no timers; rateLimitTick writes hits and prunes hourly", async () => {
    const table = fakeTable();
    const l = new SlidingWindowRateLimiter(2, 60_000, Date.now, uniq("nt"));
    const handlesBefore = (process as any)._getActiveHandles().length;
    const p = await startRateLimitPersistence(table, undefined, { timers: false });
    assert.equal((p as any).timers.length, 0);
    assert.equal((process as any)._getActiveHandles().length, handlesBefore);
    l.record("ip-z");
    l.record("ip-z");
    assert.equal(l.isLimited("ip-z"), true);
    await rateLimitTick();
    assert.equal(table.rows.length, 2);
    // Old rows are pruned on a tick once an hour has passed.
    table.rows.push({ id: 999, limiter: "x", key: "k", at: new Date(Date.now() - RATE_LIMIT_RETENTION_MS - 1000), instance: "other" });
    (p as any).lastCleanup = 0;
    await rateLimitTick();
    assert.equal(table.rows.length, 2);
    setRateLimitPersistence(null);
    await rateLimitTick(); // no persistence: no-op
  });
});
