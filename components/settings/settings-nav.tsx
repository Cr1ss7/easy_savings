"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const TABS = [
  { href: "/configuracion/datos", label: "Datos y Excel" },
  { href: "/configuracion/seguridad", label: "Seguridad" },
] as const;

/** Pestañas de Ajustes. Marca la actual con aria-current (no solo con color). */
export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Ajustes" className="flex gap-1 border-b text-sm">
      {TABS.map((tab) => {
        const current = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 ${
              current
                ? "border-primary text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground border-transparent"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
