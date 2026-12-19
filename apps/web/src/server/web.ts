import { cookies, headers } from "next/headers";
import { pickLocale, translate, type Locale, type MessageKey } from "../lib/messages";

export async function getLocale(): Promise<Locale> {
  return pickLocale((await cookies()).get("lang")?.value, (await headers()).get("accept-language"));
}

export async function getT() {
  const locale = await getLocale();
  return { locale, t: (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars) };
}

export async function requestOrigin(): Promise<string> {
  if (process.env.PLANRAIL_PUBLIC_URL) return process.env.PLANRAIL_PUBLIC_URL.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("host") ?? "localhost:3100";
  return `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;
}
