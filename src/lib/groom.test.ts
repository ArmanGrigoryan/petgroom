import { afterAll, describe, expect, it } from "vitest";
import { brusselsToUtc } from "./common";
import { db } from "./db";
import { addTimeOff, availability, cancelByToken, createBooking, saveService, saveWorkDay, setStatus, updateGroomer, updateStation } from "./groom";
import { codeOf } from "./svc";

const stamp = Date.now().toString(36);
let n = 0;
const mail = () => `c${++n}-${stamp}@it.example`;
const now = new Date("2040-03-15T10:00:00Z"); // a Thursday
const TUE = "2040-03-20";
const WED = "2040-03-21"; // the admin test uses its own day: the extra-large limit is per day for the whole salon
const HOUR = 3_600_000;

async function svc(label: string, baseMinutes: number, scales = true, cents = 4000) {
  return db.service.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, nameEn: `IT ${label}`, nameNl: `IT ${label}`, nameFr: `IT ${label}`, baseMinutes, baseCents: cents, scales } });
}
async function groomer(label: string, large = false, from = 9 * 60, to = 18 * 60) {
  const g = await db.groomer.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, name: `IT ${label} ${stamp}`, large } });
  await db.workDay.createMany({ data: [1, 2, 3, 4, 5, 6].map((weekday) => ({ groomerId: g.id, weekday, startMin: from, endMin: to, breakStart: from === 9 * 60 ? 12 * 60 + 30 : null, breakEnd: from === 9 * 60 ? 13 * 60 + 30 : null })) });
  return g;
}
const station = (label: string, big = false) => db.station.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, name: `IT ${label} ${stamp}`, big } });
type Own = { groomerIds: string[]; stationIds: string[] };
const dog = (serviceIds: string[], own: Own, over: Record<string, unknown> = {}) => ({ serviceIds, size: "M", coat: "SHORT", nervous: false, petName: "Rex", vaccinated: true, day: TUE, startMin: 10 * 60, name: "IT Owner", email: mail(), ...own, ...over });
const book = (serviceIds: string[], own: Own, over: Record<string, unknown> = {}, at = now) => createBooking(dog(serviceIds, own, over), at);
const avail = (serviceIds: string[], own: Own, over: Record<string, unknown> = {}) => availability({ serviceIds, size: "M", coat: "SHORT", nervous: false, day: TUE, now, ...own, ...over });
/** A booking written straight into the database (for the past or very close times). */
async function raw(groomerId: string, stationId: string, email: string, startsAt: Date, minutes = 60, size: "S" | "M" | "L" | "XL" = "M") {
  const c = await db.customer.upsert({ where: { email }, update: {}, create: { email, name: "IT Owner" } });
  const end = new Date(startsAt.getTime() + minutes * 60_000);
  return db.booking.create({ data: { token: `it-${++n}-${stamp}`, groomerId, stationId, customerId: c.id, petName: "Rex", size, coat: "SHORT", startsAt, endsAt: end, blockedUntil: new Date(end.getTime() + 15 * 60_000), totalMinutes: minutes, totalCents: 4000 } });
}

afterAll(async () => {
  await db.booking.deleteMany({ where: { customer: { email: { endsWith: "@it.example" } } } });
  await db.customer.deleteMany({ where: { email: { endsWith: "@it.example" } } });
  await db.groomer.deleteMany({ where: { name: { startsWith: "IT " } } });
  await db.station.deleteMany({ where: { name: { startsWith: "IT " } } });
  await db.service.deleteMany({ where: { slug: { startsWith: "it-" } } });
  await db.activityLog.deleteMany({ where: { actor: "it-admin" } });
});

