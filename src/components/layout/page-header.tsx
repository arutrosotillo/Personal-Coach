import { ChevronLeft } from "lucide-react";
import Link from "next/link";

/** Cabecera de una pantalla de detalle: volver, título y una línea de contexto. */
export function PageHeader({
  title,
  subtitle,
  back,
}: {
  title: string;
  subtitle?: React.ReactNode;
  back: { href: string; label: string };
}) {
  return (
    <header className="mb-5">
      <Link
        href={back.href}
        className="text-muted-foreground -ml-1 inline-flex min-h-11 items-center gap-0.5 pr-3 text-sm"
      >
        <ChevronLeft className="size-4" aria-hidden />
        {back.label}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {subtitle ? (
        <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p>
      ) : null}
    </header>
  );
}
