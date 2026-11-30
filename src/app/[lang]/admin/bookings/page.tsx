import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { statusAction } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { addDays, brusselsToUtc, dayString, parseDay, todayIn } from "@/lib/common";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatPrice, formatTime, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Bookings({ params, searchParams }: PageProps<"/[lang]/admin/bookings">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER", "STAFF"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.bk;
  const now = new Date();
  const day = parseDay(typeof sp.day === "string" ? sp.day : "") ?? todayIn(now);
  const ds = dayString(day);
  const rows = await db.booking.findMany({
    where: { startsAt: { gte: brusselsToUtc(`${ds}T00:00`)!, lt: brusselsToUtc(`${dayString(addDays(day, 1))}T00:00`)! } },
    orderBy: { startsAt: "asc" },
    include: { groomer: { select: { name: true } }, station: { select: { name: true } }, customer: { select: { name: true, email: true } }, services: { include: { service: true } } },
  });
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  return (
    <div>
      <AutoRefresh seconds={20} />
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="day">{t.day}</label><input id="day" name="day" type="date" className="field" defaultValue={ds} data-testid="admin-day" /></div>
        <button className="btn" data-testid="admin-show">{t.show}</button>
      </form>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      {rows.length === 0 ? <p className="mt-6 text-muted" data-testid="none">{t.none}</p> : (
        <ul className="mt-6 grid gap-3" data-testid="bookings">
          {rows.map((b) => (
            <li key={b.id} className="card flex flex-wrap items-center justify-between gap-3 !py-3" data-testid="booking-row" data-status={b.status} data-customer={b.customer.email} data-size={b.size}>
              <div>
                <p><strong>{formatTime(b.startsAt, lang)}</strong> · {b.petName} ({d.size[b.size]}{b.nervous ? ", ⚠" : ""}) · {b.services.map((i) => pick(i.service, "name", lang)).join(" + ")}</p>
                <p className="byline">{t.on.replace("{groomer}", b.groomer.name).replace("{station}", b.station.name)} · {b.customer.name} · {b.customer.email} · {formatPrice(b.totalCents, lang)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip">{d.bm.status[b.status]}</span>
                {b.status === "CONFIRMED" && b.startsAt <= now && <form action={statusAction.bind(null, lang, b.id, "COMPLETED", ds)}><button className={btn} data-testid="complete">{t.complete}</button></form>}
                {b.status === "CONFIRMED" && b.startsAt <= now && <form action={statusAction.bind(null, lang, b.id, "NO_SHOW", ds)}><button className={btn} data-testid="noshow">{t.noShow}</button></form>}
                {b.status === "CONFIRMED" && <form action={statusAction.bind(null, lang, b.id, "CANCELLED", ds)}><button className={btn} data-testid="cancel">{t.cancel}</button></form>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
