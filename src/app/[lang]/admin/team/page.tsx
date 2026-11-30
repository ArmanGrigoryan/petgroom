import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createGroomerAction, createStationAction, groomerActiveAction, groomerLargeAction, removeTimeOffAction, stationActiveAction, stationBigAction, timeOffAction, workDaysAction } from "../actions";
import { Flash } from "@/components/Flash";
import { brusselsInput, formatMinute } from "@/lib/common";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatWhen } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Team({ params, searchParams }: PageProps<"/[lang]/admin/team">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.tm;
  const now = new Date();
  const [list, stations] = await Promise.all([
    db.groomer.findMany({ orderBy: { name: "asc" }, include: { days: true, timeOff: { where: { endsAt: { gt: now } }, orderBy: { startsAt: "asc" } } } }),
    db.station.findMany({ orderBy: { name: "asc" } }),
  ]);
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  return (
    <div>
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      <h2 className="mt-6 text-3xl">{t.groomers}</h2>
      <ul className="mt-4 grid gap-6" data-testid="groomers">
        {list.map((g) => (
          <li key={g.id} className="card" data-testid="groomer-row" data-name={g.name} data-active={g.active ? "1" : "0"} data-large={g.large ? "1" : "0"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-2xl">{g.name}{g.large ? " · XL" : ""}</h3>
              <div className="flex gap-2">
                <form action={groomerLargeAction.bind(null, lang, g.id, !g.large)}><button className={btn} data-testid="toggle-large">{t.toggleLarge}</button></form>
                <form action={groomerActiveAction.bind(null, lang, g.id, !g.active)}><button className={btn} data-testid="toggle-groomer">{g.active ? t.hide : t.show}</button></form>
              </div>
            </div>
            <form action={workDaysAction.bind(null, lang, g.id)} className="mt-6 grid gap-2">
              <p className="font-bold">{t.hours}</p>
              <p className="text-sm text-muted">{t.hint}</p>
              {[1, 2, 3, 4, 5, 6, 7].map((w) => {
                const r = g.days.find((x) => x.weekday === w);
                const f = (k: string, v: number | null | undefined, label: string) => <div key={k}><label className="sr-only" htmlFor={`${g.slug}-${k}${w}`}>{d.day[String(w) as "1"]} {label}</label><input id={`${g.slug}-${k}${w}`} name={`${k}${w}`} className="field" placeholder={label} defaultValue={v == null ? "" : formatMinute(v)} maxLength={5} data-testid={`${k}${w}`} /></div>;
                return <div key={w} className="grid grid-cols-[6rem_repeat(4,minmax(0,1fr))] items-center gap-2"><span className="font-bold">{d.day[String(w) as "1"]}</span>{f("s", r?.startMin, t.start)}{f("e", r?.endMin, t.end)}{f("bs", r?.breakStart, t.breakFrom)}{f("be", r?.breakEnd, t.breakTo)}</div>;
              })}
              <button className="btn w-fit" data-testid="save-hours">{d.admin.save}</button>
            </form>
            <h4 className="mt-6 text-xl">{t.timeOff}</h4>
            <ul className="mt-2 grid gap-2">{g.timeOff.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="timeoff-row"><span>{formatWhen(o.startsAt, lang)} → {formatWhen(o.endsAt, lang)}{o.reason ? ` · ${o.reason}` : ""}</span><form action={removeTimeOffAction.bind(null, lang, o.id)}><button className={btn}>{t.remove}</button></form></li>
            ))}</ul>
            <form action={timeOffAction.bind(null, lang, g.id)} className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
              <div><label className="label" htmlFor={`${g.slug}-from`}>{t.from}</label><input id={`${g.slug}-from`} name="from" type="datetime-local" className="field" required defaultValue={brusselsInput(now).slice(0, 11) + "09:00"} data-testid="off-from" /></div>
              <div><label className="label" htmlFor={`${g.slug}-to`}>{t.to}</label><input id={`${g.slug}-to`} name="to" type="datetime-local" className="field" required defaultValue={brusselsInput(now).slice(0, 11) + "18:00"} data-testid="off-to" /></div>
              <div><label className="label" htmlFor={`${g.slug}-reason`}>{t.reason}</label><input id={`${g.slug}-reason`} name="reason" className="field" maxLength={80} /></div>
              <button className="btn" data-testid="add-off">{t.addOff}</button>
            </form>
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-2xl">{t.addGroomer}</h2>
      <form action={createGroomerAction.bind(null, lang)} className="card mt-3 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="new-groomer">{t.name}</label><input id="new-groomer" name="name" className="field" required minLength={2} maxLength={80} /></div>
        <label className="check-row"><input type="checkbox" name="large" /><span>{t.large}</span></label>
        <button className="btn" data-testid="create-groomer">{t.addGroomer}</button>
      </form>

      <h2 className="mt-12 text-3xl">{t.stations}</h2>
      <ul className="mt-4 grid gap-3" data-testid="stations">
        {stations.map((s) => (
          <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 !py-3" data-testid="station-row" data-name={s.name} data-active={s.active ? "1" : "0"} data-big={s.big ? "1" : "0"}>
            <span className="font-bold">{s.name}{s.big ? " · XL" : ""}</span>
            <div className="flex gap-2">
              <form action={stationBigAction.bind(null, lang, s.id, !s.big)}><button className={btn} data-testid="toggle-big">{t.toggleBig}</button></form>
              <form action={stationActiveAction.bind(null, lang, s.id, !s.active)}><button className={btn} data-testid="toggle-station">{s.active ? t.hide : t.show}</button></form>
            </div>
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-2xl">{t.addStation}</h2>
      <form action={createStationAction.bind(null, lang)} className="card mt-3 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="new-station">{t.name}</label><input id="new-station" name="name" className="field" required minLength={2} maxLength={40} /></div>
        <label className="check-row"><input type="checkbox" name="big" /><span>{t.big}</span></label>
        <button className="btn" data-testid="create-station">{t.addStation}</button>
      </form>
    </div>
  );
}
