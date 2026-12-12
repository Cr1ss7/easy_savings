import { LogOut, Settings, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";

import { signOutAction } from "./actions";

interface NavItem {
  href: string;
  label: string;
  /** En el celular no se muestra (el logo ya lleva a Inicio). */
  hideOnMobile?: boolean;
  /** En el celular se muestra solo el icono (el texto queda para lectores de pantalla). */
  mobileIcon?: LucideIcon;
}

const NAV: NavItem[] = [
  { href: "/", label: "Inicio", hideOnMobile: true },
  { href: "/presupuesto", label: "Presupuesto" },
  { href: "/historial", label: "Historial" },
  { href: "/educacion", label: "Aprende" },
  { href: "/configuracion/datos", label: "Ajustes", mobileIcon: Settings },
];

export default async function AppLayout({ children }: LayoutProps<"/">) {
  // Defensa en profundidad: además del proxy, el layout y CADA página verifican.
  const { user } = await requireUser();

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <a
        href="#contenido"
        className="focus:bg-background sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:px-3 focus:py-2"
      >
        Saltar al contenido
      </a>
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-4 px-4">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <Wallet className="size-5" aria-hidden="true" />
            <span className="hidden sm:inline">Mis Finanzas</span>
          </Link>
          <nav
            aria-label="Principal"
            className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-sm"
          >
            {NAV.map((item) => {
              const Icon = item.mobileIcon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`text-muted-foreground hover:bg-muted hover:text-foreground flex shrink-0 items-center rounded-md px-1.5 py-1.5 sm:px-2 ${item.hideOnMobile ? "max-sm:hidden" : ""}`}
                >
                  {Icon ? <Icon className="size-4 sm:hidden" aria-hidden="true" /> : null}
                  <span className={Icon ? "max-sm:sr-only" : undefined}>{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <span className="text-muted-foreground hidden max-w-48 truncate text-sm md:inline">
            {user.fullName ?? user.email}
          </span>
          <form action={signOutAction}>
            <Button type="submit" variant="ghost" size="sm" aria-label="Cerrar sesión">
              <LogOut aria-hidden="true" />
              <span className="hidden sm:inline">Salir</span>
            </Button>
          </form>
        </div>
      </header>
      <main id="contenido" className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">
        {children}
      </main>
    </div>
  );
}
