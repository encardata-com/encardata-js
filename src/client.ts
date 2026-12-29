import { EncardataError, RateLimitError, errorFor } from "./errors.js";
import type {
  CarDetail,
  CarFilters,
  CarSummary,
  ChangeEvent,
  ChangePage,
  ChangeQuery,
  Dump,
  Named,
  Page,
  RateLimit,
  Stats,
  Webhook,
  ChangeType,
} from "./types.js";

export const VERSION = "0.1.0";
export const DEFAULT_BASE_URL = "https://api.encardata.com/v1";

export interface EncardataOptions {
  /** Your key (`ed_live_...`). Defaults to `process.env.ENCARDATA_API_KEY` on servers. */
  apiKey?: string;
  baseUrl?: string;
  /** Per-request timeout in ms. Default 30000. */
  timeout?: number;
  /** Retries for network errors, 5xx and per-minute 429s. Default 2. */
  maxRetries?: number;
  /** Custom fetch (tests, proxies). Defaults to the global fetch. */
  fetch?: typeof fetch;
  userAgent?: string;
}

type Query = Record<string, unknown>;

function env(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name];
}

function toQuery(params?: Query): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === null) continue;
    qs.set(k, Array.isArray(v) ? v.join(",") : typeof v === "boolean" ? (v ? "true" : "false") : String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : "";
}

