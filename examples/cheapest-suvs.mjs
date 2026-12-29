// The 20 cheapest accident-free diesel SUVs from 2020 on.
//   npm install encardata
//   ENCARDATA_API_KEY=ed_live_... node cheapest-suvs.mjs
import { Encardata } from "encardata";

const client = new Encardata();
const page = await client.searchCars({ body_type: "suv", fuel: "diesel", year_from: 2020, accident_free: true, sort: "price_asc", per_page: 20 });
for (const car of page.data) {
  console.log(`${car.year}  ${car.title.padEnd(50)} ${String(car.mileage_km ?? 0).padStart(8)} km  ${String(car.price.eur).padStart(8)} EUR  ${car.url}`);
}
console.log(`\n${page.meta.total} cars match. Data: encardata.com`);
