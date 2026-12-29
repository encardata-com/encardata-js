/** Shapes returned by https://api.encardata.com/v1 (see /v1/openapi.json). */

export type Fuel =
  | "diesel" | "electric" | "hybrid" | "gasoline" | "gas" | "flexible" | "hydrogen"
  | "hybrid_gasoline" | "hybrid_diesel" | "lpg" | "cng" | "gasoline_lpg" | "gasoline_cng";
export type Transmission = "automatic" | "manual" | "cvt" | "semi_automatic";
export type Drive = "rear" | "front" | "all";
export type BodyType =
  | "sedan" | "wagon" | "coupe" | "pickup" | "suv" | "cabrio" | "van" | "moto" | "furgon" | "combi"
  | "hatchback" | "roadster" | "limousine" | "truck" | "bike" | "sport_bike" | "roadster_bike"
  | "industrial" | "bus" | "liftback" | "enduro_bike" | "hearse" | "fire_truck" | "garbage"
  | "trailer" | "tandem" | "sport_car" | "other";
export type Color =
  | "silver" | "purple" | "orange" | "green" | "red" | "gold" | "charcoal" | "brown" | "grey"
  | "turquoise" | "blue" | "bronze" | "white" | "cream" | "black" | "yellow" | "beige" | "pink" | "two_colors";
export type Sort =
  | "newest" | "oldest" | "price_asc" | "price_desc" | "mileage_asc" | "mileage_desc"
  | "year_desc" | "year_asc" | "updated";

type OneOrMany<T> = T | T[];

export interface CarFilters {
  q?: string;
  manufacturer_id?: number;
  model_id?: number;
  generation_id?: number;
  year_from?: number;
  year_to?: number;
  price_krw_from?: number;
  price_krw_to?: number;
  price_eur_from?: number;
  price_eur_to?: number;
  mileage_from?: number;
  mileage_to?: number;
  fuel?: OneOrMany<Fuel>;
  transmission?: OneOrMany<Transmission>;
  body_type?: OneOrMany<BodyType>;
  drive?: OneOrMany<Drive>;
  color?: OneOrMany<Color>;
  accident_free?: boolean;
  /** Only cars checked on site by an inspector (Inspected Cars package). */
  inspected?: boolean;
  /** `sold` needs the Pro plan. */
  status?: "sale" | "sold";
  vin?: string;
  /** ISO 8601 instant. */
  updated_after?: string;
  /** ISO 8601 instant. */
  first_seen_after?: string;
  sort?: Sort;
  page?: number;
  /** 1-100, default 20. */
  per_page?: number;
}

export interface Named {
  id: number;
  name: string;
  [key: string]: unknown;
}

export interface CarSummary {
  id: number;
  encar_id: string | null;
  url: string | null;
  vin: string | null;
  title: string;
  manufacturer: Named | null;
  model: Named | null;
  generation: Named | null;
  grade: string | null;
  trim: string | null;
  year: number | null;
  year_month: string | null;
  first_registration: string | null;
  body_type: BodyType | null;
  fuel: Fuel | null;
  transmission: Transmission | null;
  drive: Drive | null;
  color: Color | null;
  engine: { volume_cc: number | null; power_hp: number | null; name: string | null };
  seats: number | null;
  mileage_km: number | null;
  price: { krw: number | null; eur: number | null; eur_rate: number | null; eur_rate_date: string | null };
  status: "sale" | "sold";
  ad_type: string | null;
  seller: { name: string | null; type: string | null; is_dealer: boolean | null; address: string | null };
  brand_certified: boolean;
  accident_free: boolean;
  inspected: boolean;
  inspected_at: string | null;
  images: { count: number; thumbnail: string | null; hd: string[]; locked: string | null };
  listed_at: string | null;
  first_seen_at: string | null;
  updated_at: string | null;
  sold_at: string | null;
  options_count: number;
}

export interface CarDetail extends CarSummary {
  description?: string | null;
  options?: unknown;
  inspection_report?: unknown;
  inspection?: unknown;
  insurance?: unknown;
  raw?: unknown;
  [key: string]: unknown;
}

export interface Page<T> {
  data: T[];
  meta: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
    plan?: string;
    data_delay_days?: number;
  };
  links: { self?: string; next: string | null; prev?: string | null };
  attribution?: string | null;
}

export type ChangeType = "car.added" | "car.changed" | "car.removed";

export interface ChangeEvent {
  cursor: number;
  type: ChangeType;
  encar_id: string;
  car_id: number | null;
  occurred_at: string | null;
  car: CarSummary | null;
}

export interface ChangePage {
  data: ChangeEvent[];
  meta: {
    after?: number;
    next_cursor: number;
    has_more: boolean;
    latest_cursor?: number;
    oldest_cursor?: number;
    types?: string[];
  };
  links?: { next: string | null };
}

export interface ChangeQuery {
  after?: number;
  /** ISO instant, for the first call instead of `after`. */
  since?: string;
  types?: OneOrMany<"added" | "changed" | "removed">;
  limit?: number;
  only_catalog?: boolean;
}

export interface WebhookBatch {
  id: string;
  type: "car.batch";
  test?: boolean;
  created_at: string | null;
  events: ChangeEvent[];
  next_cursor: number;
}

export interface Webhook {
  id: number;
  url: string;
  events?: ChangeType[];
  [key: string]: unknown;
}

export interface Dump {
  date: string;
  generated_at: string;
  rows: number;
  files: { format: "jsonl" | "csv"; name: string; bytes: number; sha256: string; url: string }[];
}

export interface Stats {
  listings_live: number;
  new_today: number;
  sold_today: number;
  manufacturers: number;
  last_update: string;
  krw_eur_rate: number;
  krw_eur_rate_date: string;
  generated_at: string;
}

export interface RateLimit {
  limit: string | null;
  remaining: string | null;
  quotaLimit: string | null;
  quotaRemaining: string | null;
  quotaReset: string | null;
}
