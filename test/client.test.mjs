// node --test test/   (after `npm run build`)
// Live public checks: ENCARDATA_LIVE=1; keyed checks also need ENCARDATA_API_KEY.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import {
  Encardata,
  AuthenticationError,
  NotFoundError,
  PlanError,
  RateLimitError,
  CursorExpiredError,
  EncardataError,
  verifySignature,
  parseWebhook,
  signWebhook,
  SignatureError,
} from "../dist/esm/index.js";

const KEY = "ed_test_abc";
const CARS = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, encar_id: String(1001 + i), title: `Kia Sorento ${i + 1}`, price: { krw: 20000000, eur: 14000 + i } }));
const calls = [];
let flaky = 0;
let server;
let base;

function send(res, status, payload, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "X-RateLimit-Remaining": "59", "X-Quota-Remaining": "499", ...headers });
  res.end(JSON.stringify(payload));
}
const err = (res, status, code, headers) => send(res, status, { error: { code, message: code, docs: "https://api.encardata.com/v1/docs" } }, headers);

before(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    let body = "";
    for await (const c of req) body += c;
    calls.push({ method: req.method, path: url.pathname, q: Object.fromEntries(url.searchParams), auth: req.headers.authorization, ua: req.headers["user-agent"], body: body ? JSON.parse(body) : undefined });
    const p = url.pathname.replace(/^\/v1/, "");
    const q = Object.fromEntries(url.searchParams);
    if (p === "/stats") return send(res, 200, { data: { listings_live: 135000 } });
    if (p === "/flaky") return ++flaky < 3 ? err(res, 429, "rate_limited", { "Retry-After": "0" }) : send(res, 200, { data: { ok: true } });
    if (p === "/quota") return err(res, 429, "daily_quota_exceeded", { "Retry-After": "3600" });
    if (p === "/boom") return err(res, 503, "unavailable");
    if (req.headers.authorization !== `Bearer ${KEY}`) return err(res, 401, "invalid_api_key");
    if (p === "/cars") {
      if (q.status === "sold") return err(res, 403, "plan_upgrade_required");
      const page = Number(q.page ?? 1), per = Number(q.per_page ?? 20), tp = Math.ceil(CARS.length / per);
      return send(res, 200, { data: CARS.slice((page - 1) * per, page * per), meta: { page, per_page: per, total: CARS.length, total_pages: tp }, links: { next: page < tp ? "next" : null } });
    }
    if (p.startsWith("/cars/by-vin/")) return send(res, 200, { data: { vin: decodeURIComponent(p.split("/").pop()) } });
    if (p.startsWith("/cars/")) {
      const car = CARS.find((c) => String(c.id) === p.split("/")[2]);
      return car ? send(res, 200, { data: car }) : err(res, 404, "not_found");
    }
    if (p === "/changes") {
      const a = Number(q.after ?? 0);
      if (a === 999) return err(res, 410, "cursor_expired");
      const events = [];
      for (let c = a + 1; c <= Math.min(a + 3, 6); c++) events.push({ cursor: c, type: "car.added", encar_id: String(c) });
      const next = events.length ? events.at(-1).cursor : a;
      return send(res, 200, { data: events, meta: { next_cursor: next, has_more: next < 6 } });
    }
    if (p === "/webhooks" && req.method === "POST") return send(res, 201, { data: { id: 7, url: JSON.parse(body).url, secret: "whsec_x" } });
    return err(res, 404, "not_found");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => server.close());

const client = () => new Encardata({ apiKey: KEY, baseUrl: base });

test("search encodes filters, sends key and UA, records limits", async () => {
  calls.length = 0;
  const c = client();
  const page = await c.searchCars({ q: "sorento", fuel: ["diesel", "hybrid"], accident_free: true, year_to: undefined, per_page: 3 });
  assert.equal(page.data.length, 3);
  const call = calls.at(-1);
  assert.equal(call.auth, `Bearer ${KEY}`);
  assert.equal(call.q.fuel, "diesel,hybrid");
  assert.equal(call.q.accident_free, "true");
  assert.ok(!("year_to" in call.q));
  assert.match(call.ua, /^encardata-js\//);
  assert.equal(c.rateLimit.remaining, "59");
});

test("iterCars walks pages and honours maxItems", async () => {
  const ids = [];
  for await (const car of client().iterCars({ per_page: 3 })) ids.push(car.id);
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7]);
  let n = 0;
  for await (const _ of client().iterCars({ per_page: 3 }, { maxItems: 4 })) n++;
  assert.equal(n, 4);
});

test("detail endpoints unwrap data and escape path segments", async () => {
  assert.equal((await client().getCar(2)).title, "Kia Sorento 2");
  assert.equal((await client().getCarByVin("KNA/12 3")).vin, "KNA/12 3");
});

