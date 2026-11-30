"use server";

import { redirect } from "next/navigation";
import { createBooking } from "@/lib/groom";
import { AppError } from "@/lib/svc";

export type BookState = { error?: string; values?: { petName: string; name: string; email: string; phone: string; vaccinated: string } } | null;

export async function bookAction(lang: string, _p: BookState, fd: FormData): Promise<BookState> {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  let token = "";
  try {
    token = (await createBooking({ serviceIds: fd.getAll("s").map(String), size: s("size"), coat: s("coat"), nervous: s("nervous") === "on", petName: s("petName"), vaccinated: s("vaccinated") === "on", day: s("day"), startMin: s("startMin"), name: s("name"), email: s("email"), phone: s("phone"), website: String(fd.get("website") ?? "") })).token;
  } catch (e) {
    if (e instanceof AppError) return { error: e.code, values: { petName: s("petName"), name: s("name"), email: s("email"), phone: s("phone"), vaccinated: s("vaccinated") } }; // keep what was typed
    throw e;
  }
  redirect(`/${lang}/booking/${token}?new=1`);
}
