import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { addDays, brusselsToUtc, dayString, todayIn, weekdayOf } from "../src/lib/common";
import { BUFFER_MIN, isHoliday, quoteGroom, type Coat, type Size } from "../src/lib/rules";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL }) });
const at = (day: Date, minute: number) => brusselsToUtc(`${dayString(day)}T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`)!;

// [slug, EN, NL, FR, base minutes, base cents, scales with size and coat]
const S: [string, string, string, string, number, number, boolean][] = [
  ["bath", "Bath and brush", "Bad en borstelen", "Bain et brossage", 45, 4000, true],
  ["full-groom", "Full groom", "Volledige trimbeurt", "Toilettage complet", 90, 7000, true],
  ["nails", "Nail trim", "Nagels knippen", "Coupe des griffes", 15, 1200, false],
  ["deshed", "De-shedding treatment", "Verharingsbehandeling", "Soin anti-mue", 45, 4500, true],
  ["teeth", "Teeth cleaning", "Tanden poetsen", "Nettoyage des dents", 15, 1000, false],
];

async function main() {
  await db.activityLog.deleteMany();
  await db.message.deleteMany();
  await db.bookingService.deleteMany();
  await db.booking.deleteMany();
  await db.timeOff.deleteMany();
  await db.workDay.deleteMany();
  await db.customer.deleteMany();
  await db.groomer.deleteMany();
  await db.station.deleteMany();
  await db.service.deleteMany();
  await db.user.deleteMany();

  const hash = await bcrypt.hash("demo1234", 10);
  await db.user.create({ data: { email: "owner@petgroom.demo", name: "Demo Owner", passwordHash: hash, role: "OWNER" } });
  await db.user.create({ data: { email: "staff@petgroom.demo", name: "Demo Groomer", passwordHash: hash, role: "STAFF" } });

  const svc: Record<string, { id: string; baseMinutes: number; baseCents: number; scales: boolean }> = {};
  for (const [i, [slug, en, nl, fr, baseMinutes, baseCents, scales]] of S.entries()) {
    const s = await db.service.create({ data: { slug, nameEn: en, nameNl: nl, nameFr: fr, baseMinutes, baseCents, scales, position: i * 10 } });
    svc[slug] = { id: s.id, baseMinutes, baseCents, scales };
  }
  const lisa = await db.groomer.create({ data: { slug: "lisa", name: "Lisa", large: true } });
  const mo = await db.groomer.create({ data: { slug: "mo", name: "Mo" } });
  await db.workDay.createMany({ data: [2, 3, 4, 5, 6].map((weekday) => ({ groomerId: lisa.id, weekday, startMin: 9 * 60, endMin: 18 * 60, breakStart: 12 * 60 + 30, breakEnd: 13 * 60 + 30 })) });
  await db.workDay.createMany({ data: [1, 2, 3, 4, 5].map((weekday) => ({ groomerId: mo.id, weekday, startMin: 9 * 60, endMin: 17 * 60, breakStart: 12 * 60, breakEnd: 13 * 60 })) });
  const t1 = await db.station.create({ data: { slug: "table-1", name: "Table 1" } });
  await db.station.create({ data: { slug: "table-2", name: "Table 2" } });
  const tub = await db.station.create({ data: { slug: "big-tub", name: "Big tub", big: true } });

  const today = todayIn(new Date());
  const days: Date[] = [];
  for (let d = 3; days.length < 3 && d < 40; d++) {
    const day = addDays(today, d);
    if (weekdayOf(day) >= 2 && weekdayOf(day) <= 5 && !isHoliday(day)) days.push(day); // Tuesday to Friday: both groomers work
  }
  const mk = async (name: string, email: string, token: string, groomerId: string, stationId: string, start: Date, slugs: string[], size: Size, coat: Coat, nervous: boolean, status: "CONFIRMED" | "COMPLETED") => {
    const q = quoteGroom(slugs.map((s) => svc[s]), size, coat, nervous)!;
    const end = new Date(start.getTime() + q.minutes * 60_000);
    const c = await db.customer.upsert({ where: { email }, update: {}, create: { email, name } });
    await db.booking.create({ data: { token, groomerId, stationId, customerId: c.id, petName: name.split(" ")[0] + "'s dog", size, coat, nervous, startsAt: start, endsAt: end, blockedUntil: new Date(end.getTime() + BUFFER_MIN * 60_000), totalMinutes: q.minutes, totalCents: q.cents, status, services: { create: q.items.map((x) => ({ serviceId: x.id, minutes: x.minutes, cents: x.cents })) } } });
  };
  await mk("Demo Owner", "demo@example.com", "demo-booking-token", mo.id, t1.id, at(days[0], 10 * 60), ["full-groom", "nails"], "M", "LONG", false, "CONFIRMED");
  await mk("Xander Xl", "xander@example.com", "seed-xl", lisa.id, tub.id, at(days[1], 9 * 60), ["bath"], "XL", "DOUBLE", true, "CONFIRMED");
  await mk("Past Pieter", "pieter@example.com", "seed-past", mo.id, t1.id, at(addDays(today, -9), 10 * 60), ["bath"], "S", "SHORT", false, "COMPLETED");
  await db.timeOff.create({ data: { groomerId: mo.id, startsAt: at(days[2], 9 * 60), endsAt: at(days[2], 17 * 60), reason: "Course" } });
  console.log("Seeded.");
}

main().then(() => db.$disconnect()).catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
