import { expect, test, type Browser, type Page } from "@playwright/test";
import { bookingDay, cleanup, fillXl, insertBooking, timeOffDay } from "./db";

const stamp = String(Date.now()).slice(-6);
test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await cleanup();
});

const login = async (page: Page, who: string) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill(`${who}@petgroom.demo`);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/admin$/);
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();

const FIXED = ["1-1", "5-1", "7-21", "8-15", "11-1", "11-11", "12-25"];
/** A day 7 to 40 days ahead with the given weekday (0 = Sunday), no fixed holiday, not the seeded time-off day. */
async function nextDay(weekday: number): Promise<string> {
  const off = await timeOffDay();
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  for (let n = 7; n <= 40; n++) {
    const d = new Date(`${base}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    const md = `${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
    const iso = d.toISOString().slice(0, 10);
    if (d.getUTCDay() === weekday && iso !== off && !FIXED.includes(md)) return iso;
  }
  throw new Error("no day");
}

/** Opens the booking page with the given services (by slug), size, coat, nervous flag and day. */
async function openTimes(page: Page, slugs: string[], size: string, coat: string, day: string, nervous = false, expectTimes = true) {
  await page.goto("/en/book");
  for (const s of slugs) await page.locator(`input[name=s][data-slug="${s}"]`).check();
  await page.getByTestId("pick-size").selectOption(size);
  await page.getByTestId("pick-coat").selectOption(coat);
  if (nervous) await page.getByTestId("pick-nervous").check();
  await page.getByTestId("pick-day").fill(day);
  await page.getByTestId("show-times").click();
  if (expectTimes) await expect(page.getByTestId("slots")).toBeVisible();
}
const fill = async (page: Page, pet: string, name: string, email: string) => {
  await page.locator("#petName").fill(pet);
  await page.locator("#name").fill(name);
  await page.locator("#email").fill(email);
};

test("public site: languages, SEO files, structured data; private booking pages are noindex", async ({ page, request }) => {
  await page.goto("/nl");
  await expect(page.getByTestId("hero-book")).toBeVisible();
  await page.goto("/en/services");
  await expect(page.getByTestId("service")).toHaveCount(5);
  await expect(page.locator('[data-testid=service][data-slug="bath"] tbody tr')).toHaveCount(4); // one row per size
  await page.goto("/fr/services");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /*/booking/");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/en/book");
  expect(sitemap).not.toContain("/booking/");
  await page.goto("/en");
  expect(await page.locator('script[type="application/ld+json"]').first().textContent()).toContain("PetStore");
  expect(await (await request.get("/en/booking/demo-booking-token")).text()).toContain("noindex");
  expect((await request.get("/en/booking/does-not-exist")).status()).toBe(404);
});

test("time and price follow size and coat; the vaccination box is required; booking and cancelling work", async ({ page }) => {
  const day = await nextDay(3);
  await openTimes(page, ["bath", "nails"], "M", "LONG", day);
  await expect(page.getByTestId("groom-total")).toContainText("1 h 30 min"); // bath 75 + nails 15
  await expect(page.getByTestId("groom-total")).toContainText("60"); // 48 + 12
  await page.getByTestId("pick-nervous").check();
  await page.getByTestId("show-times").click();
  await expect(page.getByTestId("groom-total")).toContainText("2 h"); // + 30 minutes for a nervous dog
  await page.locator(".slot").last().click();
  await fill(page, "Bobbie", "E2E Owner", `owner${stamp}@e2e.example`);
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-error")).toContainText("vaccinat");
  await expect(page.locator("#petName")).toHaveValue("Bobbie"); // typed values survive the error
  await page.getByTestId("vaccinated").check();
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/booking\//);
  await expect(page.getByTestId("booking-services").locator("li")).toHaveCount(2);
  await expect(page.getByTestId("booking-duration")).toContainText("2 h");
  await expect(page.getByTestId("booking-dog")).toContainText("Bobbie");
  await page.getByTestId("cancel-booking").click();
  await expect(page.getByTestId("cancelled-note")).toBeVisible();
  await expect(page.getByTestId("booking-status")).toHaveAttribute("data-status", "CANCELLED");
  // four services are refused
  await openTimes(page, ["bath", "full-groom", "nails", "deshed"], "M", "SHORT", day, false, false);
  await expect(page.getByTestId("pick-error")).toBeVisible();
});

test("three visitors, one time: two groomers take the first two, the third is told it was just taken", async ({ page, browser }) => {
  const day = await nextDay(3);
  const second = await newPage(browser);
  const third = await newPage(browser);
  const all = [page, second, third];
  for (const p of all) await openTimes(p, ["nails"], "S", "SHORT", day);
  for (const p of all) await p.locator(".slot", { hasText: /^14:00$/ }).click(); // both groomers work then
  for (const [i, p] of all.entries()) {
    await fill(p, `Dog${i}`, `E2E Visitor ${i}`, `v${i}-${stamp}@e2e.example`);
    await p.getByTestId("vaccinated").check();
  }
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/booking\//);
  await second.getByTestId("book-submit").click();
  await expect(second).toHaveURL(/\/en\/booking\//);
  await third.getByTestId("book-submit").click();
  await expect(third.getByTestId("book-error")).toContainText("just taken");
});

test("extra-large dogs: at most three a day; a full day shows no times", async ({ page }) => {
  const day = await nextDay(6); // Saturday: only Lisa works
  await openTimes(page, ["bath"], "XL", "SHORT", day);
  await expect(page.getByTestId("slots")).toBeVisible(); // nobody has booked yet
  await fillXl(day);
  await openTimes(page, ["bath"], "XL", "SHORT", day, false, false);
  await expect(page.getByTestId("no-slots")).toContainText("three extra-large dogs");
  await openTimes(page, ["bath"], "L", "SHORT", day); // a large dog still fits that day
});

test("cancelling closes 24 hours before; staff close bookings only after they started", async ({ page, browser }) => {
  const soon = await insertBooking(`soon${stamp}@e2e.example`, 23 * 60, "soon");
  await page.goto(`/en/booking/${soon}`);
  await expect(page.getByTestId("too-late")).toBeVisible();
  await expect(page.getByTestId("cancel-booking")).toHaveCount(0);
  const later = await insertBooking(`later${stamp}@e2e.example`, 26 * 60, "later");
  await page.goto(`/en/booking/${later}`);
  await expect(page.getByTestId("cancel-booking")).toBeVisible();
  const gone = await insertBooking(`gone${stamp}@e2e.example`, -300, "gone");
  const admin = await newPage(browser);
  await login(admin, "staff");
  await admin.goto(`/en/admin/bookings?day=${await bookingDay(gone)}`);
  await admin.locator("[data-testid=booking-row]", { hasText: `gone${stamp}@e2e.example` }).getByTestId("noshow").click();
  await expect(admin.locator("[data-testid=booking-row]", { hasText: `gone${stamp}@e2e.example` })).toHaveAttribute("data-status", "NO_SHOW");
  await admin.goto(`/en/admin/bookings?day=${await bookingDay(soon)}`);
  await expect(admin.locator("[data-testid=booking-row]", { hasText: `soon${stamp}@e2e.example` }).getByTestId("complete")).toHaveCount(0);
});

test("roles: staff cannot open the team page; the owner manages groomers, stations and services with guards", async ({ browser }) => {
  const staff = await newPage(browser);
  await login(staff, "staff");
  await staff.goto("/en/admin/team");
  await expect(staff).toHaveURL(/forbidden/);
  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/team");
  // Lisa has an extra-large dog coming: she can be neither hidden nor lose the large-dog skill
  await owner.locator('[data-testid=groomer-row][data-name="Lisa"]').getByTestId("toggle-groomer").click();
  await expect(owner.getByTestId("flash-error")).toContainText("clash");
  await owner.goto("/en/admin/team"); // clear the first message so the next one is really new
  await owner.locator('[data-testid=groomer-row][data-name="Lisa"]').getByTestId("toggle-large").click();
  await expect(owner.getByTestId("flash-error")).toContainText("clash");
  // a new groomer and a new station
  await owner.goto("/en/admin/team");
  await owner.locator("#new-groomer").fill(`E2E Groomer ${stamp}`);
  await owner.getByTestId("create-groomer").click();
  await expect(owner.locator(`[data-testid=groomer-row][data-name="E2E Groomer ${stamp}"]`)).toBeVisible();
  await owner.locator("#new-station").fill(`E2E Table ${stamp}`);
  await owner.getByTestId("create-station").click();
  await expect(owner.locator(`[data-testid=station-row][data-name="E2E Table ${stamp}"]`)).toBeVisible();
  // a wrong time changes nothing
  const row = owner.locator(`[data-testid=groomer-row][data-name="E2E Groomer ${stamp}"]`);
  await owner.goto("/en/admin/team");
  await row.getByTestId("s1").fill("9am");
  await row.getByTestId("e1").fill("17:00");
  await row.getByTestId("save-hours").click();
  await expect(owner.getByTestId("flash-error")).toBeVisible();
  // a service
  await owner.goto("/en/admin/services");
  const f = owner.locator("form", { has: owner.getByTestId("service-create") });
  await f.locator("[name=nameEn]").fill(`E2E Service ${stamp}`);
  await f.locator("[name=nameNl]").fill("E2E Dienst");
  await f.locator("[name=nameFr]").fill("E2E Service");
  await f.locator("[name=baseMinutes]").fill("30");
  await f.locator("[name=price]").fill("25");
  await f.getByTestId("service-create").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  await owner.goto("/en/services");
  await expect(owner.getByRole("heading", { name: `E2E Service ${stamp}` })).toBeVisible();
});
