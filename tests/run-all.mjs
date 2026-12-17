// Runs every test: the database tests (tests/db, in-memory Postgres) and the payroll maths (tests/payroll). `npm test`
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url)); let bad = 0;
const runs = [...readdirSync(join(here, "db")).filter((f) => f.endsWith(".test.mjs")).map((f) => ["node", [join(here, "db", f)], f]),
  ...readdirSync(join(here, "payroll")).filter((f) => f.endsWith(".test.ts")).map((f) => ["npx", ["tsx", join(here, "payroll", f)], f])];
for (const [cmd, args, name] of runs) {
  const r = spawnSync(cmd, args, { encoding: "utf8" }); const out = (r.stdout || "") + (r.stderr || "");
  const sum = (out.match(/\d+ passed, \d+ failed/g) || []).pop() ?? "did not finish";
  const failed = r.status !== 0 || !/ 0 failed/.test(sum); if (failed) bad++;
  console.log(`${failed ? "FAIL" : "ok  "} ${name}: ${sum}`);
  if (failed) console.log(out.split("\n").filter((l) => l.startsWith("FAIL") || /error/i.test(l)).slice(0, 10).join("\n"));
}
console.log(bad ? `${bad} test file(s) failed` : "All tests passed"); process.exitCode = bad ? 1 : 0;
