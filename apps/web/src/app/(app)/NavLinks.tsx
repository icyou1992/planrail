"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks({ gantt, manage }: { gantt: string; manage: string }) {
  const path = usePathname();
  const current = (on: boolean) => (on ? ("page" as const) : undefined);
  return (
    <>
      <Link href="/" aria-current={current(path === "/")}>{gantt}</Link>
      <Link href="/manage" aria-current={current(path === "/manage" || path.startsWith("/templates"))}>{manage}</Link>
    </>
  );
}
