import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { BookingForm } from "./BookingForm";
import { addDays, dayString, parseDay, todayIn } from "@/lib/common";
import { dur } from "@/lib/format";
import { COATS, MAX_DAYS, MAX_SERVICES, SIZES, quoteGroom, validCoat, validSize, type Coat, type Size } from "@/lib/rules";
import { availability, services } from "@/lib/groom";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/book">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.bookTitle, description: d.meta.bookDesc, alternates: alternates(lang, "/book") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : []);

export default async function Book({ params, searchParams }: PageProps<"/[lang]/book">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.bk;
  const list = await services();
  const today = todayIn(new Date());
  const chosen = list.filter((s) => many(sp.s).includes(s.id));
  const size: Size = validSize(one(sp.size)) ? (one(sp.size) as Size) : "M";
  const coat: Coat = validCoat(one(sp.coat)) ? (one(sp.coat) as Coat) : "SHORT";
  const nervous = one(sp.nervous) === "on";
  const q = chosen.length ? quoteGroom(chosen, size, coat, nervous) : null;
  const day = parseDay(one(sp.day));
  const slots = q && day ? await availability({ serviceIds: chosen.map((c) => c.id), size, coat, nervous, day: dayString(day) }) : null;
  const heading = day ? new Intl.DateTimeFormat(`${lang}-BE`, { dateStyle: "full", timeZone: "UTC" }).format(day) : "";
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <form method="get" className="card mt-8 grid gap-4 sm:grid-cols-2">
        <fieldset className="sm:col-span-2">
          <legend className="label">{t.services}</legend>
          <div className="grid gap-2 sm:grid-cols-2" data-testid="service-list">
            {list.map((s) => <label key={s.id} className="check-row"><input type="checkbox" name="s" value={s.id} defaultChecked={chosen.some((c) => c.id === s.id)} data-slug={s.slug} /><span>{pick(s, "name", lang)}</span></label>)}
          </div>
        </fieldset>
        <div><label className="label" htmlFor="size">{t.size}</label><select id="size" name="size" className="field" defaultValue={size} data-testid="pick-size">{SIZES.map((z) => <option key={z} value={z}>{d.size[z]}</option>)}</select></div>
        <div><label className="label" htmlFor="coat">{t.coat}</label><select id="coat" name="coat" className="field" defaultValue={coat} data-testid="pick-coat">{COATS.map((c) => <option key={c} value={c}>{d.coat[c]}</option>)}</select></div>
        <label className="check-row sm:col-span-2"><input type="checkbox" name="nervous" defaultChecked={nervous} data-testid="pick-nervous" /><span>{t.nervous}</span></label>
        <div><label className="label" htmlFor="day">{t.day}</label><input id="day" name="day" type="date" className="field" min={dayString(today)} max={dayString(addDays(today, MAX_DAYS))} defaultValue={day ? dayString(day) : ""} required data-testid="pick-day" /></div>
        <div className="flex items-end"><button className="btn w-fit" data-testid="show-times">{t.show}</button></div>
      </form>
      {(chosen.length > MAX_SERVICES || (day && !q)) && <p className="err mt-4" role="alert" data-testid="pick-error">{t.pickOne}</p>}
      {q && <p className="mt-4 font-bold" data-testid="groom-total">{t.total.replace("{time}", dur(q.minutes, d.fmt)).replace("{price}", formatPrice(q.cents, lang))}</p>}
      {slots && day && q && (
        <section className="mt-6" aria-labelledby="times" data-testid="times">
          <h2 id="times" className="text-2xl">{t.times.replace("{day}", heading)}</h2>
          {slots.length === 0 ? <p className="mt-3 text-muted" data-testid="no-slots">{size === "XL" ? t.xlFull + " " : ""}{t.noSlots}</p> : <BookingForm lang={lang} serviceIds={chosen.map((c) => c.id)} size={size} coat={coat} nervous={nervous} day={dayString(day)} slots={slots.map((x) => x.minute)} t={t} errors={d.bkerr} />}
        </section>
      )}
    </div>
  );
}
