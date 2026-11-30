import { describe, expect, it } from "vitest";
import { parseDay } from "@/lib/common";
import { BUFFER_MIN, MAX_XL_PER_DAY, canCancel, candidateStarts, freeStarts, groomerCanDo, pickPair, quoteGroom, serviceMinutes, servicePrice, stationFree, stationFits, xlRoom, type DayRule, type ServiceDef } from "./rules";

const day = (s: string) => parseDay(s)!;
const long = new Date("2040-01-01T00:00:00Z");
const bath: ServiceDef = { id: "bath", baseMinutes: 45, baseCents: 4000, scales: true };
const groom: ServiceDef = { id: "groom", baseMinutes: 90, baseCents: 7000, scales: true };
const nails: ServiceDef = { id: "nails", baseMinutes: 15, baseCents: 1200, scales: false };

describe("time and price of a groom", () => {
  it("bigger dogs and heavier coats take longer (rounded up to 15 minutes); a nail trim takes the same for everyone", () => {
    expect(serviceMinutes(45, true, "S", "SHORT")).toBe(45);
    expect(serviceMinutes(45, true, "M", "SHORT")).toBe(60); // 45 * 1.10 = 49.5 -> 60
    expect(serviceMinutes(90, true, "XL", "DOUBLE")).toBe(225); // 90 * 1.6 * 1.5 = 216 -> 225
    expect(serviceMinutes(90, true, "L", "LONG")).toBe(165); // 90 * 1.3 * 1.3 = 152.1 -> 165
    expect(serviceMinutes(15, false, "XL", "DOUBLE")).toBe(15);
  });
  it("bigger dogs cost more, in whole euros; services that do not scale keep their price", () => {
    expect(servicePrice(4000, true, "S")).toBe(4000);
    expect(servicePrice(4000, true, "M")).toBe(4800);
    expect(servicePrice(4000, true, "XL")).toBe(7600);
    expect(servicePrice(4999, true, "L")).toBe(7500); // 74.98 -> 75
    expect(servicePrice(1200, false, "XL")).toBe(1200);
  });
  it("one to three different services; a nervous dog needs 30 extra minutes", () => {
    const q = quoteGroom([bath, nails], "M", "LONG", false)!;
    expect(q.items.map((i) => i.minutes)).toEqual([serviceMinutes(45, true, "M", "LONG"), 15]);
    expect(q.cents).toBe(4800 + 1200);
    expect(quoteGroom([bath, nails], "M", "LONG", true)!.minutes).toBe(q.minutes + 30);
    expect(quoteGroom([], "S", "SHORT", false)).toBeNull();
    expect(quoteGroom([bath, bath], "S", "SHORT", false)).toBeNull();
    expect(quoteGroom([bath, groom, nails, { ...nails, id: "teeth" }], "S", "SHORT", false)).toBeNull();
  });
});

describe("groomer and station", () => {
  it("extra-large dogs need a large-dog groomer and the big tub", () => {
    expect(groomerCanDo(false, "XL")).toBe(false);
    expect(groomerCanDo(false, "L")).toBe(true);
    expect(groomerCanDo(true, "XL")).toBe(true);
    expect(stationFits(false, "XL")).toBe(false);
    expect(stationFits(false, "M")).toBe(true);
    expect(xlRoom(MAX_XL_PER_DAY - 1)).toBe(true);
    expect(xlRoom(MAX_XL_PER_DAY)).toBe(false);
  });
  it("picks the least busy suitable groomer and the smallest suitable station; the big tub is kept for big dogs", () => {
    const free = {
      groomers: [{ id: "g1", name: "Ann", large: false, load: 2 }, { id: "g2", name: "Bea", large: true, load: 3 }, { id: "g3", name: "Cleo", large: false, load: 2 }],
      stations: [{ id: "s2", name: "Tub", big: true }, { id: "s1", name: "Table 1", big: false }],
    };
    expect(pickPair(free, "M")).toEqual({ groomerId: "g1", stationId: "s1" }); // Ann and Cleo are tied: by name; the ordinary table
    expect(pickPair(free, "XL")).toEqual({ groomerId: "g2", stationId: "s2" }); // only Bea can; only the tub fits
    expect(pickPair({ ...free, stations: [{ id: "s1", name: "Table 1", big: false }] }, "XL")).toBeNull();
    expect(pickPair({ ...free, groomers: [{ id: "g1", name: "Ann", large: false, load: 0 }] }, "XL")).toBeNull();
    expect(pickPair({ groomers: [], stations: free.stations }, "S")).toBeNull();
  });
});