const seg = (v: string | number) => encodeURIComponent(String(v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt: number) => Math.min(500 * 2 ** (attempt - 1) + Math.random() * 250, 10_000);

/**
 * Encar.com used-car listings as JSON, from https://encardata.com.
 *
 * ```ts
 * const client = new Encardata({ apiKey: process.env.ENCARDATA_API_KEY });
 * const page = await client.searchCars({ q: "sorento", year_from: 2020, per_page: 5 });
 * ```
 *
 * Paged endpoints return `{ data, meta, links }`; single resources and
 * dictionaries return the unwrapped `data`. `iterCars()` and friends walk
 * every page.
 */
export class Encardata {
  readonly apiKey?: string;
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;
  /** Rate-limit headers of the last response. */
  rateLimit: RateLimit = { limit: null, remaining: null, quotaLimit: null, quotaRemaining: null, quotaReset: null };
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;

  constructor(options: EncardataOptions | string = {}) {
    const o = typeof options === "string" ? { apiKey: options } : options;
    this.apiKey = o.apiKey ?? env("ENCARDATA_API_KEY");
    this.baseUrl = (o.baseUrl ?? env("ENCARDATA_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = o.timeout ?? 30_000;
    this.maxRetries = Math.max(0, o.maxRetries ?? 2);
    const f = o.fetch ?? globalThis.fetch;
    if (!f) throw new Error("No fetch available: use Node 18+ or pass options.fetch");
    this.fetchImpl = f.bind(globalThis);
    this.userAgent = o.userAgent ?? `encardata-js/${VERSION}`;
  }

  // ------------------------------------------------------------------ core

  /** Send one request and return the decoded JSON. */
  async request<T = unknown>(method: string, path: string, params?: Query, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}/${path.replace(/^\/+/, "")}${toQuery(params)}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (typeof (globalThis as { document?: unknown }).document === "undefined") {
      headers["User-Agent"] = this.userAgent; // not settable in browsers
    }
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeout);
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: ctrl.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        if (attempt < this.maxRetries) {
          await sleep(backoff(attempt + 1));
          continue;
        }
        throw new EncardataError(`network error: ${(e as Error).message ?? e}`, { code: "network_error" });
      }
      clearTimeout(timer);
      this.rememberLimits(res.headers);
      const text = await res.text();
      let payload: unknown = undefined;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          payload = text;
        }
      }
      if (res.ok) return payload as T;

      const ra = res.headers.get("Retry-After");
      const retryAfter = ra !== null && ra !== "" && !Number.isNaN(Number(ra)) ? Number(ra) : undefined;
      const err = errorFor(res.status, payload, retryAfter);
      const retryable = res.status >= 500 || (err instanceof RateLimitError && err.code !== "daily_quota_exceeded");
      if (retryable && attempt < this.maxRetries) {
        await sleep(Math.min(retryAfter !== undefined ? retryAfter * 1000 : backoff(attempt + 1), 60_000));
        continue;
      }
      throw err;
    }
  }

  private rememberLimits(h: Headers): void {
    this.rateLimit = {
      limit: h.get("X-RateLimit-Limit"),
      remaining: h.get("X-RateLimit-Remaining"),
      quotaLimit: h.get("X-Quota-Limit"),
      quotaRemaining: h.get("X-Quota-Remaining"),
      quotaReset: h.get("X-Quota-Reset"),
    };
  }

  private async data<T>(path: string, params?: Query): Promise<T> {
    const payload = await this.request<{ data?: T }>("GET", path, params);
    return (payload && typeof payload === "object" && "data" in payload ? payload.data : payload) as T;
  }

  private async *pages<T>(path: string, params: Query, maxItems?: number): AsyncGenerator<T> {
    let page = Number(params.page ?? 1);
    let seen = 0;
    for (;;) {
      const res = await this.request<Page<T>>("GET", path, { ...params, page });
      const items = res.data ?? [];
      for (const item of items) {
        yield item;
        if (maxItems !== undefined && ++seen >= maxItems) return;
      }
      const totalPages = res.meta?.total_pages;
      if (!items.length || !res.links?.next || (totalPages !== undefined && page >= totalPages)) return;
      page++;
    }
  }

  // ------------------------------------------------------------------ cars

  /** `GET /cars`: one page of listings. */
  searchCars(filters: CarFilters = {}): Promise<Page<CarSummary>> {
    return this.request("GET", "/cars", filters as Query);
  }

  /** Every car matching `filters`, page after page. */
  iterCars(filters: CarFilters = {}, opts: { maxItems?: number } = {}): AsyncGenerator<CarSummary> {
    return this.pages<CarSummary>("/cars", { per_page: 100, ...filters }, opts.maxItems);
  }

  /** `GET /cars/{id}`: options, inspection, insurance history, all photos. */
  getCar(id: number | string): Promise<CarDetail> {
    return this.data(`/cars/${seg(id)}`);
  }

  getCarByEncarId(encarId: number | string): Promise<CarDetail> {
    return this.data(`/cars/by-encar-id/${seg(encarId)}`);
  }

  getCarByVin(vin: string): Promise<CarDetail> {
    return this.data(`/cars/by-vin/${seg(vin)}`);
  }

  // ----------------------------------------------------------- inspections

  inspections(filters: { page?: number; per_page?: number; manufacturer_id?: number; model_id?: number; inspected_after?: string } = {}): Promise<Page<CarSummary>> {
    return this.request("GET", "/inspections", filters);
  }

  iterInspections(filters: { manufacturer_id?: number; model_id?: number; inspected_after?: string } = {}, opts: { maxItems?: number } = {}): AsyncGenerator<CarSummary> {
    return this.pages<CarSummary>("/inspections", { per_page: 100, ...filters }, opts.maxItems);
  }

  getInspection(carId: number | string): Promise<Record<string, unknown>> {
    return this.data(`/cars/${seg(carId)}/inspection`);
  }

  // --------------------------------------------------------------- catalog

  manufacturers(): Promise<(Named & { cars_live: number })[]> {
    return this.data("/manufacturers");
  }

  models(manufacturerId: number): Promise<(Named & { manufacturer_id: number; cars_live: number })[]> {
    return this.data("/models", { manufacturer_id: manufacturerId });
  }

  generations(modelId: number): Promise<(Named & { model_id: number; from_year: number | null; to_year: number | null; cars_live: number })[]> {
    return this.data("/generations", { model_id: modelId });
  }

  options(): Promise<unknown> {
    return this.data("/options");
  }

  vocabulary(): Promise<unknown> {
    return this.data("/vocabulary");
  }

  // ------------------------------------------------------- changes (Pro+)

  /** `GET /changes`: start with `since` or `after: 0`, then pass `meta.next_cursor`. */
  changes(query: ChangeQuery = {}): Promise<ChangePage> {
    return this.request("GET", "/changes", query as Query);
  }

  /**
   * Yield change events in order. With `follow: true` it keeps polling every
   * `pollInterval` ms. Persist `event.cursor` and pass it as `after` on restart.
   */
  async *iterChanges(
    query: Omit<ChangeQuery, "limit"> = {},
    opts: { follow?: boolean; pollInterval?: number; signal?: AbortSignal } = {},
  ): AsyncGenerator<ChangeEvent> {
    let cursor = query.after;
    let first = true;
    while (!opts.signal?.aborted) {
      const page = await this.changes({
        ...query,
        after: cursor,
        since: first && cursor === undefined ? query.since : undefined,
        limit: 500,
      });
      first = false;
      for (const e of page.data ?? []) yield e;
      if (page.meta?.next_cursor !== undefined && page.meta?.next_cursor !== null) cursor = page.meta.next_cursor;
      if (page.meta?.has_more) continue;
      if (!opts.follow) return;
      await sleep(opts.pollInterval ?? 60_000);
    }
  }

  // ------------------------------------------------------- dumps (Enterprise)

  dumps(): Promise<Dump[]> {
    return this.data("/dumps");
  }

  /** Raw `Response` of one dump file (gzipped jsonl or csv); stream `res.body` to disk. */
  async downloadDump(name: string): Promise<Response> {
    const headers: Record<string, string> = {};
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const res = await this.fetchImpl(`${this.baseUrl}/dumps/${seg(name)}`, { headers });
    if (!res.ok) {
      let payload: unknown;
      try {
        payload = await res.json();
      } catch {
        payload = undefined;
      }
      throw errorFor(res.status, payload);
    }
    return res;
  }

  // ----------------------------------------------------- webhooks (Pro+)

  listWebhooks(): Promise<Webhook[]> {
    return this.data("/webhooks");
  }

  /** The returned `secret` is shown only once: store it. */
  async createWebhook(url: string, opts: { events?: ChangeType[]; start?: "now" | "beginning" } = {}): Promise<Webhook & { secret?: string; secret_note?: string }> {
    const res = await this.request<{ data: Webhook & { secret?: string } }>("POST", "/webhooks", undefined, { url, ...opts });
    return res.data;
  }

  deleteWebhook(id: number | string): Promise<unknown> {
    return this.request("DELETE", `/webhooks/${seg(id)}`);
  }

  enableWebhook(id: number | string): Promise<unknown> {
    return this.request("POST", `/webhooks/${seg(id)}/enable`);
  }

  testWebhook(id: number | string): Promise<unknown> {
    return this.request("POST", `/webhooks/${seg(id)}/test`);
  }

  webhookDeliveries(id: number | string): Promise<Record<string, unknown>[]> {
    return this.data(`/webhooks/${seg(id)}/deliveries`);
  }

  // ---------------------------------------------------------------- account

  /** Your plan, limits and usage. */
  me(): Promise<Record<string, unknown>> {
    return this.data("/me");
  }

  /** Live dataset numbers (no key needed). */
  stats(): Promise<Stats> {
    return this.data("/stats");
  }

  /** Crawl, change feed, API and webhook status (no key needed). */
  status(): Promise<{ status: string; components: Record<string, unknown>[]; generated_at: string }> {
    return this.data("/status");
  }

  /** Price list (no key needed). */
  plans(): Promise<unknown> {
    return this.data("/billing/plans");
  }
}
