import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  publicDir: "public",
  build: { outDir: "../dist/client", emptyOutDir: true, target: "es2020", sourcemap: true },
});
