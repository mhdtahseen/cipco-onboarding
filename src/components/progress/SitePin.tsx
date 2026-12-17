"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { photoFix } from "@/lib/geo";
import { PageLoader } from "@/components/Loader";

const SitePinMap = dynamic(() => import("./SitePinMap"), { ssr: false, loading: () => <PageLoader /> });

// Setting a project's site pin (2026-12-progress-geo.sql): tap the map, use this phone's position (standing at the site), or paste a Google Maps link.
// Progress photos taken farther than the allowed distance (500 m unless changed) are flagged. Saving re-measures the project's photos already taken.
export type Pin = { site_lat: number | null; site_lng: number | null; site_radius_m: number };

/** "…/@22.8431,69.7215,17z", "…?q=22.8431,69.7215", "22.8431, 69.7215" → [lat, lng] */
export function parsePin(text: string): [number, number] | null {
  const m = /@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/.exec(text) || /[?&](?:q|ll|query|destination)=(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i.exec(text)
    || /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/.exec(text) || /^\s*(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)\s*$/.exec(text);
  if (!m) return null; const lat = Number(m[1]), lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
}

export default function SitePin({ projectId, projectName, pin, onClose, onSaved }: { projectId: string; projectName: string; pin: Pin; onClose: () => void; onSaved: (p: Pin) => void }) {
  const [lat, setLat] = useState<number | null>(pin.site_lat); const [lng, setLng] = useState<number | null>(pin.site_lng);
  const [radius, setRadius] = useState(String(pin.site_radius_m || 500)); const [link, setLink] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const set = (a: number, b: number) => { setLat(a); setLng(b); setErr(""); };
  async function here() {
    setBusy("here"); setErr(""); const f = await photoFix(); setBusy("");
    if (f.status !== "ok" || f.lat === null || f.lng === null) { setErr(f.status === "denied" ? "Location is blocked for this site in the phone's settings." : "Could not read this phone's position. Try again outdoors, or tap the map."); return; }
    set(Number(f.lat.toFixed(6)), Number(f.lng.toFixed(6))); if ((f.acc ?? 0) > 100) setErr(`Position is only accurate to about ${Math.round(f.acc!)} m. Check it on the map.`);
  }
  function fromLink() { const p = parsePin(link); if (!p) { setErr("No position found in that text. Copy the link from Google Maps (Share → Copy link opened in a browser), or type 22.8431, 69.7215."); return; } set(p[0], p[1]); setLink(""); }
  async function save(clear = false) {
    const r = Math.round(Number(radius)); if (!clear && !(r >= 50 && r <= 20000)) { setErr("The allowed distance must be 50 to 20,000 m."); return; }
    if (!clear && (lat === null || lng === null)) { setErr("Place the pin first."); return; }
    const row: Pin = clear ? { site_lat: null, site_lng: null, site_radius_m: pin.site_radius_m || 500 } : { site_lat: lat, site_lng: lng, site_radius_m: r };
    setBusy("save"); const { error } = await supabase().from("projects").update(row).eq("id", projectId); setBusy("");
    if (error) { setErr(error.message); return; } onSaved(row);
  }
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Site pin">
      <div className="fade absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="pop-in !origin-center relative w-full max-w-xl max-h-[95vh] overflow-y-auto rounded-2xl bg-white p-4 sm:p-5 shadow-xl space-y-3">
        <div><h2 className="font-semibold">Site pin: {projectName}</h2>
          <p className="text-xs text-slate-500">Progress photos taken farther than the allowed distance from this pin are flagged. Tap the map to place it.</p></div>
        <SitePinMap lat={lat} lng={lng} radius={Number(radius) || 500} onPick={set} />
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <input className="inp" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste a Google Maps link, or 22.8431, 69.7215" aria-label="Google Maps link or position" />
          <button type="button" className="btn btn-sm justify-center" onClick={fromLink} disabled={!link.trim()}>Use link</button>
        </div>
        <div className="grid grid-cols-2 gap-2 items-end">
          <button type="button" className="btn btn-sm justify-center" disabled={busy === "here"} onClick={here}>{busy === "here" ? "Reading…" : "📍 I'm at the site"}</button>
          <label><span className="lbl">Allowed distance (m)</span><input className="inp" inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value.replace(/\D/g, ""))} /></label>
        </div>
        <p className="text-xs text-slate-600 tabular-nums">{lat !== null && lng !== null ? <>Pin: {lat.toFixed(6)}, {lng.toFixed(6)} · <a className="underline text-[#1e4fa3]" href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer">check on Google Maps</a></> : "No pin yet."}</p>
        {err && <p className="warn !text-sm" role="alert">{err}</p>}
        <div className="form-actions flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => save()}>{busy === "save" ? "Saving…" : "Save pin"}</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {pin.site_lat !== null && <button type="button" className="btn text-rose-700 sm:ml-auto" disabled={!!busy} onClick={() => { if (confirm("Remove the site pin? Photos will no longer be checked for distance.")) save(true); }}>Remove pin</button>}
        </div>
      </div>
    </div>
  );
}
