// The grooming salon's service layer: free times for a dog (a groomer AND a station must both be free, with a cleaning buffer after each dog),
// bookings that can never double-book either of them, the daily limit for extra-large dogs, private cancel links and the admin changes.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { addDays, brusselsToUtc, dayString, formatMinute, isSpam, parseDay, slugify, todayIn, validEmail, validName, validPhone, weekdayOf } from "@/lib/common";
import { AppError, inTx, isUnique, lock, log, text, type Tx } from "@/lib/svc";
import { BUFFER_MIN, canCancel, freeStarts, inWindow, isHoliday, pickPair, quoteGroom, stationFree, validCoat, validDayRule, validSize, xlRoom, candidateStarts, type Busy, type Coat, type DayRule, type Size } from "@/lib/rules";

export const MAX_OPEN = 3;

export const services = (all = false) => db.service.findMany({ where: all ? {} : { active: true }, orderBy: { position: "asc" } });
export const groomers = (all = false) => db.groomer.findMany({ where: all ? {} : { active: true }, orderBy: { name: "asc" } });
export const stations = (all = false) => db.station.findMany({ where: all ? {} : { active: true }, orderBy: { name: "asc" } });

const dayBounds = (day: Date) => ({ from: brusselsToUtc(`${dayString(day)}T00:00`)!, to: brusselsToUtc(`${dayString(addDays(day, 1))}T00:00`)! });
const active = ["CONFIRMED", "COMPLETED"] as const;

type Dog = { serviceIds: string[]; size: string; coat: string; nervous: boolean };
async function groomOf(tx: Tx | typeof db, dog: Dog) {
  if (!validSize(dog.size) || !validCoat(dog.coat) || new Set(dog.serviceIds).size !== dog.serviceIds.length) throw new AppError("INVALID");
  const rows = await tx.service.findMany({ where: { id: { in: dog.serviceIds }, active: true } });
  if (rows.length !== dog.serviceIds.length) throw new AppError("NOT_FOUND");
  const q = quoteGroom(rows, dog.size as Size, dog.coat as Coat, dog.nervous);
  if (!q) throw new AppError("INVALID");
  return { rows, q, size: dog.size as Size, coat: dog.coat as Coat };
}

/** Start minutes (with the groomer and station that would be used) for a dog on a Brussels day. Pass `tx` to read inside a transaction. */
export async function availability(o: Dog & { day: string; now?: Date; groomerIds?: string[]; stationIds?: string[] }, tx: Tx | typeof db = db): Promise<{ minute: number; groomerId: string; stationId: string }[]> {
  const now = o.now ?? new Date();
  const day = parseDay(o.day);
  const g = await groomOf(tx, o);
  if (!day) throw new AppError("INVALID");
  if (!inWindow(day, todayIn(now)) || isHoliday(day)) return [];
  const { from, to } = dayBounds(day);
  const xlToday = g.size === "XL" ? await tx.booking.count({ where: { size: "XL", status: { in: [...active] }, startsAt: { gte: from, lt: to } } }) : 0;
  if (g.size === "XL" && !xlRoom(xlToday)) return [];
  const [gl, st] = await Promise.all([
    tx.groomer.findMany({
      where: { active: true, ...(o.groomerIds ? { id: { in: o.groomerIds } } : {}) }, orderBy: { name: "asc" },
      include: { days: { where: { weekday: weekdayOf(day) } }, timeOff: { where: { startsAt: { lt: to }, endsAt: { gt: from } } }, bookings: { where: { status: { in: [...active] }, startsAt: { lt: to }, blockedUntil: { gt: from } } } },
    }),
    tx.station.findMany({ where: { active: true, ...(o.stationIds ? { id: { in: o.stationIds } } : {}) }, orderBy: { name: "asc" }, include: { bookings: { where: { status: { in: [...active] }, startsAt: { lt: to }, blockedUntil: { gt: from } } } } }),
  ]);
  const gStarts = new Map<string, Set<number>>();
  for (const x of gl) {
    const rule: DayRule | null = x.days[0] ? { startMin: x.days[0].startMin, endMin: x.days[0].endMin, breakStart: x.days[0].breakStart, breakEnd: x.days[0].breakEnd } : null;
    const busy: Busy[] = [...x.bookings.map((b) => ({ start: b.startsAt.getTime(), end: b.blockedUntil.getTime() })), ...x.timeOff.map((t) => ({ start: t.startsAt.getTime(), end: t.endsAt.getTime() }))];
    gStarts.set(x.id, new Set(freeStarts({ day, rule, minutes: g.q.minutes, busy, now })));
  }
  const all = candidateStarts({ startMin: 0, endMin: 1440, breakStart: null, breakEnd: null }, g.q.minutes);
  const sStarts = new Map(st.map((s) => [s.id, new Set(stationFree(all, day, g.q.minutes, s.bookings.map((b) => ({ start: b.startsAt.getTime(), end: b.blockedUntil.getTime() }))))]));
  const out: { minute: number; groomerId: string; stationId: string }[] = [];
  for (const m of [...new Set([...gStarts.values()].flatMap((s) => [...s]))].sort((a, b) => a - b)) {
    const pair = pickPair(
      { groomers: gl.filter((x) => gStarts.get(x.id)!.has(m)).map((x) => ({ id: x.id, name: x.name, large: x.large, load: x.bookings.length })), stations: st.filter((s) => sStarts.get(s.id)!.has(m)).map((s) => ({ id: s.id, name: s.name, big: s.big })) },
      g.size,
    );
    if (pair) out.push({ minute: m, ...pair });
  }
  return out;
}

