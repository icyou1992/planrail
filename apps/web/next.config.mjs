const noStore = [
  { key: "Cache-Control", value: "no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
];
const common = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@planrail/outline", "@planrail/schedule"],
  poweredByHeader: false,
  reactStrictMode: true,
  async redirects() {
    return [{ source: "/timeline", destination: "/", permanent: false }];
  },
  async headers() {
    return [
      // 공유 링크 경로: 캐시·색인·리퍼러 전부 막는다(404 응답 포함).
      { source: "/s/:path*", headers: [...noStore, ...common] },
      { source: "/((?!s/).*)", headers: [...common, { key: "Referrer-Policy", value: "same-origin" }] },
    ];
  },
};
export default nextConfig;
