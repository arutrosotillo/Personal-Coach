import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";

import { cn } from "@/lib/utils";

export type HomeTone = "weight" | "strength" | "food" | "stage";

const TONE: Record<HomeTone, string> = {
  weight: "bg-tone-weight/15 text-tone-weight",
  strength: "bg-tone-strength/15 text-tone-strength",
  food: "bg-tone-food/15 text-tone-food",
  stage: "bg-tone-stage/15 text-tone-stage",
};

export function ToneIcon({
  icon: Icon,
  tone,
}: {
  icon: LucideIcon;
  tone: HomeTone;
}) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-full",
        TONE[tone],
      )}
    >
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

/**
 * Una tarjeta de la pantalla de inicio: icono, nombre y UNA cosa que leer.
 *
 * Con `href` la tarjeta entera se toca (el enlace del título se estira sobre
 * ella), pero para un lector de pantalla sigue siendo un enlace con su nombre y
 * no un bloque de texto entero leído como enlace.
 */
export function HomeCard({
  icon,
  tone,
  title,
  meta,
  href,
  children,
}: {
  icon: LucideIcon;
  tone: HomeTone;
  title: string;
  meta?: React.ReactNode;
  href?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      data-slot="card"
      className="bg-card has-[a:active]:bg-muted/60 relative rounded-2xl p-4"
    >
      <div className="mb-3 flex items-center gap-3">
        <ToneIcon icon={icon} tone={tone} />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">
          {href ? (
            <Link href={href} className="after:absolute after:inset-0">
              {title}
            </Link>
          ) : (
            title
          )}
        </h2>
        {meta ? (
          <span className="text-muted-foreground tnum shrink-0 text-xs">
            {meta}
          </span>
        ) : null}
        {href ? (
          <ChevronRight
            className="text-muted-foreground -ml-1 size-4 shrink-0"
            aria-hidden
          />
        ) : null}
      </div>
      {children}
    </section>
  );
}