test("errors map to classes", async () => {
  await assert.rejects(client().getCar(404), (e) => e instanceof NotFoundError && e.status === 404 && e.code === "not_found");
  await assert.rejects(new Encardata({ apiKey: "nope", baseUrl: base }).searchCars(), AuthenticationError);
  await assert.rejects(client().searchCars({ status: "sold" }), PlanError);
  await assert.rejects(client().changes({ after: 999 }), CursorExpiredError);
});

test("no key: public endpoint works without Authorization", async () => {
  calls.length = 0;
  const c = new Encardata({ apiKey: "", baseUrl: base });
  assert.equal((await c.stats()).listings_live, 135000);
  assert.equal(calls.at(-1).auth, undefined);
});

test("retries per-minute 429, not the daily quota", async () => {
  flaky = 0;
  assert.equal((await client().request("GET", "/flaky")).data.ok, true);
  assert.equal(flaky, 3);
  calls.length = 0;
  await assert.rejects(client().request("GET", "/quota"), (e) => e instanceof RateLimitError && e.code === "daily_quota_exceeded" && e.retryAfter === 3600);
  assert.equal(calls.length, 1);
});

test("5xx retried then raised", async () => {
  calls.length = 0;
  await assert.rejects(new Encardata({ apiKey: KEY, baseUrl: base, maxRetries: 1 }).request("GET", "/boom"), EncardataError);
  assert.equal(calls.length, 2);
});

test("network error", async () => {
  await assert.rejects(new Encardata({ apiKey: KEY, baseUrl: "http://127.0.0.1:9/v1", maxRetries: 0 }).stats(), (e) => e.code === "network_error");
});

test("iterChanges follows the cursor", async () => {
  const cursors = [];
  for await (const e of client().iterChanges({ after: 0 })) cursors.push(e.cursor);
  assert.deepEqual(cursors, [1, 2, 3, 4, 5, 6]);
});

test("createWebhook posts JSON and returns the secret", async () => {
  const hook = await client().createWebhook("https://example.com/h", { events: ["car.added"] });
  assert.equal(hook.secret, "whsec_x");
  assert.deepEqual(calls.at(-1).body, { url: "https://example.com/h", events: ["car.added"] });
});

test("webhook signatures: same bytes as the server, reject tampering and stale", async () => {
  const body = '{"type":"car.batch","events":[]}';
  const expected = createHmac("sha256", "k").update("1700000000." + body).digest("hex");
  assert.equal(await signWebhook("k", body, 1700000000), `t=1700000000,v1=${expected}`);
  const h = await signWebhook("s3cret", body);
  assert.equal(await verifySignature("s3cret", body, h), true);
  assert.equal(await verifySignature("s3cret", new TextEncoder().encode(body), h), true);
  assert.equal(await verifySignature("other", body, h), false);
  assert.equal(await verifySignature("s3cret", body + " ", h), false);
  assert.equal(await verifySignature("s3cret", body, await signWebhook("s3cret", body, Math.floor(Date.now() / 1000) - 3600)), false);
  assert.equal(await verifySignature("s3cret", body, "garbage"), false);
  assert.equal(await verifySignature("s3cret", body, null), false);
  assert.equal((await parseWebhook("s3cret", body, h)).type, "car.batch");
  await assert.rejects(parseWebhook("other", body, h), SignatureError);
});

test("CommonJS build loads", () => {
  const require = createRequire(import.meta.url);
  const cjs = require("../dist/cjs/index.js");
  assert.equal(typeof cjs.Encardata, "function");
  assert.equal(typeof cjs.verifySignature, "function");
});

const live = process.env.ENCARDATA_LIVE ? test : test.skip;

live("live: public endpoints and auth errors", async () => {
  const c = new Encardata({ apiKey: "" });
  assert.ok((await c.stats()).listings_live > 1000);
  assert.ok(["operational", "degraded", "down"].includes((await c.status()).status));
  await assert.rejects(c.searchCars({ per_page: 1 }), (e) => e instanceof AuthenticationError && e.code === "missing_api_key");
  await assert.rejects(new Encardata({ apiKey: "ed_live_not_a_real_key" }).searchCars({ per_page: 1 }), (e) => e instanceof AuthenticationError && e.status === 401);
});

(process.env.ENCARDATA_LIVE && process.env.ENCARDATA_API_KEY ? test : test.skip)("live: keyed search and detail", async () => {
  const c = new Encardata();
  const page = await c.searchCars({ per_page: 2 });
  assert.ok(page.data.length);
  assert.equal((await c.getCar(page.data[0].id)).id, page.data[0].id);
  assert.ok((await c.manufacturers()).length);
});
