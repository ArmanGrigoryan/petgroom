import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { cancelAction } from "./actions";
import { dur } from "@/lib/format";
import { canCancel } from "@/lib/rules";
import { bookingByToken } from "@/lib/groom";
import { formatPrice, formatWhen, pick } from "@/lib/site";

export const dynamic = "force-dynamic";
// Private link: never indexed.
export const metadata: Metadata = { title: "Booking", robots: { index: false, follow: false } };

export default async function BookingPage({ params, searchParams }: PageProps<"/[lang]/booking/[token]">) {
  const { lang, token } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const b = await bookingByToken(token);
  if (!b) notFound();
  const d = await getDictionary(lang);
  const t = d.bm;
  const open = b.status === "CONFIRMED";
  const err = typeof sp.err === "string" ? sp.err : null;
  const cancellable = open && canCancel(b.startsAt, new Date());
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      {sp.new && <p className="card mt-4" role="status" data-testid="new-note">{t.newNote}</p>}
      {sp.cancelled && <p className="mt-4 font-bold text-ok" role="status" data-testid="cancelled-note">{t.cancelled}</p>}
      {err && <p className="err mt-4" role="alert" data-testid="booking-error">{(t.err as Record<string, string>)[err] ?? t.err.BAD_STATE}</p>}
      <p className="mt-4"><span className="chip" data-testid="booking-status" data-status={b.status}>{t.status[b.status]}</span></p>
      <dl className="card mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="text-muted">{t.when}</dt><dd data-testid="booking-when">{formatWhen(b.startsAt, lang)}</dd>
        <dt className="text-muted">{t.dog}</dt><dd data-testid="booking-dog">{b.petName} · {d.size[b.size]} · {d.coat[b.coat]}{b.nervous ? " · ⚠" : ""}</dd>
        <dt className="text-muted">{t.groomer}</dt><dd>{b.groomer.name} · {b.station.name}</dd>
        <dt className="text-muted">{t.services}</dt><dd><ul data-testid="booking-services">{b.services.map((x) => <li key={x.id}>{pick(x.service, "name", lang)} <span className="byline">· {dur(x.minutes, d.fmt)}</span></li>)}</ul></dd>
        <dt className="text-muted">{t.duration}</dt><dd data-testid="booking-duration">{dur(b.totalMinutes, d.fmt)}</dd>
        <dt className="text-muted">{t.total}</dt><dd data-testid="booking-total">{formatPrice(b.totalCents, lang)}</dd>
      </dl>
      {open && (cancellable ? (
        <form action={cancelAction.bind(null, lang, token)} className="mt-6"><button className="btn btn-ghost" data-testid="cancel-booking">{t.cancel}</button></form>
      ) : <p className="mt-6 text-muted" data-testid="too-late">{t.late}</p>)}
    </div>
  );
}