const input = z.object({
  serviceIds: z.array(z.string().min(1)).min(1).max(3), size: z.string(), coat: z.string(), nervous: z.boolean().default(false), petName: z.string().trim().min(1).max(40), vaccinated: z.boolean(),
  day: z.string(), startMin: z.coerce.number().int(), name: z.string().trim(), email: z.string().trim(), phone: z.string().trim().optional(), website: z.string().optional(),
  groomerIds: z.array(z.string()).optional(), stationIds: z.array(z.string()).optional(),
});
const isOverlap = (e: unknown) => JSON.stringify(e).includes("23P01") || String(e).includes("no_overlap");

/**
 * Books a dog. The server computes time and price from size, coat and services, finds a groomer AND a station that are both free (and
 * suitable for the dog), re-checks inside a per-day lock and the two database exclusion constraints are the last guard.
 */
export async function createBooking(raw: unknown, now = new Date()) {
  const p = input.safeParse(raw);
  if (!p.success) throw new AppError("INVALID");
  const i = p.data;
  if (isSpam(i.website)) throw new AppError("SPAM");
  if (!validName(i.name) || !validEmail(i.email) || !validPhone(i.phone ?? "")) throw new AppError("INVALID");
  if (!i.vaccinated) throw new AppError("VACCINATION");
  const day = parseDay(i.day);
  const start = day ? brusselsToUtc(`${i.day}T${formatMinute(i.startMin)}`) : null;
  if (!day || !start || i.startMin < 0 || i.startMin >= 1440) throw new AppError("INVALID");
  if (!inWindow(day, todayIn(now))) throw new AppError("OUT_OF_WINDOW");
  if (isHoliday(day)) throw new AppError("CLOSED");
  const email = i.email.toLowerCase();
  const known = await db.customer.findUnique({ where: { email }, include: { bookings: { select: { status: true, startsAt: true } } } });
  if (known && known.bookings.filter((b) => b.status === "CONFIRMED" && b.startsAt > now).length >= MAX_OPEN) throw new AppError("TOO_MANY");
  try {
    return await inTx(async (tx) => {
      await lock(tx, `day:${i.day}`);
      const g = await groomOf(tx, i);
      if (g.size === "XL") {
        const { from, to } = dayBounds(day);
        if (!xlRoom(await tx.booking.count({ where: { size: "XL", status: { in: [...active] }, startsAt: { gte: from, lt: to } } }))) throw new AppError("XL_FULL");
      }
      const slot = (await availability({ ...i, now }, tx)).find((x) => x.minute === i.startMin);
      if (!slot) throw new AppError("SLOT_TAKEN");
      const end = new Date(start.getTime() + g.q.minutes * 60_000);
      const customer = await tx.customer.upsert({ where: { email }, update: { name: i.name, phone: i.phone || null }, create: { email, name: i.name, phone: i.phone || null } });
      const b = await tx.booking.create({
        data: {
          token: randomBytes(18).toString("base64url"), groomerId: slot.groomerId, stationId: slot.stationId, customerId: customer.id, petName: i.petName, size: g.size, coat: g.coat, nervous: i.nervous,
          startsAt: start, endsAt: end, blockedUntil: new Date(end.getTime() + BUFFER_MIN * 60_000), totalMinutes: g.q.minutes, totalCents: g.q.cents,
          services: { create: g.q.items.map((x) => ({ serviceId: x.id, minutes: x.minutes, cents: x.cents })) },
        },
      });
      await log(tx, "customer", "booking.created", "Booking", b.id, `${g.size} ${g.coat} ${i.day} ${i.startMin}`);
      return b;
    });
  } catch (e) {
    if (isOverlap(e)) throw new AppError("SLOT_TAKEN");
    throw e;
  }
}

