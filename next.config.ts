import type { NextConfig } from "next";

/**
 * Cabeceras de seguridad estáticas. La Content-Security-Policy es dinámica
 * (lleva un nonce por petición) y se aplica en `proxy.ts`.
 */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Aislamiento entre orígenes: no se carga ningún subrecurso ajeno (la CSP ya
  // solo permite 'self', data: y blob:; Supabase se llama con fetch CORS).
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

const nextConfig: NextConfig = {
  // Todas las páginas son privadas y por usuario: se renderizan dinámicamente
  // en cada petición, lo que permite una CSP estricta con nonce. Por eso
  // Cache Components queda desactivado (un "static shell" no puede llevar nonce).
  cacheComponents: false,
  poweredByHeader: false,
  reactStrictMode: true,
  // Sin source maps del navegador en producción (no se expone el código fuente).
  productionBrowserSourceMaps: false,
  experimental: {
    serverActions: {
      // Las acciones del editor envían unos pocos bytes; la más grande es la
      // importación de UN mes de Excel (el archivo se lee en el navegador y se
      // envía mes a mes, en JSON). Peor caso con los límites de la BD (300
      // partidas + 50 categorías + 60 líneas de ingreso, nombres de 80
      // caracteres multibyte) ≈ 120 KB; un mes real pesa 5–15 KB. 256 KB deja
      // margen y sigue muy por debajo del 1 MB por defecto (superficie de DoS).
      // Sin allowedOrigins extra: Next.js rechaza las peticiones cuyo Origin no
      // coincide con el Host (CSRF).
      bodySizeLimit: "256kb",
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // robots.txt no pasa por el proxy (no lleva la CSP con nonce): CSP estática mínima.
      {
        source: "/robots.txt",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
