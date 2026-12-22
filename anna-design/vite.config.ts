import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The erase service (see ../../../anna-inpaint-service) is reached through a
// same-origin path instead of its own origin. That matters because the host's
// CSP only lets the page execute its own scripts and does not list the
// service's host/port: a same-origin request is covered by `connect-src 'self'`,
// so no manifest or CSP change is ever needed.
//
// Dev only: proxy `/inpaint-api/*` to the service. Override the target with
// `INPAINT_DEV_TARGET` in a .env.local file (e.g. when it runs on another box).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "INPAINT_");
  return {
    base: "./",
    plugins: [react()],
    publicDir: "public",
    server: {
      proxy: {
        "/inpaint-api": {
          target: env.INPAINT_DEV_TARGET || "http://127.0.0.1:8080",
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/inpaint-api/, ""),
        },
      },
    },
    build: {
      outDir: "bundle",
      emptyOutDir: true,
    },
  };
});
