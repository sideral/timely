import { resolve } from "node:path";
import { defineConfig, loadEnv } from "vite";
import { createApp } from "./server/app.js";
import { openDatabase } from "./server/db.js";

// Runs the real auth and API inside Vite, so dev matches production.
function timelyServer(env) {
  const mount = (server) => {
    if (!env.TIMELY_PASSWORD)
      throw new Error(
        "Set TIMELY_PASSWORD in .env.local (see .env.example) to run Timely.",
      );
    const store = openDatabase(
      resolve(env.TIMELY_DB || "data/timely.dev.db"),
    );
    server.middlewares.use(
      createApp({
        store,
        password: env.TIMELY_PASSWORD,
        secureCookies: false,
      }),
    );
    server.httpServer?.once("close", () => store.close());
  };
  return {
    name: "timely-server",
    configureServer: mount,
    configurePreviewServer: mount,
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [timelyServer(loadEnv(mode, process.cwd(), "TIMELY_"))],
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        if (
          warning.code === "MODULE_LEVEL_DIRECTIVE" &&
          warning.message.includes("use client")
        )
          return;
        // Mantine's recurrence adapter probes both rrule export shapes. Named exports are present.
        if (
          warning.code === "MISSING_EXPORT" &&
          warning.id?.includes("expand-recurring-events") &&
          warning.message.includes("default")
        )
          return;
        warn(warning);
      },
      output: {
        manualChunks(id) {
          if (id.includes("/@mantine/schedule/") || id.includes("/rrule/"))
            return "schedule";
          if (id.includes("/node_modules/")) return "vendor";
        },
      },
    },
  },
}));
