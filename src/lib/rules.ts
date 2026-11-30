// Pure rules for the grooming salon (no database): how long and how much a groom takes for a dog's size and coat, which groomer and station
// can handle a dog, free start times (the cleaning buffer after each dog counts), the daily limit for extra-large dogs and the cancel window.
import { addDays, brusselsToUtc, dayString, formatMinute } from "@/lib/common";

export const STEP_MIN = 15;
export const LEAD_MIN = 120;
export const MAX_DAYS = 45;
export const CANCEL_HOURS = 24;
export const BUFFER_MIN = 15; // cleaning time after each dog, for the groomer and the station
export const MAX_SERVICES = 3;
export const MAX_XL_PER_DAY = 3;
export const NERVOUS_EXTRA_MIN = 30;

export const SIZES = ["S", "M", "L", "XL"] as const;
export const COATS = ["SHORT", "LONG", "DOUBLE"] as const;
export type Size = (typeof SIZES)[number];
export type Coat = (typeof COATS)[number];
export const validSize = (s: string): s is Size => (SIZES as readonly string[]).includes(s);
export const validCoat = (s: string): s is Coat => (COATS as readonly string[]).includes(s);
const TIME_SIZE: Record<Size, number> = { S: 100, M: 110, L: 130, XL: 160 };
const TIME_COAT: Record<Coat, number> = { SHORT: 100, LONG: 130, DOUBLE: 150 };
const PRICE_SIZE: Record<Size, number> = { S: 100, M: 120, L: 150, XL: 190 };

