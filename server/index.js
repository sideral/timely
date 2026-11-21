import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { openDatabase } from "./db.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const distDir = join(root, "dist");
const password = process.env.TIMELY_PASSWORD;
if (!password) {
  console.error("TIMELY_PASSWORD must be set. Refusing to start.");
  process.exit(1);
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

function serveStatic(req, res) {
  if (!["GET", "HEAD"].includes(req.method)) {
    res.writeHead(405).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = resolve(join(distDir, pathname));
  if (file !== distDir && !file.startsWith(distDir + sep)) {
    res.writeHead(404).end();
    return;
  }
  let stats = null;
  try {
    stats = statSync(file);
  } catch {}
  if (!stats?.isFile()) {
    if (pathname.startsWith("/assets/")) {
      res.writeHead(404).end();
      return;
    }
    file = join(distDir, "index.html");
    stats = statSync(file);
  }
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file)] || "application/octet-stream",
    "Content-Length": stats.size,
    "Cache-Control": pathname.startsWith("/assets/")
      ? "private, max-age=31536000, immutable"
      : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") res.end();
  else createReadStream(file).pipe(res);
}

const store = openDatabase(
  resolve(process.env.TIMELY_DB || join(root, "data", "timely.db")),
);
const app = createApp({
  store,
  password,
  secureCookies: process.env.TIMELY_INSECURE_COOKIES !== "true",
});
const server = createServer((req, res) =>
  app(req, res, () => serveStatic(req, res)),
);
const port = Number(process.env.PORT || 3210);
const host = process.env.HOST || "127.0.0.1";
server.listen(port, host, () =>
  console.log(`Timely listening on http://${host}:${port}`),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    server.close(() => {
      store.close();
      process.exit(0);
    }),
  );
