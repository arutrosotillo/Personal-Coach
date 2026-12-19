"use client";

import { Dumbbell, House, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

/**
 * Tres destinos. `also` son las pantallas de detalle que cuelgan de cada uno:
 * en ellas la pestaña de la que vienes sigue marcada.
 */
const DESTINATIONS = [
  { href: "/", label: "Hoy", icon: House, also: ["/progress"] },
  { href: "/train", label: "Entrenar", icon: Dumbbell, also: ["/program"] },
  { href: "/settings", label: "Ajustes", icon: Settings, also: ["/science"] },
] as const;

export function BottomNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Navegación principal"
      className="bg-background/95 supports-[backdrop-filter]:bg-background/80 fixed inset-x-0 bottom-0 z-40 backdrop-blur"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <ul className="mx-auto flex h-16 max-w-lg items-stretch">
        {DESTINATIONS.map(({ href, label, icon: Icon, also }) => {
          const active =
            (href === "/" ? pathname === "/" : pathname.startsWith(href)) ||
            also.some((prefix) => pathname.startsWith(prefix));
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full min-h-11 flex-col items-center justify-center gap-1 text-xs",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
