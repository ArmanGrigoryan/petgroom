import "dotenv/config";
import pg from "pg";

const client = () => new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = client();
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Removes what an e2e run created (the seed's own bookings keep the `seed-` prefix or the demo token). */
export async function cleanup() {
  await withDb(async (c) => {
    await c.query(`delete from "Booking" where token not like 'seed-%' and token <> 'demo-booking-token'`);
    await c.query(`delete from "Customer" where email like '%@e2e.example'`);
    await c.query(`delete from "TimeOff" where reason like 'E2E%'`);
    await c.query(`delete from "Service" where "nameEn" like 'E2E%'`);
    await c.query(`delete from "Groomer" where name like 'E2E%'`);
    await c.query(`delete from "Station" where name like 'E2E%'`);
    await c.query(`delete from "Message" where name like 'E2E%'`);
  });
}

/** The database stores UTC wall time without a zone: send it as a plain string so the machine's own time zone cannot shift it. */
const utc = (d: Date) => d.toISOString().replace("Z", "");

async function helper(c: pg.Client) {
  const found = (await c.query(`select id from "Groomer" where name = 'E2E Helper'`)).rows[0];
  if (found) return found.id as string;
  const id = "e2e-helper-groomer";
  await c.query(`insert into "Groomer" (id, slug, name, active, large) values ($1, 'e2e-helper', 'E2E Helper', false, false) on conflict do nothing`, [id]);
  return id;
}

/** A confirmed 30-minute bath at Table 2 with a hidden helper groomer, `offsetMin` minutes from now (negative = already started). Returns its token. */
export async function insertBooking(email: string, offsetMin: number, tag: string): Promise<string> {
  return withDb(async (c) => {
    const stamp = Date.now().toString(36);
    const token = `e2e-${tag}-${stamp}`;
    const groomer = await helper(c);
    const station = (await c.query(`select id from "Station" where slug = 'table-2'`)).rows[0].id;
    const sv = (await c.query(`select id from "Service" where slug = 'bath'`)).rows[0].id;
    const cust = (await c.query(`insert into "Customer" (id, email, name) values ($1, $2, 'E2E Customer') on conflict (email) do update set name = excluded.name returning id`, [`e2e-${tag}-${stamp}`, email])).rows[0].id;
    const start = new Date(Date.now() + offsetMin * 60_000);
    start.setUTCSeconds(0, 0);
    const end = new Date(start.getTime() + 30 * 60_000);
    const blocked = new Date(end.getTime() + 15 * 60_000);
    await c.query(
      `insert into "Booking" (id, token, "groomerId", "stationId", "customerId", "petName", size, coat, nervous, "startsAt", "endsAt", "blockedUntil", "totalMinutes", "totalCents", status) values ($1, $1, $2, $3, $4, 'Rex', 'S', 'SHORT', false, $5, $6, $7, 30, 4000, 'CONFIRMED')`,
      [token, groomer, station, cust, utc(start), utc(end), utc(blocked)],
    );
    await c.query(`insert into "BookingService" (id, "bookingId", "serviceId", minutes, cents) values ($1, $2, $3, 30, 4000)`, [`s-${token}`, token, sv]);
    return token;
  });
}

/** Fills a day with extra-large dogs for Lisa and the big tub (one at 08:00, 10:00 and 12:00 Brussels) until the day holds three of them. */
export async function fillXl(day: string): Promise<void> {
  await withDb(async (c) => {
    const lisa = (await c.query(`select id from "Groomer" where slug = 'lisa'`)).rows[0].id;
    const tub = (await c.query(`select id from "Station" where slug = 'big-tub'`)).rows[0].id;
    const cust = (await c.query(`insert into "Customer" (id, email, name) values ('e2e-xl-cust', 'xl@e2e.example', 'E2E XL') on conflict (email) do update set name = excluded.name returning id`)).rows[0].id;
    const have = Number((await c.query(`select count(*) n from "Booking" where size = 'XL' and status in ('CONFIRMED','COMPLETED') and ("startsAt" at time zone 'UTC' at time zone 'Europe/Brussels')::date = $1::date`, [day])).rows[0].n);
    for (let i = have; i < 3; i++) {
      const hour = 8 + i * 2;
      const token = `e2e-xl-${day}-${i}`;
      await c.query(
        `insert into "Booking" (id, token, "groomerId", "stationId", "customerId", "petName", size, coat, nervous, "startsAt", "endsAt", "blockedUntil", "totalMinutes", "totalCents", status)
         select $1, $1, $2, $3, $4, 'Big', 'XL', 'SHORT', false, s, s + interval '60 minutes', s + interval '75 minutes', 60, 4000, 'CONFIRMED'
         from (select (($5::date + make_time($6, 0, 0)) at time zone 'Europe/Brussels') at time zone 'UTC' as s) t`,
        [token, lisa, tub, cust, day, hour],
      );
    }
  });
}

const brussels = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(d);

/** The Brussels calendar day (YYYY-MM-DD) of a booking token's start time. */
export async function bookingDay(token: string): Promise<string> {
  return withDb(async (c) => brussels(new Date((await c.query(`select to_char("startsAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as s from "Booking" where token = $1`, [token])).rows[0].s)));
}

/** The Brussels day of the seeded time off (Mo is away then). */
export async function timeOffDay(): Promise<string> {
  return withDb(async (c) => brussels(new Date((await c.query(`select to_char("startsAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as s from "TimeOff" where reason = 'Course' limit 1`)).rows[0].s)));
}