describe("availability: a groomer AND a station", () => {
  it("time depends on size and coat; a dog needs both a groomer and a station free; closed days and the window give nothing", async () => {
    const bath = await svc("Bath", 45);
    const g = await groomer("Anna");
    const s = await station("Table");
    const own = { groomerIds: [g.id], stationIds: [s.id] };
    const small = await avail([bath.id], own, { size: "S", coat: "SHORT" });
    const big = await avail([bath.id], own, { size: "L", coat: "DOUBLE" });
    expect(small[0].minute).toBe(9 * 60);
    expect(small.length).toBeGreaterThan(big.length); // a longer groom fits in fewer places
    expect(small.map((x) => x.minute)).toContain(11 * 60 + 45); // 45 minutes ends exactly at the break
    expect(small.map((x) => x.minute)).not.toContain(12 * 60);
    expect((await avail([bath.id], { groomerIds: [g.id], stationIds: [] })).length).toBe(0); // no station: nobody can be groomed
    expect((await avail([bath.id], { groomerIds: [], stationIds: [s.id] })).length).toBe(0); // no groomer either
    expect(await avail([bath.id], own, { day: "2040-04-02" })).toEqual([]); // Easter Monday
    expect(await avail([bath.id], own, { day: "2040-06-10" })).toEqual([]); // beyond 45 days
    expect(await codeOf(avail([bath.id], own, { size: "XXL" }))).toBe("INVALID");
    expect(await codeOf(avail(["nope"], own))).toBe("NOT_FOUND");
  });
  it("extra-large dogs need a large-dog groomer and the big tub; at most three extra-large dogs a day", async () => {
    const nails = await svc("Nails", 15, false, 1200);
    const small = await groomer("Small");
    const large = await groomer("Large", true);
    const table = await station("Table");
    const tub = await station("Tub", true);
    expect((await avail([nails.id], { groomerIds: [small.id], stationIds: [tub.id] }, { size: "XL" })).length).toBe(0); // the groomer does not do big dogs
    expect((await avail([nails.id], { groomerIds: [large.id], stationIds: [table.id] }, { size: "XL" })).length).toBe(0); // the station is too small
    const ok = await avail([nails.id], { groomerIds: [small.id, large.id], stationIds: [table.id, tub.id] }, { size: "XL" });
    expect(ok.length).toBeGreaterThan(0);
    expect(ok[0]).toMatchObject({ groomerId: large.id, stationId: tub.id });
    const own = { groomerIds: [large.id], stationIds: [tub.id] };
    for (const m of [9 * 60, 9 * 60 + 30, 10 * 60]) await book([nails.id], own, { size: "XL", startMin: m });
    expect(await codeOf(book([nails.id], own, { size: "XL", startMin: 10 * 60 + 30 }))).toBe("XL_FULL"); // the fourth extra-large dog of the day
    expect((await avail([nails.id], own, { size: "XL" })).length).toBe(0);
    await book([nails.id], own, { size: "L", startMin: 10 * 60 + 30 }); // a large dog is fine
  });
});

