import assert from "node:assert/strict";
import { it } from "node:test";
import { PrismaDataBackend } from "../data/persistence/backend";
import { TABLES, buildCollectContext, type Row } from "../data/persistence/tables";
import { getDoctor } from "../data/fake";

function fixture() {
  const db: Record<string, any> = {};
  const ctx = buildCollectContext(() => undefined);
  const persisted = new Map();
  let pause: (() => Promise<void>) | null = null;
  let writes = 0;
  for (const t of TABLES) {
    const rows = t.collect(ctx);
    const data = new Map(rows.map((r) => [String(r[t.key]), structuredClone(r)]));
    persisted.set(t.name, new Map(rows.map((r) => [String(r[t.key]), JSON.stringify(r)])));
    db[t.name] = {
      data,
      findMany: async () => [...data.values()],
      findUnique: async ({ where }: any) => data.get(String(where[t.key])),
      update: async ({ where, data: patch }: any) => { writes++; Object.assign(data.get(String(where[t.key]))!, patch); },
      deleteMany: async ({ where }: any) => { data.delete(String(where[t.key])); },
      createMany: async ({ data: rows }: { data: Row[] }) => { for (const r of rows) data.set(String(r[t.key]), r); },
    };
  }
  db.$transaction = async (fn: (tx: unknown) => unknown, options: any) => {
    assert.ok(["Serializable", "RepeatableRead"].includes(options.isolationLevel));
    if (pause) await pause();
    return fn(db);
  };
  const backend = new PrismaDataBackend(db as never);
  (backend as any).persisted = persisted;
  backend.ready = true;
  return { db, backend, writes: () => writes, pause: (f: () => Promise<void>) => { pause = f; } };
}

it("flush refuses to stomp a newer direct write to the same field", async () => {
  const f = fixture();
  const d = getDoctor("doc-1")!;
  d.name = "stale cached change";
  f.db.doctor.data.get(d.id).name = "new direct write";
  await assert.rejects(f.backend.flush(), /persistence conflict: doctor.name/);
  assert.equal(f.db.doctor.data.get(d.id).name, "new direct write");
  assert.equal(getDoctor(d.id)!.name, "new direct write");
  assert.equal(f.writes(), 0);
});

it("unrelated cache edits never overwrite newer directly written columns", async () => {
  const f = fixture();
  const d = getDoctor("doc-1")!;
  d.name = "new name";
  f.db.doctor.data.get(d.id).subscriptionStatus = "canceled";
  await f.backend.flush();
  assert.equal(f.db.doctor.data.get(d.id).subscriptionStatus, "canceled");
  assert.equal(f.db.doctor.data.get(d.id).name, "new name");
});

it("two flushes and a reload serialize; reload cannot reset an active flush base", async () => {
  const f = fixture();
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let started!: () => void;
  const entered = new Promise<void>((r) => { started = r; });
  f.pause(async () => { started(); await held; });
  const d = getDoctor("doc-1")!;
  d.name = "first change";
  const first = f.backend.flush();
  await entered;
  d.name = "second change";
  const second = f.backend.flush();
  const generation = f.backend.generation;
  const reload = f.backend.reload();
  assert.equal(f.backend.generation, generation);
  release();
  await Promise.all([first, second, reload]);
  assert.equal(f.db.doctor.data.get(d.id).name, "second change");
  assert.equal(getDoctor(d.id)!.name, "second change");
  assert.equal(f.writes(), 2);
  assert.equal(f.backend.generation, generation + 1);
});
