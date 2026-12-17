"use client";
import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// The project's site pin on an OpenStreetMap map (loaded only in the browser): tap or click to place it; the ring shows the allowed distance.
export default function SitePinMap({ lat, lng, radius, onPick }: { lat: number | null; lng: number | null; radius: number; onPick: (lat: number, lng: number) => void }) {
  const box = useRef<HTMLDivElement>(null); const map = useRef<L.Map | null>(null); const dot = useRef<L.CircleMarker | null>(null); const ring = useRef<L.Circle | null>(null);
  const pick = useRef(onPick); pick.current = onPick;
  useEffect(() => {
    if (!box.current || map.current) return;
    const m = L.map(box.current, { zoomControl: true }).setView(lat !== null && lng !== null ? [lat, lng] : [22.5, 79], lat !== null ? 16 : 5);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
    m.on("click", (e: L.LeafletMouseEvent) => pick.current(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))));
    map.current = m; setTimeout(() => m.invalidateSize(), 150);   // drawn inside a dialog that is still opening
    return () => { m.remove(); map.current = null; dot.current = null; ring.current = null; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const m = map.current; if (!m) return;
    dot.current?.remove(); ring.current?.remove(); dot.current = null; ring.current = null;
    if (lat === null || lng === null) return;
    ring.current = L.circle([lat, lng], { radius, color: "#1e4fa3", weight: 1, fillOpacity: 0.08 }).addTo(m);
    dot.current = L.circleMarker([lat, lng], { radius: 8, color: "#fff", weight: 2, fillColor: "#1e4fa3", fillOpacity: 1 }).addTo(m);
    if (!m.getBounds().contains([lat, lng]) || m.getZoom() < 13) m.setView([lat, lng], Math.max(m.getZoom(), 16));
  }, [lat, lng, radius]);
  return <div ref={box} className="w-full h-64 sm:h-80 rounded-lg border border-slate-200 z-0" />;
}
