import type { Metadata } from "next";
import type { ReactNode } from "react";
import { getT } from "../server/session";
import "./globals.css";

export const metadata: Metadata = { title: "Planrail", robots: { index: false, follow: false } };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const { locale } = await getT();
  return (
    <html lang={locale}>
      <body>{children}</body>
    </html>
  );
}
