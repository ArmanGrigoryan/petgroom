# PROJECT_STATUS – 045 Borstel & Bad (Pet Grooming Booking Platform)

**Status:** complete except the limitations below.

## Links
- Repo: https://github.com/ArmanGrigoryan/petgroom (branch `main`)
- Live demo: https://petgroom-one.vercel.app (Vercel Hobby + Neon free Postgres)
- Demo logins (fake, password `demo1234`): `owner@petgroom.demo`, `staff@petgroom.demo`; booking page `/en/booking/demo-booking-token`

## Architecture
Service / Groomer (large-dog skill) / Station (big tub) / WorkDay / TimeOff / Customer / Booking + BookingService (time and price snapshot) plus the shell (User, Message, ActivityLog). Pure rules in `src/lib/rules.ts` (time and price by size and coat, nervous extra, one to three services, groomer and station choice, 15-minute grid with cleaning buffer, extra-large cap, holidays with computed Easter, Brussels time with DST, lead time and 45-day window, 24-hour cancel window); `src/lib/groom.ts` is the service layer (availability needing a groomer and a station together, per-day lock plus re-check, status-guarded updates, admin guards). Database: two exclusion constraints (per groomer, per station) on the booked time plus buffer, and CHECKs.

## Verified (actually run)
- `npx vitest run`: 21 passed (11 rules, 10 integration: availability with groomer and station, booking and price snapshot, racers, extra-large cap, vaccination and validation, cancel and close rules, admin guards).
- Playwright e2e locally: 6 passed (languages, SEO files, JSON-LD, noindex booking pages; time and price by size and coat, nervous extra, vaccination required with values kept, booking and cancelling, four services refused; three visitors one time; extra-large cap; 24-hour cancel rule and staff closing; roles and admin guards).
- Playwright e2e against the production URL: 6 passed.
- `npm run build`, `npx tsc --noEmit`, `npx eslint src prisma e2e` clean; `node scripts/check-i18n.mjs` ok (200 keys per language). axe-core: 0 violations on /en /nl /fr, services, book (English and Dutch), contact, login, privacy and the private booking page.

## Known limitations
- No emails, payments or rescheduling; one groomer and one station per dog; one location.
- Lighthouse not run. Demo and production share one Neon database; `npx prisma db seed` resets it.