export const bookingByToken = (token: string) => db.booking.findUnique({ where: { token }, include: { groomer: true, station: true, customer: true, services: { include: { service: true }, orderBy: { id: "asc" } } } });

/** Cancelling through the private link needs 24 hours of notice. */
export async function cancelByToken(token: string, now = new Date()) {
  const b = await db.booking.findUnique({ where: { token } });
  if (!b) throw new AppError("NOT_FOUND");
  if (b.status !== "CONFIRMED") throw new AppError("BAD_STATE");
  if (!canCancel(b.startsAt, now)) throw new AppError("LATE");
  const r = await db.booking.updateMany({ where: { id: b.id, status: "CONFIRMED" }, data: { status: "CANCELLED", cancelledAt: now } });
  if (r.count === 0) throw new AppError("BAD_STATE");
  await log(db, "customer", "booking.cancelled", "Booking", b.id);
}
/** Staff close a booking: completed or no-show only after the start; cancelling any time before. One change wins. */
export async function setStatus(id: string, to: "COMPLETED" | "NO_SHOW" | "CANCELLED", actor: string, now = new Date()) {
  const b = await db.booking.findUnique({ where: { id } });
  if (!b) throw new AppError("NOT_FOUND");
  if (b.status !== "CONFIRMED") throw new AppError("BAD_STATE");
  if (to !== "CANCELLED" && b.startsAt > now) throw new AppError("TOO_EARLY");
  const r = await db.booking.updateMany({ where: { id, status: "CONFIRMED" }, data: { status: to, ...(to === "CANCELLED" ? { cancelledAt: now } : {}) } });
  if (r.count === 0) throw new AppError("BAD_STATE");
  await log(db, actor, `booking.${to.toLowerCase()}`, "Booking", id);
}

