import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "crypto";
import { decryptBackup, encryptBackup, libpqUrl } from "../services/backup";

test("backup encrypt/decrypt roundtrip; wrong key fails", () => {
  const k = randomBytes(32), data = randomBytes(5000);
  const enc = encryptBackup(data, k);
  assert.equal(enc.subarray(0, 5).toString(), "DRDB1");
  assert.deepEqual(decryptBackup(enc, k), data);
  assert.throws(() => decryptBackup(enc, randomBytes(32)));
});
test("libpqUrl strips prisma params", () => {
  assert.equal(libpqUrl("postgresql://u:p@h:5432/d?schema=public&sslmode=require"), "postgresql://u:p@h:5432/d?sslmode=require");
});
