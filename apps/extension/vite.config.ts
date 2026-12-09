import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  envDir: "../..",
  base: "",
  plugins: [react(), tailwindcss()],
  worker: { format: "es" },
  optimizeDeps: {
    exclude: ["@relate/relate-wasm"],
  },
  resolve: {
    // MV3 forbids remotely hosted code; the web-extension Auth build doesn't load gapi/reCAPTCHA scripts.
    alias: [{ find: /^firebase\/auth$/, replacement: "firebase/auth/web-extension" }],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
    modulePreload: false,
    rollupOptions: {
      input: {
        sidepanel: resolve(import.meta.dirname, "sidepanel.html"),
        background: resolve(import.meta.dirname, "src/background.ts"),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
      },
    },
  },
});
