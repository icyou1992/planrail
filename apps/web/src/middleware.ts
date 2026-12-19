import { NextResponse, type NextRequest } from "next/server";
import { guard } from "./lib/guard";

export function middleware(req: NextRequest) {
  const status = guard(
    { pathname: req.nextUrl.pathname, method: req.method, host: req.headers.get("host"), hasActionHeader: req.headers.has("next-action") },
    { publicUrl: process.env.PLANRAIL_PUBLIC_URL, allowedHosts: process.env.PLANRAIL_ALLOWED_HOSTS },
  );
  if (status === null) return NextResponse.next();
  const reason = status === 405 ? "This link is read-only." : "Unknown host name. Set PLANRAIL_PUBLIC_URL or PLANRAIL_ALLOWED_HOSTS.";
  return new NextResponse(reason, { status, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
