# Borstel & Bad – pet grooming booking (Ghent)

A demo dog-grooming salon in three languages with real online booking. Time and price depend on the dog's size and coat, extra-large dogs need the large-dog groomer and the big tub, and the salon takes at most three extra-large dogs a day.

The salon, prices and people are fictional. No emails are sent.

## Features

**Public site (EN / NL / FR)**
- Home, services with time and price per size, contact form, privacy page (placeholder).
- **Booking:** pick one to three different services, the dog's size and coat, "my dog is nervous" (+30 minutes) and a day. The total time and price are shown. Free times need a groomer **and** a station at the same time, on a 15-minute grid, with a 15-minute cleaning buffer after each dog. At least two hours of notice, up to 45 days ahead; closed on Belgian public holidays.
- **Rules at booking:** the vaccination box is required; at most three open bookings per email; honeypot against bots; typed values stay in the form after an error.
- **Extra-large dogs** need a groomer with the large-dog skill and the big tub; the salon takes at most three a day.
- **Private booking page** (noindex): dog, groomer and station, services, duration, total and a cancel button that works up to 24 hours before.
- The sitemap lists public pages only; booking links, admin and login are noindex and excluded.

**Admin (`/{lang}/admin`, roles OWNER and STAFF)**
- Dashboard (dogs today, upcoming, extra-large dogs today, takings this month), bookings per day with Completed / No-show / Cancel, messages inbox.
- Owner only: groomers (large-dog skill, weekly hours with break, time off), stations (big tub flag), services (three languages, minutes, price, scales with size), activity log.

## Rules (tested)
- **No double booking:** two database exclusion constraints, one per groomer and one per station, on the booked time plus the cleaning buffer; a per-day lock and a re-check inside it. Three visitors racing for one time with two groomers: two win, the third is told it was just taken.
- Time and price are computed on the server from the service, size and coat (rounded up to 15 minutes), and stored as a snapshot on the booking.
- The extra-large daily cap is counted inside the same lock, so it cannot be beaten by parallel requests.
- Cancelling needs 24 hours (exactly 24 is allowed). Staff can complete or mark no-show only after the start; status changes are guarded updates.
- A groomer or station with upcoming bookings cannot be hidden; the large-dog skill or the big tub cannot be removed while an extra-large dog is booked with them; working days cannot shrink and time off cannot cover bookings.
- Times are real instants in Brussels time (summer/winter safe).

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 7 · Auth.js v5 · Zod · Vitest · Playwright. Domain code: `src/lib/rules.ts` (pure) and `src/lib/groom.ts` (service). Dictionaries are generated from `scripts/dictionary.py`.

## Run locally
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed          # demo data; also resets it (dates relative to today)
npm run dev
```
Demo logins (fake, password `demo1234`): `owner@petgroom.demo`, `staff@petgroom.demo`. Demo booking page: `/en/booking/demo-booking-token`.

## Tests
```bash
npx vitest run              # 11 rule unit tests + 10 integration tests (use the configured database)
npm run build && npx playwright test
BASE_URL=https://your-deployment.vercel.app npx playwright test
node scripts/check-i18n.mjs
```

## Deploy
Vercel (Hobby) + Neon (free Postgres). Set `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `NEXT_PUBLIC_SITE_URL`.

## Limitations
No emails or payments (you pay in the salon), no rescheduling (cancel and book again), one groomer and one station per dog, one location.
