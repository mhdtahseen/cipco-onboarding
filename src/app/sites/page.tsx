import { redirect } from "next/navigation";

// "Sites today" became Progress (the daily progress report, 2026-12-progress.sql). Old links and bookmarks land there; attendance status is on Attendance.
export default function SitesToday() { redirect("/progress"); }
