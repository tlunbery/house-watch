// Prints a fresh VAPID key pair for web push. Run: node scripts/gen-vapid.mjs
// Then: npx wrangler secret put VAPID_PUBLIC_KEY   (and VAPID_PRIVATE_KEY)
const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const pub = Buffer.from(await crypto.subtle.exportKey("raw", k.publicKey)).toString("base64url");
const { d } = await crypto.subtle.exportKey("jwk", k.privateKey);
console.log(`VAPID_PUBLIC_KEY=${pub}\nVAPID_PRIVATE_KEY=${d}`);