// ---- Belgian public holidays (closed) ----
export function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(Date.UTC(year, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
}
export function isHoliday(day: Date): boolean {
  const fixed = [[1, 1], [5, 1], [7, 21], [8, 15], [11, 1], [11, 11], [12, 25]];
  if (fixed.some(([m, d]) => day.getUTCMonth() + 1 === m && day.getUTCDate() === d)) return true;
  const e = easter(day.getUTCFullYear());
  return [1, 39, 50].some((n) => addDays(e, n).getTime() === day.getTime());
}
export const inWindow = (day: Date, today: Date) => day.getTime() >= today.getTime() && day.getTime() <= addDays(today, MAX_DAYS).getTime();

// ---- Time and price of a groom ----
/** A bath or a full groom takes longer for bigger dogs and heavier coats (rounded up to 15 minutes); a nail trim takes the same for everyone. */
export const serviceMinutes = (baseMinutes: number, scales: boolean, size: Size, coat: Coat) => (scales ? Math.ceil((baseMinutes * TIME_SIZE[size] * TIME_COAT[coat]) / 10_000 / 15) * 15 : baseMinutes);
/** ...and costs more for bigger dogs (rounded to whole euros). */
export const servicePrice = (baseCents: number, scales: boolean, size: Size) => (scales ? Math.round((baseCents * PRICE_SIZE[size]) / 100 / 100) * 100 : baseCents);

export type ServiceDef = { id: string; baseMinutes: number; baseCents: number; scales: boolean };
/** One to three different services for one dog. A nervous dog needs 30 extra minutes. Null when the basket is not allowed. */
export function quoteGroom(services: ServiceDef[], size: Size, coat: Coat, nervous: boolean) {
  if (services.length < 1 || services.length > MAX_SERVICES || new Set(services.map((s) => s.id)).size !== services.length) return null;
  const items = services.map((s) => ({ id: s.id, minutes: serviceMinutes(s.baseMinutes, s.scales, size, coat), cents: servicePrice(s.baseCents, s.scales, size) }));
  return { items, minutes: items.reduce((a, b) => a + b.minutes, 0) + (nervous ? NERVOUS_EXTRA_MIN : 0), cents: items.reduce((a, b) => a + b.cents, 0) };
}

// ---- Who can groom the dog, and where ----
/** Extra-large dogs need a groomer who handles large dogs and the big tub. */
export const groomerCanDo = (large: boolean, size: Size) => size !== "XL" || large;
export const stationFits = (big: boolean, size: Size) => size !== "XL" || big;
export const xlRoom = (xlToday: number) => xlToday < MAX_XL_PER_DAY;

export type Free = { groomers: { id: string; name: string; large: boolean; load: number }[]; stations: { id: string; name: string; big: boolean }[] };
/**
 * Chooses the groomer and the station for a dog from those that are free: the least busy suitable groomer (then by name), and the smallest
 * suitable station (the big tub is kept for big dogs while an ordinary station is free). Null when nothing fits together.
 */
export function pickPair(free: Free, size: Size): { groomerId: string; stationId: string } | null {
  const g = free.groomers.filter((x) => groomerCanDo(x.large, size)).sort((a, b) => a.load - b.load || a.name.localeCompare(b.name))[0];
  const s = free.stations.filter((x) => stationFits(x.big, size)).sort((a, b) => Number(a.big) - Number(b.big) || a.name.localeCompare(b.name))[0];
  return g && s ? { groomerId: g.id, stationId: s.id } : null;
}

// ---- Working day and free times ----
export type DayRule = { startMin: number; endMin: number; breakStart: number | null; breakEnd: number | null };
export type Busy = { start: number; end: number }; // absolute milliseconds, the cleaning buffer included

export function validDayRule(r: DayRule): boolean {
  if (!Number.isInteger(r.startMin) || !Number.isInteger(r.endMin) || r.startMin < 0 || r.endMin > 1440 || r.startMin >= r.endMin) return false;
  if (r.breakStart == null && r.breakEnd == null) return true;
  return r.breakStart != null && r.breakEnd != null && r.breakStart >= r.startMin && r.breakEnd <= r.endMin && r.breakStart < r.breakEnd;
}
/** Start minutes where the groom itself (without the cleaning buffer) fits in the working day and does not touch the break. */
export function candidateStarts(rule: DayRule, minutes: number): number[] {
  if (!validDayRule(rule) || minutes <= 0) return [];
  const out: number[] = [];
  for (let t = rule.startMin; t + minutes <= rule.endMin; t += STEP_MIN) {
    const hitsBreak = rule.breakStart != null && rule.breakEnd != null && t < rule.breakEnd && rule.breakStart < t + minutes;
    if (!hitsBreak) out.push(t);
  }
  return out;
}
/** Free start minutes of one resource (groomer or station) on one Brussels day: the groom plus the buffer must not touch a busy interval. */
export function freeStarts(o: { day: Date; rule: DayRule | null; minutes: number; busy: Busy[]; now: Date }): number[] {
  if (!o.rule || isHoliday(o.day)) return [];
  const ds = dayString(o.day);
  const earliest = o.now.getTime() + LEAD_MIN * 60_000;
  return candidateStarts(o.rule, o.minutes).filter((t) => {
    const start = brusselsToUtc(`${ds}T${formatMinute(t)}`);
    if (!start) return false;
    const s = start.getTime();
    const e = s + (o.minutes + BUFFER_MIN) * 60_000;
    return s >= earliest && !o.busy.some((b) => s < b.end && b.start < e);
  });
}
/** A station has no working hours of its own: it is free whenever no dog (and no cleaning) is in it. */
export function stationFree(starts: number[], day: Date, minutes: number, busy: Busy[]): number[] {
  const ds = dayString(day);
  return starts.filter((t) => {
    const start = brusselsToUtc(`${ds}T${formatMinute(t)}`);
    if (!start) return false;
    const s = start.getTime(), e = s + (minutes + BUFFER_MIN) * 60_000;
    return !busy.some((b) => s < b.end && b.start < e);
  });
}

export const canCancel = (startsAt: Date, now: Date) => startsAt.getTime() - now.getTime() >= CANCEL_HOURS * 3_600_000;
