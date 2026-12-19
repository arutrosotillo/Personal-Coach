import { ChevronRight } from "lucide-react";
import Link from "next/link";

import { formatKcal } from "@/lib/cycle-labels";
import type { HomeView } from "@/server/services/home.service";

interface Notice {
  href: string;
  title: string;
  detail: string;
}

/**
 * Solo lo que pide una decisión. "Todo va bien" no es un aviso: una portada que
 * siempre dice algo enseña a no leerla.
 */
function collect(view: HomeView): Notice[] {
  const { week, scale, adjustment, training, cycle } = view;
  const notices: Notice[] = [];
  if (week?.active) {
    notices.push({
      href: `/train/session/${week.active.id}`,
      title: "Tienes una sesión a medias",
      detail: `${week.active.templateName} · ${week.active.doneSets} de ${week.active.totalSets} series`,
    });
  }
  if (scale.needsReauth) {
    notices.push({
      href: "/settings#withings",
      title: "Vuelve a conectar Withings",
      detail: "El permiso ha caducado y tus pesajes no están llegando.",
    });
  }
  if (training?.fatigue.jointPain.level === "ACTION") {
    notices.push({
      href: "/train",
      title: "Cuida la articulación",
      detail: "Has apuntado dolor articular alto hace poco. Mira qué hacer.",
    });
  }
  if (training?.fatigue.decision === "DELOAD_RECOMMENDED") {
    notices.push({
      href: "/train",
      title: "Te vendría bien una descarga",
      detail: "Mira por qué y qué haría. Lo decides tú.",
    });
  }
  if (adjustment?.proposal) {
    notices.push({
      href: "/progress#calorias",
      title: `Propuesta: ${formatKcal(adjustment.proposal.kcal)} kcal al día`,
      detail: adjustment.title,
    });
  }
  if (cycle.composition && cycle.composition.level !== "NONE") {
    notices.push({
      href: "/progress#ciclo",
      title: cycle.composition.title,
      detail: "Revisa las señales y decide si sigues igual.",
    });
  }
  return notices;
}

export function Notices({ view }: { view: HomeView }) {
  const notices = collect(view);
  if (notices.length === 0) return null;
  return (
    <ul className="space-y-2" aria-label="Pendiente de ti">
      {notices.map((n) => (
        <li key={n.title}>
          <Link
            href={n.href}
            className="border-primary/40 bg-primary/10 flex min-h-14 items-center gap-3 rounded-2xl border px-4 py-3"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{n.title}</span>
              <span className="text-muted-foreground tnum block text-xs">
                {n.detail}
              </span>
            </span>
            <ChevronRight
              className="text-muted-foreground size-4 shrink-0"
              aria-hidden
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
