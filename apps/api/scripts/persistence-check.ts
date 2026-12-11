/**
 * Step 16: persistence check against a deployed API (e.g. InstaCloud).
 *
 *   npx tsx scripts/persistence-check.ts write  <apiUrl> <stateFile>
 *   (restart the API: insta --agent compute restart api)
 *   npx tsx scripts/persistence-check.ts verify <apiUrl> <stateFile>
 *
 * Creates a test doctor (persist-…@example.test), a test patient (paciente-…@example.test, who writes the reviews) and related rows; remove them
 * afterwards (see README → Data modes, removeTestData).
 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { verifyPhase, writePhase, type FlowState } from "../src/__tests__/support/persistenceFlow";

/** Runs the persistence smoke check and exits non-zero on the first failure. */
async function main(): Promise<void> {
  const [mode, url, file] = process.argv.slice(2);
  if (!mode || !url || !file) throw new Error("usage: persistence-check.ts write|verify <apiUrl> <stateFile>");
  const base = url.replace(/\/$/, "");
  const log = (m: string) => console.log(`  · ${m}`);
  if (mode === "write") {
    // --reviews-from-container=<service>: the patient submits the reviews from inside
    // the InstaCloud container (localhost), i.e. not from the doctor's IP.
    const svc = process.argv.find((a) => a.startsWith("--reviews-from-container="))?.split("=")[1];
    const submitReview = svc
      ? async (body: Record<string, unknown>, _ip: string, token: string) => {
          const js = `fetch("http://127.0.0.1:"+(process.env.PORT||3001)+"/reviews",{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+process.argv[2]},body:process.argv[1]}).then(async r=>{const t=await r.text();console.log(r.status+" "+t);if(r.status!==201)process.exit(1)})`;
          const out = execFileSync(process.env.INSTA_BIN || "insta", ["--agent", "compute", "exec", svc, "--", "node", "-e", js, JSON.stringify(body), token], { encoding: "utf8" });
          const line = out.trim().split("\n").pop() ?? "";
          const id = String(JSON.parse(line.slice(line.indexOf(" ") + 1)).id);
          log(`review ${id} submitted from the container`);
          return { id };
        }
      : undefined;
    const state = await writePhase(base, log, { submitReview });
    fs.writeFileSync(file, JSON.stringify(state, null, 2));
    console.log(`write OK → ${file} (doctor ${state.doctorId})`);
  } else if (mode === "verify") {
    const state = JSON.parse(fs.readFileSync(file, "utf8")) as FlowState;
    await verifyPhase(base, state, log);
    console.log("verify OK: everything is still there");
  } else throw new Error(`unknown mode ${mode}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
