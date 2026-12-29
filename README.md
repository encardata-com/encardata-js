# encardata: Encar API for JavaScript and TypeScript

[![npm](https://img.shields.io/npm/v/encardata.svg)](https://www.npmjs.com/package/encardata)
[![types](https://img.shields.io/npm/types/encardata.svg)](https://www.npmjs.com/package/encardata)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The JavaScript and TypeScript client for **[encardata.com](https://encardata.com/encar-api)**, an independent **Encar API** that is not affiliated with Encar. It gives you the used cars listed on **Encar.com**, Korea's largest used-car marketplace, as clean English JSON. Each listing has:

- prices in KRW and EUR
- full-resolution photos
- options
- the Encar performance inspection and the insurance accident history
- VIN, seller and sold date

New and changed listings are picked up every few minutes.

- Zero dependencies. It uses `fetch` and Web Crypto.
- Works on Node 18+, Bun, Deno, Cloudflare Workers, Vercel and Netlify edge.
- ESM and CommonJS, with full TypeScript types for every field and filter.

```bash
npm install encardata
```

## Quick start

Get a free key at **[encardata.com/account/register](https://encardata.com/account/register)**. There's no card, and the key is shown at once.

```ts
import { Encardata } from "encardata";

const client = new Encardata({ apiKey: process.env.ENCARDATA_API_KEY });

const page = await client.searchCars({
  q: "sorento",
  year_from: 2020,
  fuel: "diesel",
  accident_free: true,
  sort: "price_asc",
  per_page: 10,
});

for (const car of page.data) {
  console.log(car.year, car.title, car.mileage_km, "km", car.price.eur, "EUR");
}
console.log(page.meta.total, "matching cars");
```

CommonJS:

```js
const { Encardata } = require("encardata");
```

Some endpoints work without a key: `await new Encardata().stats()` returns live listings, new and sold today, and the KRW-EUR rate.

> Keep your key on the server. Call the API from your backend or an edge function, not from browser code.

## What you can do

| Task | Method | Endpoint |
|---|---|---|
| Search listings (20+ typed filters, 9 sort orders) | `searchCars(filters)`, `iterCars(filters)` | `GET /cars` |
| Full detail: options, inspection, insurance history | `getCar(id)` | `GET /cars/{id}` |
| Look up by Encar listing id or VIN | `getCarByEncarId(id)`, `getCarByVin(vin)` | `GET /cars/by-encar-id/{id}`, `/cars/by-vin/{vin}` |
| Cars inspected on site | `inspections()`, `getInspection(id)` | `GET /inspections` |
| Manufacturers, models and generations with live counts | `manufacturers()`, `models(id)`, `generations(id)` | `GET /manufacturers` ... |
| Option codes and filter values | `options()`, `vocabulary()` | `GET /options`, `/vocabulary` |
| Added, changed and sold cars (Pro) | `changes()`, `iterChanges(q, { follow: true })` | `GET /changes` |
| Signed webhooks (Pro) | `createWebhook(url)`, `verifySignature()` | `POST /webhooks` |
| Nightly full-catalog dumps (Enterprise) | `dumps()`, `downloadDump(name)` | `GET /dumps` |
| Plan, limits and usage | `me()` | `GET /me` |

### Walk every result

```ts
const kia = (await client.manufacturers()).find((m) => m.name === "Kia")!;
for await (const car of client.iterCars({ manufacturer_id: kia.id, year_from: 2021 }, { maxItems: 1000 })) {
  await save(car);
}
```

### Keep a mirror in sync (Pro)

```ts
for await (const event of client.iterChanges({ after: await loadCursor(), only_catalog: true }, { follow: true })) {
  if (event.type === "car.removed") await markSold(event.encar_id);
  else await upsert(event.car!);
  await saveCursor(event.cursor);
}
```

### Receive webhooks (Pro)

This uses Web Crypto, so the same code runs in Node, Workers and Next.js route handlers:

```ts
import { parseWebhook, SignatureError } from "encardata";

export async function POST(request: Request) {
  const raw = await request.text(); // raw body, before JSON parsing
  try {
    const batch = await parseWebhook(process.env.ENCARDATA_WEBHOOK_SECRET!, raw, request.headers.get("X-Encardata-Signature"));
    for (const event of batch.events) await handle(event);
    return new Response(null, { status: 204 });
  } catch (e) {
    if (e instanceof SignatureError) return new Response("bad signature", { status: 400 });
    throw e;
  }
}
```

## Errors and limits

Every API error is an `EncardataError` with `code`, `status`, `message` and `docs`. The subclasses are:

- `AuthenticationError`
- `PlanError`
- `RateLimitError`, with `retryAfter` in seconds
- `NotFoundError`
- `ValidationError`
- `CursorExpiredError`

Per-minute `429`s and `5xx`s are retried automatically (`maxRetries`, default 2). A daily quota error is thrown at once. After each call, `client.rateLimit` holds the `X-RateLimit-*` and `X-Quota-*` headers.

## Plans

| Plan | Price | Requests | What you get |
|---|---|---|---|
| Free | €0 | 500 / day | catalog (listings 7+ days old, attribution required) |
| Starter | €29 / month | 20,000 / day | + photos, options |
| Pro | €79 / month | 150,000 / day | + history, sold cars, change feed, webhooks |
| Enterprise | €149 / month | 1,000,000 / day | + nightly dumps, inspected cars |

See the current prices at [encardata.com/pricing](https://encardata.com/pricing).

## Links

- Encar API overview: https://encardata.com/encar-api
- Guide and recipes for this client: https://encar.dev/javascript/
- Interactive docs: https://api.encardata.com/v1/docs
- OpenAPI spec: https://api.encardata.com/v1/openapi.json
- Python client: https://github.com/encardata-com/encardata-python (`pip install encardata`)
- Service status: https://encardata.com/status

encardata.com is an independent service and is not affiliated with Encar.com or SK Encar.
