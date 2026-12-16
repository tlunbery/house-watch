import { it, expect } from "vitest";
import { serveStatic, type StaticMap } from "../src/static";

const files: StaticMap = {
  "/index.html": { type: "text/html; charset=utf-8", body: btoa("<h1>app</h1>") },
  "/assets/index-abc123.js": { type: "text/javascript; charset=utf-8", body: btoa("console.log(1)") },
  "/sw.js": { type: "text/javascript; charset=utf-8", body: btoa("self") },
};

it("serves index.html for / and for unknown app routes", async () => {
  for (const p of ["/", "/house/3", "/whatever"]) {
    const r = serveStatic(files, p)!;
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(await r.text()).toBe("<h1>app</h1>");
  }
});

it("serves hashed assets as immutable and the service worker uncached", async () => {
  const a = serveStatic(files, "/assets/index-abc123.js")!;
  expect(a.headers.get("cache-control")).toContain("immutable");
  expect(await a.text()).toBe("console.log(1)");
  expect(serveStatic(files, "/sw.js")!.headers.get("cache-control")).toBe("no-cache");
});

it("404s a missing file that looks like a file", () => {
  expect(serveStatic(files, "/assets/missing.js")!.status).toBe(404);
});

it("returns null when there is no front end built", () => {
  expect(serveStatic({}, "/")).toBeNull();
});