describe("free times with the cleaning buffer", () => {
  const rule: DayRule = { startMin: 9 * 60, endMin: 17 * 60, breakStart: 12 * 60, breakEnd: 13 * 60 };
  const d = day("2040-06-06"); // Wednesday, summer time (UTC+2)
  const ms = (h: number, m = 0) => Date.UTC(2040, 5, 6, h - 2, m);
  it("the groom must fit in the day and not touch the break (the buffer may run past closing)", () => {
    const s = candidateStarts(rule, 90);
    expect(s).toContain(10 * 60 + 30); // ends exactly at the break
    expect(s).not.toContain(10 * 60 + 45);
    expect(s).toContain(15 * 60 + 30); // ends exactly at closing, the cleaning buffer runs past it
    expect(s).not.toContain(15 * 60 + 45);
  });
  it("another dog's cleaning time blocks the next start: the next groom can only begin after the buffer", () => {
    const busy = [{ start: ms(10), end: ms(11) + BUFFER_MIN * 60_000 }]; // a dog from 10:00 to 11:00, cleaning until 11:15
    const s = freeStarts({ day: d, rule, minutes: 45, busy, now: long });
    expect(s).not.toContain(11 * 60); // 11:00 would start during the cleaning
    expect(s).toContain(11 * 60 + 15); // starts when the cleaning ends (11:15-12:00 ends exactly at the break)
    expect(s).toContain(9 * 60); // 09:00-09:45 plus cleaning ends exactly at 10:00
    expect(freeStarts({ day: d, rule, minutes: 60, busy, now: long })).not.toContain(9 * 60); // 09:00-10:00 plus cleaning would run into the 10:00 dog
  });
  it("our own buffer counts too: a dog may not start so that its cleaning runs into a booked dog", () => {
    const busy = [{ start: ms(11), end: ms(12) }];
    const s = freeStarts({ day: d, rule, minutes: 60, busy, now: long });
    expect(s).not.toContain(10 * 60); // 10:00-11:00 plus 15 minutes of cleaning runs into the 11:00 dog
    expect(s).toContain(9 * 60 + 45); // 09:45-10:45 plus cleaning ends exactly at 11:00
  });
  it("a station has no hours of its own and is only blocked by dogs and cleaning", () => {
    const starts = candidateStarts(rule, 60);
    const busy = [{ start: ms(14), end: ms(15) + BUFFER_MIN * 60_000 }];
    const free = stationFree(starts, d, 60, busy);
    expect(free).not.toContain(14 * 60);
    expect(free).not.toContain(15 * 60);
    expect(free).toContain(15 * 60 + 15);
    expect(free).not.toContain(13 * 60); // 13:00-14:00 plus cleaning runs into the 14:00 dog
    expect(free).toContain(9 * 60);
  });
  it("is empty on public holidays and when the groomer does not work; lead time is two hours", () => {
    expect(freeStarts({ day: day("2040-05-21"), rule, minutes: 60, busy: [], now: long })).toEqual([]);
    expect(freeStarts({ day: d, rule: null, minutes: 60, busy: [], now: long })).toEqual([]);
    const now = new Date(Date.UTC(2040, 5, 6, 7, 0)); // 09:00 Brussels
    expect(Math.min(...freeStarts({ day: d, rule, minutes: 60, busy: [], now }))).toBe(11 * 60);
  });
  it("cancelling needs 24 hours: exactly 24 is allowed", () => {
    const now = new Date("2040-06-05T10:00:00Z");
    expect(canCancel(new Date("2040-06-06T10:00:00Z"), now)).toBe(true);
    expect(canCancel(new Date("2040-06-06T09:59:00Z"), now)).toBe(false);
  });
});
