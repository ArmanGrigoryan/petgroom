import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { dur } from "@/lib/format";
import { services } from "@/lib/groom";
import { SIZES, serviceMinutes, servicePrice } from "@/lib/rules";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/services">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.servicesTitle, description: d.meta.servicesDesc, alternates: alternates(lang, "/services") };
}

export default async function Services({ params }: PageProps<"/[lang]/services">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const t = d.sv;
  const list = await services();
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <div className="mt-8 grid gap-6" data-testid="services">
        {list.map((s) => (
          <section key={s.id} className="card" data-testid="service" data-slug={s.slug} aria-labelledby={`s-${s.slug}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id={`s-${s.slug}`} className="text-2xl">{pick(s, "name", lang)}</h2>
              <Link className="btn btn-ghost !min-h-[38px] !px-4" href={`/${lang}/book?s=${s.id}`}>{t.book}</Link>
            </div>
            {s.scales ? (
              <table className="mt-3 w-full text-left">
                <caption className="sr-only">{pick(s, "name", lang)}</caption>
                <thead><tr className="border-b-2 border-line"><th scope="col" className="py-1">{t.size}</th><th scope="col">{t.time}</th><th scope="col">{t.price}</th></tr></thead>
                <tbody>{SIZES.map((z) => <tr key={z} className="border-b border-line"><th scope="row" className="py-1 font-bold">{d.size[z]}</th><td>{dur(serviceMinutes(s.baseMinutes, true, z, "SHORT"), d.fmt)}</td><td>{formatPrice(servicePrice(s.baseCents, true, z), lang)}</td></tr>)}</tbody>
              </table>
            ) : <p className="mt-2">{dur(s.baseMinutes, d.fmt)} · {formatPrice(s.baseCents, lang)} · {t.fixed}</p>}
          </section>
        ))}
      </div>
    </div>
  );
}
