// The printable forms for the client's file (joining kit, police verification form…), reached from the gate pass screen. The same handler as
// /api/forms/[kind]; it lives under /api/gate-pass so that the site roles, who open New joiners but not Employees, are let through to it
// (permissions.ts API_MODULES). The handler itself still checks the person: with ?gp=<project> the database must confirm that whoever asks
// runs that person's gate pass (gate_pass_logged), and the download is recorded.
export { GET } from "@/app/api/forms/[kind]/route";
export const runtime = "nodejs";
