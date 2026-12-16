import { app } from "./app";
import type { Env } from "./env";
import { sendReminders } from "./push";

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sendReminders(env, new Date().toISOString()).then((r) => {
      if (r.sent || r.removed) console.log("reminders", r);
    }));
  },
} satisfies ExportedHandler<Env>;
