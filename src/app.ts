import { Hono } from "hono";
import type { AppEnv } from "./env";
import auth, { requireSession } from "./auth";

export const app = new Hono<AppEnv>();

app.use("/api/*", requireSession);
app.route("/api", auth);

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "not_found" }, 404) : c.env.ASSETS.fetch(c.req.raw)));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});
