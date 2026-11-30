"use server";

import { on, run, str } from "@/lib/admin-run";
import { parseTime } from "@/lib/common";
import { addTimeOff, createGroomer, createStation, removeTimeOff, saveService, saveWorkDay, setServiceActive, setStatus, updateGroomer, updateStation } from "@/lib/groom";
import type { DayRule } from "@/lib/rules";
import { AppError } from "@/lib/svc";

const ALL = ["OWNER", "STAFF"] as ("OWNER" | "STAFF")[];

export async function statusAction(lang: string, id: string, to: "COMPLETED" | "NO_SHOW" | "CANCELLED", day: string) {
  await run(lang, `/bookings?day=${day}`, ALL, (actor) => setStatus(id, to, actor));
}

export async function createGroomerAction(lang: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], (actor) => createGroomer(str(fd, "name"), on(fd, "large"), actor));
}
export async function groomerActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/team", ["OWNER"], (actor) => updateGroomer(id, { active }, actor));
}
export async function groomerLargeAction(lang: string, id: string, large: boolean) {
  await run(lang, "/team", ["OWNER"], (actor) => updateGroomer(id, { large }, actor));
}
export async function createStationAction(lang: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], (actor) => createStation(str(fd, "name"), on(fd, "big"), actor));
}
export async function stationActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/team", ["OWNER"], (actor) => updateStation(id, { active }, actor));
}
export async function stationBigAction(lang: string, id: string, big: boolean) {
  await run(lang, "/team", ["OWNER"], (actor) => updateStation(id, { big }, actor));
}
/** Seven rows of start/end/break times. Everything is checked first, so a typo changes nothing. */
export async function workDaysAction(lang: string, groomerId: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], async (actor) => {
    const rules: [number, DayRule | null][] = [];
    for (let w = 1; w <= 7; w++) {
      const [s, e, bs, be] = ["s", "e", "bs", "be"].map((k) => str(fd, `${k}${w}`));
      if (!s && !e) { rules.push([w, null]); continue; }
      const start = parseTime(s), end = parseTime(e);
      const hasBreak = bs !== "" || be !== "";
      const b1 = hasBreak ? parseTime(bs) : null, b2 = hasBreak ? parseTime(be) : null;
      if (start == null || end == null || (hasBreak && (b1 == null || b2 == null))) throw new AppError("INVALID");
      rules.push([w, { startMin: start, endMin: end, breakStart: b1, breakEnd: b2 }]);
    }
    for (const [w, rule] of rules) await saveWorkDay(groomerId, w, rule, actor);
  });
}
export async function timeOffAction(lang: string, groomerId: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], (actor) => addTimeOff(groomerId, str(fd, "from"), str(fd, "to"), str(fd, "reason"), actor));
}
export async function removeTimeOffAction(lang: string, id: string) {
  await run(lang, "/team", ["OWNER"], (actor) => removeTimeOff(id, actor));
}

const euros = (v: string) => Math.round(Number(v.replace(",", ".")) * 100);
export async function saveServiceAction(lang: string, id: string | null, fd: FormData) {
  await run(lang, "/services", ["OWNER"], (actor) => saveService(id, { nameEn: str(fd, "nameEn"), nameNl: str(fd, "nameNl"), nameFr: str(fd, "nameFr"), baseMinutes: str(fd, "baseMinutes"), baseCents: euros(str(fd, "price")), scales: on(fd, "scales") }, actor));
}
export async function serviceActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/services", ["OWNER"], (actor) => setServiceActive(id, active, actor));
}
