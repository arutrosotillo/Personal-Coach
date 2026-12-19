import { ChevronRight } from "lucide-react";
import Link from "next/link";

export interface LinkListItem {
  href: string;
  label: string;
  detail?: React.ReactNode;
  badge?: React.ReactNode;
}

/** Filas que llevan a otra pantalla, agrupadas en una sola superficie. */
export function LinkList({ items }: { items: readonly LinkListItem[] }) {
  return (
    <ul className="bg-card divide-border divide-y overflow-hidden rounded-2xl">
      {items.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            className="active:bg-muted/50 flex min-h-14 items-center gap-3 px-4 py-3"
          >
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 font-medium">
                {item.label}
                {item.badge}
              </span>
              {item.detail ? (
                <span className="text-muted-foreground tnum block text-xs">
                  {item.detail}
                </span>
              ) : null}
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
