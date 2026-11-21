import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { emptyState } from "../src/domain.js";
import { PENDING_KEY, createStore } from "../src/store.js";
import { createApp } from "./app.js";
import { openDatabase } from "./db.js";

const span = {
  id: "a",
  start: "2026-11-20T13:00:00.000Z",
  end: "2026-11-20T14:00:00.000Z",
  project: "Client",
};
const withSpan = {
  ...emptyState(),
  spans: [span],
  projects: [{ value: "Client", color: "blue" }],
  selectedProject: "Client",
};

async function withServer(run, options = {}) {
  const store = openDatabase(":memory:");
  const app = createApp({
    store,
    password: "correct horse",
    secureCookies: false,
    ...options,
  });
  const server = createServer((req, res) =>
    app(req, res, () => res.writeHead(200).end("app shell")),
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, store });
  } finally {
    await new Promise((done) => server.close(done));
    store.close();
  }
}
const login = (base, password = "correct horse") =>
  fetch(`${base}/login`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }),
  });
const cookieFrom = (response) =>
  response.headers.get("set-cookie").split(";")[0];
const put = (base, cookie, revision, state) =>
  fetch(`${base}/api/state`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ revision, state }),
  });

test("database round-trips state and rejects stale revisions", () => {
  const db = openDatabase(":memory:");
  assert.equal(db.read().revision, 0);
  assert.equal(db.write(0, withSpan), 1);
  assert.deepEqual(db.read().state, withSpan);
  assert.throws(() => db.write(0, emptyState()));
  assert.deepEqual(db.read().state, withSpan);
  db.close();
});

test("refuses to run without a password", () => {
  assert.throws(() => createApp({ store: {}, password: "" }));
});

test("everything except login requires a session", () =>
  withServer(async ({ base }) => {
    assert.equal((await fetch(`${base}/api/state`)).status, 401);
    const page = await fetch(`${base}/`, { redirect: "manual" });
    assert.equal(page.status, 303);
    assert.equal(page.headers.get("location"), "/login");
    assert.equal((await login(base, "wrong")).status, 401);
    const ok = await login(base);
    assert.equal(ok.status, 303);
    assert.match(ok.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
    const cookie = cookieFrom(ok);
    assert.equal(
      (await fetch(`${base}/api/state`, { headers: { cookie } })).status,
      200,
    );
    const forged = cookie.replace(/.{4}$/, "AAAA");
    assert.equal(
      (await fetch(`${base}/api/state`, { headers: { cookie: forged } }))
        .status,
      401,
    );
  }));

test("sessions expire", async () => {
  let clock = Date.now();
  await withServer(
    async ({ base }) => {
      const cookie = cookieFrom(await login(base));
      clock += 31 * 24 * 60 * 60 * 1000;
      assert.equal(
        (await fetch(`${base}/api/state`, { headers: { cookie } })).status,
        401,
      );
    },
    { now: () => clock },
  );
});

test("repeated wrong passwords are rate limited", () =>
  withServer(async ({ base }) => {
    for (let i = 0; i < 8; i++) await login(base, "nope");
    assert.equal((await login(base)).status, 429);
  }));

test("API validates writes, detects conflicts and blocks cross-site calls", () =>
  withServer(async ({ base }) => {
    const cookie = cookieFrom(await login(base));
    assert.equal((await put(base, cookie, 0, { version: 9 })).status, 422);
    assert.equal((await put(base, cookie, 0, withSpan)).status, 200);
    const stale = await put(base, cookie, 0, emptyState());
    assert.equal(stale.status, 409);
    assert.deepEqual((await stale.json()).state, withSpan);
    const crossSite = await fetch(`${base}/api/state`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        cookie,
        origin: "https://evil.example",
      },
      body: JSON.stringify({ revision: 1, state: emptyState() }),
    });
    assert.equal(crossSite.status, 403);
  }));

