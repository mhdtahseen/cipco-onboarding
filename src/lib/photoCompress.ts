// Site photos, shrunk in the browser before upload: a phone camera's 3–8 MB picture becomes about 200–450 KB and still reads clearly on a phone or a laptop
// (welds, bolts, drawing numbers on tags). How:
//   1. Decode with the camera's orientation applied (a portrait photo stays upright) and draw it at most 1600 px on the long side, with the browser's
//      high-quality resampling. 1600 px is sharper than any phone screen shows a full photo; beyond it the bytes buy almost nothing.
//   2. Encode as WebP where the browser can (about 25–35% smaller than JPEG at the same look), else JPEG (Safari; target 600 KB instead of 450). Start at quality 0.82 (no visible blocking),
//      and only if the result is still above the target step down to 0.74 and 0.66, then make it smaller (1280 px) as a last resort.
//   3. The camera's hidden details (location, phone model) are not copied. A photo already small enough, or one the browser cannot read, goes as it is.
//   4. With `stamp`, those lines (project, date and time, position) are drawn into the picture's bottom-left corner on a dark band, like a GPS camera app, so they
//      stay with the photo wherever it is shared. A stamped photo is always re-encoded.
export type Compressed = { file: File; before: number; after: number; changed: boolean };
const MAX_SIDE = 1600, FALLBACK_SIDE = 1280, SMALL_ENOUGH = 350 * 1024;
const TARGET = { "image/webp": 450 * 1024, "image/jpeg": 600 * 1024 } as const;   // JPEG (Safari) needs a little more for the same look
const QUALITIES = [0.82, 0.74, 0.66];

let webpOk: boolean | null = null;
function canWebp(): boolean {
  if (webpOk === null) { try { const c = document.createElement("canvas"); c.width = c.height = 1; webpOk = c.toDataURL("image/webp").startsWith("data:image/webp"); } catch { webpOk = false; } }
  return webpOk;
}
const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((res) => c.toBlob(res, type, q));

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* older browsers: through an <img> */ }
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.decoding = "async"; img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
function draw(src: ImageBitmap | HTMLImageElement, maxSide: number, stamp?: string[]): HTMLCanvasElement {
  const w = "naturalWidth" in src ? src.naturalWidth : src.width, h = "naturalHeight" in src ? src.naturalHeight : src.height;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext("2d")!; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(src, 0, 0, c.width, c.height);
  if (stamp?.length) {
    const fs = Math.max(14, Math.round(Math.min(c.width, c.height) * 0.032)), pad = Math.round(fs * 0.6), lh = Math.round(fs * 1.3);
    ctx.font = `600 ${fs}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; ctx.textBaseline = "top";
    const w = Math.min(c.width, Math.max(...stamp.map((l) => ctx.measureText(l).width)) + pad * 2), h = lh * stamp.length + pad * 2 - (lh - fs);
    ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(0, c.height - h, w, h);
    ctx.fillStyle = "#fff"; stamp.forEach((l, i) => ctx.fillText(l, pad, c.height - h + pad + i * lh, c.width - pad * 2));
  }
  return c;
}

export async function compressPhoto(file: File, opts: { stamp?: string[] } = {}): Promise<Compressed> {
  const keep = { file, before: file.size, after: file.size, changed: false };
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return keep;
  let src: ImageBitmap | HTMLImageElement;
  try { src = await decode(file); } catch { return keep; }   // e.g. HEIC on a browser that cannot read it: sent as it is (the 5 MB limit still applies)
  const type = canWebp() ? "image/webp" : "image/jpeg", ext = type === "image/webp" ? "webp" : "jpg";
  let best: Blob | null = null;
  try {
    for (const side of [MAX_SIDE, FALLBACK_SIDE]) {
      const c = draw(src, side, opts.stamp);
      for (const q of QUALITIES) { const b = await toBlob(c, type, q); if (b && b.type === type && (!best || b.size < best.size)) best = b; if (b && b.size <= TARGET[type]) break; }
      if (best && best.size <= TARGET[type]) break;
    }
  } finally { if ("close" in src) src.close(); }
  if (!best) return keep;
  if (!opts.stamp?.length && (best.size >= file.size || (file.size <= SMALL_ENOUGH && file.type === type))) return keep;   // re-encoding would not help
  const name = (file.name.replace(/\.[^.]+$/, "") || "photo") + "." + ext;
  return { file: new File([best], name, { type, lastModified: Date.now() }), before: file.size, after: best.size, changed: true };
}
export const sizeLabel = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