// ---- Admin ----
const serviceInput = z.object({ nameEn: text(2, 60), nameNl: text(2, 60), nameFr: text(2, 60), baseMinutes: z.coerce.number().int().min(15).max(240), baseCents: z.coerce.number().int().min(0).max(50_000), scales: z.boolean().default(true) });
export async function saveService(id: string | null, raw: unknown, actor: string) {
  const p = serviceInput.safeParse(raw);
  if (!p.success || p.data.baseMinutes % 15 !== 0) throw new AppError("INVALID");
  if (id) {
    if (!(await db.service.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
    await db.service.update({ where: { id }, data: p.data });
    await log(db, actor, "service.updated", "Service", id);
    return;
  }
  const base = slugify(p.data.nameEn) || "service";
  for (let n = 0; n < 5; n++) {
    try {
      const x = await db.service.create({ data: { ...p.data, slug: n === 0 ? base : `${base}-${n + 1}`, position: (await db.service.count()) * 10 } });
      await log(db, actor, "service.created", "Service", x.id);
      return;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
export async function setServiceActive(id: string, on: boolean, actor: string) {
  const r = await db.service.updateMany({ where: { id }, data: { active: on } });
  if (r.count === 0) throw new AppError("NOT_FOUND");
  await log(db, actor, on ? "service.shown" : "service.hidden", "Service", id);
}

const upcomingOf = (where: { groomerId?: string; stationId?: string; size?: "XL" }, now: Date) => db.booking.count({ where: { ...where, status: "CONFIRMED", startsAt: { gte: now } } });

export async function createGroomer(name: string, large: boolean, actor: string) {
  const n = name.trim();
  if (!validName(n)) throw new AppError("INVALID");
  const base = slugify(n) || "groomer";
  for (let k = 0; k < 5; k++) {
    try {
      const g = await db.groomer.create({ data: { name: n, large, slug: k === 0 ? base : `${base}-${k + 1}` } });
      await log(db, actor, "groomer.created", "Groomer", g.id);
      return g;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
/** A groomer with upcoming dogs cannot be hidden, and cannot lose the large-dog skill while an extra-large dog is booked with them. */
export async function updateGroomer(id: string, o: { active?: boolean; large?: boolean }, actor: string, now = new Date()) {
  if (!(await db.groomer.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
  if (o.active === false && (await upcomingOf({ groomerId: id }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  if (o.large === false && (await upcomingOf({ groomerId: id, size: "XL" }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  await db.groomer.update({ where: { id }, data: { ...(o.active !== undefined ? { active: o.active } : {}), ...(o.large !== undefined ? { large: o.large } : {}) } });
  await log(db, actor, "groomer.updated", "Groomer", id);
}
export async function createStation(name: string, big: boolean, actor: string) {
  const n = name.trim();
  if (n.length < 2 || n.length > 40) throw new AppError("INVALID");
  const base = slugify(n) || "station";
  for (let k = 0; k < 5; k++) {
    try {
      const s = await db.station.create({ data: { name: n, big, slug: k === 0 ? base : `${base}-${k + 1}` } });
      await log(db, actor, "station.created", "Station", s.id);
      return s;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
/** A station with upcoming dogs cannot be hidden, and the big tub cannot be turned into an ordinary station while an extra-large dog is booked in it. */
export async function updateStation(id: string, o: { active?: boolean; big?: boolean }, actor: string, now = new Date()) {
  if (!(await db.station.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
  if (o.active === false && (await upcomingOf({ stationId: id }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  if (o.big === false && (await upcomingOf({ stationId: id, size: "XL" }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  await db.station.update({ where: { id }, data: { ...(o.active !== undefined ? { active: o.active } : {}), ...(o.big !== undefined ? { big: o.big } : {}) } });
  await log(db, actor, "station.updated", "Station", id);
}
function brusselsLocal(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute };
}
/** Sets or clears (null) a groomer's working day. Shortening a day over confirmed dogs is refused. */
export async function saveWorkDay(groomerId: string, weekday: number, rule: DayRule | null, actor: string, now = new Date()) {
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new AppError("INVALID");
  if (!(await db.groomer.findUnique({ where: { id: groomerId } }))) throw new AppError("NOT_FOUND");
  if (rule && !validDayRule(rule)) throw new AppError("INVALID");
  const upcoming = await db.booking.findMany({ where: { groomerId, status: "CONFIRMED", startsAt: { gte: now } }, select: { startsAt: true, endsAt: true } });
  for (const b of upcoming) {
    const ds = brusselsLocal(b.startsAt);
    if (weekdayOf(parseDay(ds.day)!) !== weekday) continue;
    const endMin = ds.minute + Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000);
    const fits = rule && ds.minute >= rule.startMin && endMin <= rule.endMin && !(rule.breakStart != null && rule.breakEnd != null && ds.minute < rule.breakEnd && rule.breakStart < endMin);
    if (!fits) throw new AppError("HAS_BOOKINGS");
  }
  if (!rule) await db.workDay.deleteMany({ where: { groomerId, weekday } });
  else await db.workDay.upsert({ where: { groomerId_weekday: { groomerId, weekday } }, update: rule, create: { groomerId, weekday, ...rule } });
  await log(db, actor, "workday.saved", "Groomer", groomerId, `${weekday}`);
}
export async function addTimeOff(groomerId: string, from: string, to: string, reason: string, actor: string) {
  const a = brusselsToUtc(from), b = brusselsToUtc(to);
  if (!a || !b || b <= a || reason.length > 80) throw new AppError("INVALID");
  if (!(await db.groomer.findUnique({ where: { id: groomerId } }))) throw new AppError("NOT_FOUND");
  return inTx(async (tx) => {
    await lock(tx, `groomer:${groomerId}`);
    if ((await tx.booking.count({ where: { groomerId, status: "CONFIRMED", startsAt: { lt: b }, endsAt: { gt: a } } })) > 0) throw new AppError("HAS_BOOKINGS");
    const t = await tx.timeOff.create({ data: { groomerId, startsAt: a, endsAt: b, reason: reason.trim() || null } });
    await log(tx, actor, "timeoff.added", "Groomer", groomerId);
    return t;
  });
}
export async function removeTimeOff(id: string, actor: string) {
  const t = await db.timeOff.findUnique({ where: { id } });
  if (!t) throw new AppError("NOT_FOUND");
  await db.timeOff.delete({ where: { id } });
  await log(db, actor, "timeoff.removed", "Groomer", t.groomerId);
}

export async function stats(now = new Date()) {
  const { from, to } = dayBounds(todayIn(now));
  const monthStart = brusselsToUtc(`${dayString(todayIn(now)).slice(0, 8)}01T00:00`)!;
  const [today, upcoming, xl, month] = await Promise.all([
    db.booking.count({ where: { status: { in: [...active] }, startsAt: { gte: from, lt: to } } }),
    db.booking.count({ where: { status: "CONFIRMED", startsAt: { gte: now } } }),
    db.booking.count({ where: { size: "XL", status: { in: [...active] }, startsAt: { gte: from, lt: to } } }),
    db.booking.aggregate({ where: { status: "COMPLETED", startsAt: { gte: monthStart } }, _sum: { totalCents: true } }),
  ]);
  return { today, upcoming, xl, monthCents: month._sum.totalCents ?? 0 };
}
