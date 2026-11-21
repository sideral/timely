import {
  createHash,
  createHmac,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  dateKey,
  exportBackup,
  parseBackup,
  planRestore,
  validateState,
} from "../src/domain.js";
import { RevisionConflict } from "./db.js";

const SESSION_SECONDS = 60 * 60 * 24 * 30;
const COOKIE = "timely_session";
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const MAX_LOGIN_BYTES = 4096;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 8;
const MAX_TRACKED_CLIENTS = 1000;

const sha256 = (value) => createHash("sha256").update(value).digest();
const safeEqual = (a, b) => a.length === b.length && timingSafeEqual(a, b);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "Request is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function redirect(res, location, cookie) {
  res.writeHead(303, {
    Location: location,
    "Cache-Control": "no-store",
    ...(cookie ? { "Set-Cookie": cookie } : {}),
  });
  res.end();
}

function loginPage(res, { failed = false, limited = false } = {}) {
  const message = limited
    ? "Too many attempts. Try again in a few minutes."
    : failed
      ? "That password is not correct."
      : "";
  res.writeHead(limited ? 429 : failed ? 401 : 200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#111315">
<title>Sign in · Timely</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
:root{color-scheme:dark;font-family:ui-sans-serif,system-ui,sans-serif}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#111315;color:#e7e9e7;
padding:max(24px,env(safe-area-inset-top)) max(24px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(24px,env(safe-area-inset-left))}
form{width:min(100%,340px);display:grid;gap:14px}
h1{margin:0 0 6px;font-size:24px;font-weight:500}
label{font-size:14px;color:#a9b3ac}
input[type=password]{width:100%;height:48px;margin-top:6px;padding:0 14px;font-size:16px;color:inherit;background:#181c19;border:1px solid #2b302e;border-radius:8px}
input:focus{outline:2px solid #6b8d75;outline-offset:1px}
button{height:48px;font-size:16px;font-weight:500;color:#16241c;background:#b9d5c1;border:0;border-radius:8px}
.hidden{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}
p{margin:0;font-size:14px;color:#f0a9a0}
</style>
</head>
<body>
<form method="post" action="/login">
<h1>Timely</h1>
<input class="hidden" type="text" name="username" value="timely" autocomplete="username" tabindex="-1" aria-hidden="true" readonly>
<label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label>
${message ? `<p role="alert">${message}</p>` : ""}
<button type="submit">Sign in</button>
</form>
</body>
</html>`);
}

function createLimiter(now) {
  const clients = new Map();
  const current = (key) => {
    const entry = clients.get(key);
    if (entry && entry.resetAt <= now()) {
      clients.delete(key);
      return null;
    }
    return entry ?? null;
  };
  return {
    blocked: (key) => (current(key)?.count ?? 0) >= MAX_LOGIN_FAILURES,
    fail(key) {
      const entry = current(key);
      if (entry) {
        entry.count += 1;
        return;
      }
      if (clients.size >= MAX_TRACKED_CLIENTS)
        clients.delete(clients.keys().next().value);
      clients.set(key, { count: 1, resetAt: now() + LOGIN_WINDOW_MS });
    },
    clear: (key) => clients.delete(key),
  };
}

export function createApp({
  store,
  password,
  secureCookies = true,
  now = Date.now,
}) {
  if (!password) throw new Error("TIMELY_PASSWORD must be set.");
  const passwordHash = sha256(password);
  // Derived from the password, so changing it signs out every device.
  const sessionKey = scryptSync(password, "timely-session-v1", 32);
  const limiter = createLimiter(now);
  const cookieFlags = `Path=/; HttpOnly; SameSite=Strict${secureCookies ? "; Secure" : ""}`;

  const sign = (expires) =>
    createHmac("sha256", sessionKey).update(String(expires)).digest();
  const issueCookie = () => {
    const expires = Math.floor(now() / 1000) + SESSION_SECONDS;
    return `${COOKIE}=${expires}.${sign(expires).toString("base64url")}; Max-Age=${SESSION_SECONDS}; ${cookieFlags}`;
  };
  const clearCookie = () => `${COOKIE}=; Max-Age=0; ${cookieFlags}`;

  function isAuthenticated(req) {
    const token = (req.headers.cookie || "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
    const match = token?.match(/^(\d{1,12})\.([\w-]{43})$/);
    if (!match) return false;
    const expires = Number(match[1]);
    return (
      expires > now() / 1000 &&
      safeEqual(Buffer.from(match[2], "base64url"), sign(expires))
    );
  }

  // Browsers send Origin on cross-site writes. Reject any that do not match.
  function assertSameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    let host = null;
    try {
      host = new URL(origin).host;
    } catch {}
    if (host !== req.headers.host)
      throw new HttpError(403, "Cross-site request rejected.");
  }

  async function login(req, res) {
    const client = String(
      req.headers["x-real-ip"] || req.socket.remoteAddress || "unknown",
    );
    if (limiter.blocked(client)) return loginPage(res, { limited: true });
    const body = await readBody(req, MAX_LOGIN_BYTES);
    const attempt = new URLSearchParams(body).get("password") || "";
    if (!safeEqual(sha256(attempt), passwordHash)) {
      limiter.fail(client);
      return loginPage(res, { failed: true });
    }
    limiter.clear(client);
    redirect(res, "/", issueCookie());
  }

  async function readJson(req) {
    if (!req.headers["content-type"]?.startsWith("application/json"))
      throw new HttpError(415, "Expected JSON.");
    try {
      return JSON.parse(await readBody(req, MAX_BODY_BYTES));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, "Invalid JSON.");
    }
  }

  function sendBackup(res) {
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="timely-backup-${dateKey(now())}.csv"`,
      "Cache-Control": "no-store",
    });
    res.end(exportBackup(store.read().state.spans));
  }

  async function restoreBackup(req, res) {
    const { csv, range = null, dryRun = false } = (await readJson(req)) ?? {};
    if (typeof csv !== "string") throw new HttpError(400, "A CSV is required.");
    if (range !== null && (!Array.isArray(range) || range.length !== 2))
      throw new HttpError(422, "Choose a valid restore range.");
    const current = store.read();
    let plan, next;
    try {
      const spans = parseBackup(csv);
      plan = planRestore(current.state.spans, spans, range);
      plan.count = spans.length;
      next = validateState({ ...current.state, spans: plan.spans, active: null });
    } catch (error) {
      throw new HttpError(422, error.message);
    }
    const summary = {
      count: plan.count,
      removed: plan.removed,
      added: plan.added,
    };
    if (dryRun) return sendJson(res, 200, summary);
    const revision = store.write(current.revision, next);
    sendJson(res, 200, { ...summary, revision, state: next });
  }

  async function saveState(req, res) {
    const body = await readJson(req);
    if (!Number.isInteger(body?.revision))
      throw new HttpError(400, "A revision is required.");
    let state;
    try {
      state = validateState(body.state);
    } catch (error) {
      throw new HttpError(422, error.message);
    }
    try {
      sendJson(res, 200, { revision: store.write(body.revision, state) });
    } catch (error) {
      if (error instanceof RevisionConflict)
        return sendJson(res, 409, store.read());
      throw error;
    }
  }

  async function route(req, res, next) {
    const { pathname } = new URL(req.url, "http://timely.local");
    const { method } = req;
    if (pathname === "/healthz" && method === "GET")
      return sendJson(res, 200, { ok: true });
    if (!["GET", "HEAD"].includes(method)) assertSameOrigin(req);
    const authenticated = isAuthenticated(req);

    if (pathname === "/login") {
      if (method === "POST") return login(req, res);
      if (method === "GET")
        return authenticated ? redirect(res, "/") : loginPage(res);
      throw new HttpError(405, "Method not allowed.");
    }
    if (pathname === "/logout" && method === "POST")
      return redirect(res, "/login", clearCookie());
    if (pathname === "/favicon.svg") return next();
    if (!authenticated) {
      if (pathname.startsWith("/api/"))
        return sendJson(res, 401, { error: "Sign in required." });
      return redirect(res, "/login");
    }
    if (pathname === "/api/state") {
      if (method === "GET") return sendJson(res, 200, store.read());
      if (method === "PUT") return saveState(req, res);
      throw new HttpError(405, "Method not allowed.");
    }
    if (pathname === "/api/backup.csv" && method === "GET")
      return sendBackup(res);
    if (pathname === "/api/restore" && method === "POST")
      return restoreBackup(req, res);
    if (pathname.startsWith("/api/"))
      return sendJson(res, 404, { error: "Not found." });
    return next();
  }

  return (req, res, next) => {
    route(req, res, next).catch((error) => {
      const status = error.status || 500;
      if (status === 500) console.error(error);
      if (res.headersSent) return res.destroy();
      sendJson(res, status, {
        error: status === 500 ? "Server error." : error.message,
      });
    });
  };
}
