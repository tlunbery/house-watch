import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
// @ts-ignore plain JS helper
import { embedAssets } from "./scripts/embed-assets.mjs";

/** Fresh VAPID key pair (base64url public point + private scalar) so push tests encrypt for real. */
async function testVapid() {
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", k.privateKey);
  return { publicKey: Buffer.from(raw).toString("base64url"), privateKey: jwk.d! };
}

export default defineConfig(async () => {
  embedAssets(); // the Worker imports the generated file
  const migrations = await readD1Migrations("./migrations");
  const vapid = await testVapid();
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_MODE: "1",
            APP_PASSWORD: "test-pass",
            SESSION_SECRET: "test-secret",
            VAPID_SUBJECT: "mailto:test@example.com",
            VAPID_PUBLIC_KEY: vapid.publicKey,
            VAPID_PRIVATE_KEY: vapid.privateKey,
          },
        },
      }),
    ],
    test: { setupFiles: ["./test/setup.ts"], include: ["test/**/*.test.ts"] },
  };
});
