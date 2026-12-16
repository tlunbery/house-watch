import { Hono } from "hono";
import type { AppEnv } from "./env";
import { HTTPException } from "hono/http-exception";
import auth, { requireSession } from "./auth";
import houses from "./routes/houses";
import settings from "./routes/settings";
import entries from "./routes/entries";
import tasks from "./routes/tasks";
import push from "./push";

export const app = new Hono<AppEnv>();

app.use("/api/*", requireSession);
app.route("/api", auth);
app.route("/api/houses", houses);
app.route("/api/settings", settings);
app.route("/api", entries);
app.route("/api", tasks);
app.route("/api/push", push);

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "not_found" }, 404) : c.env.ASSETS.fetch(c.req.raw)));
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});
