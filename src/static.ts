// Serves the built front end from files embedded in the Worker (see scripts/embed-assets.mjs).
export type StaticMap = Record<string, { type: string; body: string /* base64 */ }>;

function decode(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Response for a non-API path, or null if no front end was embedded. */
export function serveStatic(files: StaticMap, path: string): Response | null {
  const index = files["/index.html"];
  if (!index) return null;
  const file = path === "/" ? index : files[path];
  if (file) {
    const immutable = path.startsWith("/assets/");
    return new Response(decode(file.body), {
      headers: { "content-type": file.type, "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" },
    });
  }
  // Paths with a file extension are real files that don't exist; everything else is an app route.
  if (/\.[a-z0-9]+$/i.test(path)) return new Response("Not found", { status: 404 });
  return new Response(decode(index.body), { headers: { "content-type": index.type, "cache-control": "no-cache" } });
}