describe("booking", () => {
  it("fixes time and price, blocks the groomer and the station until the cleaning is done, and the next dog may start exactly then", async () => {
    const bath = await svc("Bath", 60, true, 4000);
    const g = await groomer("Beth");
    const s = await station("Tub");
    const own = { groomerIds: [g.id], stationIds: [s.id] };
    const b = await book([bath.id], own, { size: "M", coat: "LONG", startMin: 10 * 60 }); // 60 * 1.1 * 1.3 = 85.8 -> 90 minutes
    expect([b.totalMinutes, b.totalCents]).toEqual([90, 4800]);
    expect(b.endsAt.getTime() - b.startsAt.getTime()).toBe(90 * 60_000);
    expect(b.blockedUntil.getTime() - b.endsAt.getTime()).toBe(15 * 60_000);
    expect(await codeOf(book([bath.id], own, { size: "S", startMin: 11 * 60 + 30 }))).toBe("SLOT_TAKEN"); // 11:30 is the end of the groom: the cleaning is still going on
    const after = await book([(await svc("Nails", 15, false)).id], own, { startMin: 11 * 60 + 45 }); // starts when the cleaning ends
    expect(after.startsAt.getTime()).toBe(brusselsToUtc(`${TUE}T11:45`)!.getTime());
    const nervous = await book([bath.id], own, { size: "S", nervous: true, startMin: 14 * 60 });
    expect(nervous.totalMinutes).toBe(60 + 30); // a nervous dog needs 30 extra minutes
    await db.service.update({ where: { id: bath.id }, data: { baseCents: 99_000 } });
    expect((await db.booking.findUniqueOrThrow({ where: { id: b.id } })).totalCents).toBe(4800); // history keeps its price
  });

  it("two groomers with one station, or one groomer with two stations: only one dog at a time", async () => {
    const bath = await svc("Rinse", 30);
    const g1 = await groomer("Cara"), g2 = await groomer("Dina");
    const s1 = await station("OnlyTable");
    await book([bath.id], { groomerIds: [g1.id, g2.id], stationIds: [s1.id] }, { startMin: 10 * 60 });
    expect(await codeOf(book([bath.id], { groomerIds: [g1.id, g2.id], stationIds: [s1.id] }, { startMin: 10 * 60 }))).toBe("SLOT_TAKEN"); // the only station is busy
    const g3 = await groomer("Ella");
    const s2 = await station("TableA"), s3 = await station("TableB");
    await book([bath.id], { groomerIds: [g3.id], stationIds: [s2.id, s3.id] }, { startMin: 10 * 60 });
    expect(await codeOf(book([bath.id], { groomerIds: [g3.id], stationIds: [s2.id, s3.id] }, { startMin: 10 * 60 }))).toBe("SLOT_TAKEN"); // the only groomer is busy
    const both = { groomerIds: [g1.id, g2.id, g3.id], stationIds: [s2.id, s3.id] };
    const x = await book([bath.id], both, { startMin: 14 * 60 });
    const y = await book([bath.id], both, { startMin: 14 * 60 }); // two groomers and two stations: two dogs at once
    expect(x.groomerId).not.toBe(y.groomerId);
    expect(x.stationId).not.toBe(y.stationId);
  });

  it("6 owners racing for the only groomer and station: exactly one wins", async () => {
    const bath = await svc("Race", 30);
    const own = { groomerIds: [(await groomer("Fay")).id], stationIds: [(await station("RaceTable")).id] };
    const r = await Promise.all(Array.from({ length: 6 }, () => book([bath.id], own, { startMin: 15 * 60 }).then(() => "ok", (e) => e.code)));
    expect(r.filter((x) => x === "ok")).toHaveLength(1);
    expect(r.filter((x) => x === "SLOT_TAKEN")).toHaveLength(5);
  });

  it("refuses spam, bad input, a missing vaccination promise, holidays, the past and a fourth open booking", async () => {
    const bath = await svc("Rules", 30);
    const own = { groomerIds: [(await groomer("Gus")).id], stationIds: [(await station("RulesTable")).id] };
    expect(await codeOf(book([bath.id], own, { website: "http://x.example" }))).toBe("SPAM");
    expect(await codeOf(book([bath.id], own, { vaccinated: false }))).toBe("VACCINATION");
    expect(await codeOf(book([bath.id], own, { email: "nope" }))).toBe("INVALID");
    expect(await codeOf(book([bath.id], own, { petName: "x".repeat(41) }))).toBe("INVALID");
    expect(await codeOf(book([bath.id], own, { coat: "WOOLLY" }))).toBe("INVALID");
    expect(await codeOf(book([bath.id], own, { day: "2040-02-30" }))).toBe("INVALID");
    expect(await codeOf(book([bath.id], own, { day: "2040-04-02" }))).toBe("CLOSED");
    expect(await codeOf(book([bath.id], own, { day: "2040-06-10" }))).toBe("OUT_OF_WINDOW");
    expect(await codeOf(book([bath.id], own, { startMin: 3 * 60 }))).toBe("SLOT_TAKEN");
    const email = mail();
    for (const m of [9 * 60, 10 * 60, 14 * 60]) await book([bath.id], own, { email, startMin: m });
    expect(await codeOf(book([bath.id], own, { email, startMin: 15 * 60 }))).toBe("TOO_MANY");
  });
});