function memoryStorage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}
async function settled(store) {
  for (let i = 0; i < 200; i++) {
    if (["saved", "conflict", "offline"].includes(store.getSnapshot().status))
      return;
    await new Promise((done) => setTimeout(done, 2));
  }
}
function clientFor(base, cookie, storage, extra = {}) {
  return createStore({
    storage,
    setTimer: () => 1,
    onUnauthorized: () => {},
    request: (url, init = {}) =>
      fetch(`${base}${url}`, {
        ...init,
        headers: { ...init.headers, cookie },
      }),
    ...extra,
  });
}

test("export reads server data and restore replaces it atomically", () =>
  withServer(async ({ base, store }) => {
    const cookie = cookieFrom(await login(base));
    store.write(0, { ...withSpan, active: "2026-11-20T15:00:00.000Z" });
    const exported = await fetch(`${base}/api/backup.csv`, {
      headers: { cookie },
    });
    assert.match(exported.headers.get("content-disposition"), /attachment/);
    const csv = await exported.text();
    assert.match(csv, /a,2026-11-20T13:00:00.000Z/);
    assert.equal((await fetch(`${base}/api/backup.csv`)).status, 401);
    const restore = (body) =>
      fetch(`${base}/api/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify(body),
      });
    const replacement =
      "id,start,end,project\nb,2026-11-19T13:00:00.000Z,2026-11-19T14:00:00.000Z,Other";
    const preview = await restore({ csv: replacement, dryRun: true });
    assert.deepEqual(await preview.json(), { count: 1, removed: 1, added: 1 });
    assert.equal(store.read().state.spans[0].id, "a");
    assert.equal((await restore({ csv: "id,start,end\nx,no,no" })).status, 422);
    assert.equal(store.read().state.spans[0].id, "a");
    assert.equal((await restore({ csv: replacement })).status, 200);
    const saved = store.read().state;
    assert.deepEqual(saved.spans.map((item) => item.id), ["b"]);
    assert.equal(saved.active, null);
    assert.ok(saved.projects.some((item) => item.value === "Other"));
  }));

test("browser data is not imported into the server", () =>
  withServer(async ({ base, store }) => {
    const cookie = cookieFrom(await login(base));
    const client = clientFor(
      base,
      cookie,
      memoryStorage({ "timely.v1": JSON.stringify(withSpan) }),
    );
    await client.start();
    await settled(client);
    assert.equal(store.read().revision, 0);
  }));

test("offline edits survive a reload and sync afterwards", () =>
  withServer(async ({ base, store }) => {
    const cookie = cookieFrom(await login(base));
    const storage = memoryStorage();
    let online = true;
    const live = (url, init = {}) =>
      online
        ? fetch(`${base}${url}`, {
            ...init,
            headers: { ...init.headers, cookie },
          })
        : Promise.reject(new TypeError("offline"));
    const first = clientFor(base, cookie, storage, { request: live });
    await first.start();
    online = false;
    first.commit(withSpan);
    await settled(first);
    assert.equal(first.getSnapshot().status, "offline");
    assert.equal(store.read().revision, 0);
    online = true;
    const second = clientFor(base, cookie, storage, { request: live });
    await second.start();
    await settled(second);
    assert.deepEqual(store.read().state, withSpan);
    assert.equal(storage.getItem(PENDING_KEY), null);
  }));

test("a conflict keeps both copies until one is chosen", () =>
  withServer(async ({ base, store }) => {
    const cookie = cookieFrom(await login(base));
    const client = clientFor(base, cookie, memoryStorage());
    await client.start();
    store.write(0, { ...emptyState(), active: "2026-11-20T15:00:00.000Z" });
    client.commit(withSpan);
    await settled(client);
    assert.ok(client.getSnapshot().conflict);
    assert.throws(() => client.commit(emptyState()));
    assert.equal(store.read().state.spans.length, 0);
    client.resolveConflict("local");
    await settled(client);
    assert.deepEqual(store.read().state, withSpan);
  }));
