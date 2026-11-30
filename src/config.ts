import type { Role } from "@/lib/session";

/** The one project-specific file of the shell: brand, public navigation and the admin menu per role. */
export const brand = { name: "Borstel & Bad", initial: "B", tagline: "Dog grooming · Ghent" };

export const publicNav: { path: string; key: string }[] = [
  { path: "/services", key: "services" },
  { path: "/book", key: "book" },
  { path: "/contact", key: "contact" },
];

export function adminItems(role: Role): [string, string][] {
  const base: [string, string][] = [["", "dashboard"], ["/bookings", "bookings"], ["/messages", "messages"]];
  if (role === "OWNER") return [...base, ["/team", "team"], ["/services", "services"], ["/activity", "activity"]];
  return base;
}
