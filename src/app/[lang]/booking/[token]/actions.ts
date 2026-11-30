"use server";

import { redirect } from "next/navigation";
import { cancelByToken } from "@/lib/groom";
import { AppError } from "@/lib/svc";

export async function cancelAction(lang: string, token: string) {
  try {
    await cancelByToken(token);
  } catch (e) {
    if (e instanceof AppError) redirect(`/${lang}/booking/${token}?err=${e.code}`);
    throw e;
  }
  redirect(`/${lang}/booking/${token}?cancelled=1`);
}
