// Shared helpers for the database tests: each test starts an in-memory Postgres (PGlite), creates only the tables it needs as small stand-ins,
// then runs the real migration file from supabase/migrations twice (they must be safe to run again) and checks what the functions do.
// Run one with `node tests/db/<name>.test.mjs`, or all with `npm test`. No live database is touched.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The text of a migration in supabase/migrations (name without .sql) */
export const migration = (name) => readFileSync(join(ROOT, "supabase", "migrations", `${name}.sql`), "utf8");

/** One function (and the trigger lines that follow it) as defined in a given migration, e.g. a guard defined long ago that a test needs. */
export function functionFrom(name, fn) {
  const sql = migration(name); const start = sql.lastIndexOf(`create or replace function public.${fn}(`);
  if (start < 0) throw new Error(`${fn} is not in ${name}.sql`);
  const end = sql.indexOf("end $$;", start); if (end < 0) throw new Error(`${fn}: no end $$; in ${name}.sql`);
  let out = sql.slice(start, end + "end $$;".length);
  const trg = new RegExp(`(drop trigger if exists [^;]*;\\s*create trigger [^;]*execute function public\\.${fn}\\(\\);)`).exec(sql.slice(end));
  if (trg) out += "\n" + trg[1];
  return out;
}

/** The payroll guards (adjustments and payments), as they are on live: the latest migration that defines each. */
export const payrollGuards = () => [functionFrom("2026-11-salary-revisions", "payroll_adjustment_guard"), functionFrom("2026-10-attendance-accountability-transport", "payroll_payment_guard")].join("\n");

/** auth.uid(), the roles and the role checks, switched per test with as(role, uid) */
export const AUTH = `create role authenticated; create role anon; create role service_role; create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.app_role() returns text language sql as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.is_admin() returns boolean language sql as $$ select coalesce(public.app_role() = 'admin', false) $$;
create function public.is_staff() returns boolean language sql as $$ select coalesce(public.app_role() in ('admin','staff'), false) $$;
create function public.is_viewer() returns boolean language sql as $$ select coalesce(public.app_role() = 'viewer', false) $$;`;

export async function setup(stubSql) {
  const db = new PGlite(); await db.exec(AUTH); if (stubSql) await db.exec(stubSql);
  let pass = 0, fail = 0;
  const t = {
    db,
    ok: (c, m) => { if (c) { pass++; console.log("PASS", m); } else { fail++; console.log("FAIL", m); } },
    err: async (q) => { try { await db.query(q); return ""; } catch (e) { return e.message; } },
    one: async (q) => (await db.query(q)).rows[0],
    all: async (q) => (await db.query(q)).rows,
    as: async (role, uid = "00000000-0000-0000-0000-000000000001") => { await db.exec(`select set_config('test.role', '${role}', false), set_config('test.uid', '${uid}', false)`); },
    run: async (name) => { const m = migration(name); await db.exec(m); await db.exec(m); },   // twice: every migration must be safe to run again
    done: () => { console.log(`${pass} passed, ${fail} failed`); process.exitCode = fail ? 1 : 0; },
  };
  return t;
}