describe("cancelling and closing", () => {
  it("owners cancel up to 24 hours before; both resources are free again; late and repeated cancels are refused", async () => {
    const bath = await svc("Cancel", 30);
    const g = await groomer("Hal"), s = await station("CancelTable");
    const own = { groomerIds: [g.id], stationIds: [s.id] };
    const b = await book([bath.id], own, { startMin: 10 * 60 });
    await cancelByToken(b.token, now);
    expect(await codeOf(cancelByToken(b.token, now))).toBe("BAD_STATE");
    expect(await codeOf(cancelByToken("missing", now))).toBe("NOT_FOUND");
    await book([bath.id], own, { startMin: 10 * 60 }); // free again
    const soon = await raw(g.id, s.id, mail(), new Date(now.getTime() + 23 * HOUR), 30);
    expect(await codeOf(cancelByToken(soon.token, now))).toBe("LATE");
    const edge = await raw(g.id, s.id, mail(), new Date(now.getTime() + 24 * HOUR + HOUR), 30);
    await cancelByToken(edge.token, new Date(now.getTime() + HOUR)); // exactly 24 hours
  });
  it("staff close a booking only after it started, and only one change wins", async () => {
    const bath = await svc("Status", 30);
    const g = await groomer("Ivy"), s = await station("StatusTable");
    const own = { groomerIds: [g.id], stationIds: [s.id] };
    const future = await book([bath.id], own);
    expect(await codeOf(setStatus(future.id, "COMPLETED", "it-admin", now))).toBe("TOO_EARLY");
    await setStatus(future.id, "CANCELLED", "it-admin", now);
    const past = await raw(g.id, s.id, mail(), new Date(now.getTime() - 3 * HOUR), 30);
    const r = await Promise.all([setStatus(past.id, "COMPLETED", "it-admin", now), setStatus(past.id, "NO_SHOW", "it-admin", now)].map((p) => p.then(() => "ok", (e) => e.code)));
    expect(r.filter((x) => x === "ok")).toHaveLength(1);
    expect(r).toContain("BAD_STATE");
  });
});

describe("admin changes", () => {
  it("groomers and stations with upcoming dogs cannot be hidden or lose their large-dog skill; hours and time off cannot clash", async () => {
    const nails = await svc("AdminNails", 15, false);
    const g = await groomer("Jo", true), s = await station("BigTub", true);
    const own = { groomerIds: [g.id], stationIds: [s.id] };
    await book([nails.id], own, { size: "XL", startMin: 10 * 60, day: WED });
    expect(await codeOf(updateGroomer(g.id, { large: false }, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(updateGroomer(g.id, { active: false }, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(updateStation(s.id, { big: false }, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(updateStation(s.id, { active: false }, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(saveWorkDay(g.id, 3, { startMin: 11 * 60, endMin: 18 * 60, breakStart: null, breakEnd: null }, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(addTimeOff(g.id, `${WED}T09:00`, `${WED}T11:00`, "x", "it-admin"))).toBe("HAS_BOOKINGS");
    await addTimeOff(g.id, `${WED}T14:00`, `${WED}T16:00`, "Vet course", "it-admin");
    const slots = (await avail([nails.id], own, { size: "XL", day: WED })).map((x) => x.minute);
    expect(slots).not.toContain(14 * 60 + 30);
    const free = await groomer("Kim"), freeSt = await station("FreeStation");
    await updateGroomer(free.id, { large: true }, "it-admin", now);
    await updateGroomer(free.id, { active: false }, "it-admin", now);
    await updateStation(freeSt.id, { active: false }, "it-admin", now);
    expect(await codeOf(updateGroomer("missing", { active: false }, "it-admin", now))).toBe("NOT_FOUND");
  });
  it("services validate minutes (steps of 15), price and names", async () => {
    const ok = { nameEn: "IT Spa", nameNl: "IT Spa", nameFr: "IT Spa", baseMinutes: 60, baseCents: 5000 };
    await saveService(null, ok, "it-admin");
    expect(await codeOf(saveService(null, { ...ok, baseMinutes: 50 }, "it-admin"))).toBe("INVALID");
    expect(await codeOf(saveService(null, { ...ok, baseMinutes: 300 }, "it-admin"))).toBe("INVALID");
    expect(await codeOf(saveService(null, { ...ok, baseCents: -1 }, "it-admin"))).toBe("INVALID");
    expect(await codeOf(saveService("missing", ok, "it-admin"))).toBe("NOT_FOUND");
  });
});
