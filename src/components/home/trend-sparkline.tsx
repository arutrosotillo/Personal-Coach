import { diffDays } from "@/core/dates";

export interface SparkPoint {
  localDate: string;
  /** Lo medido ese día. */
  raw: number;
  /** La tendencia en ese día. */
  trend: number;
}

const W = 320;
const H = 84;
const PAD = 6;
/** Igual que en la curva completa: sin datos en 10 días no se unen puntos. */
const GAP_BREAK_DAYS = 10;

/**
 * Curva pequeña, sin ejes: enseña la forma, no las cifras (para eso está el
 * número grande y la pantalla de detalle). El eje X es tiempo real.
 */
export function TrendSparkline({
  points,
  color,
  minSpan,
  label,
}: {
  points: readonly SparkPoint[];
  /** Variable CSS del color, p. ej. `var(--tone-weight)`. */
  color: string;
  /** Alto mínimo de la escala: sin él, una serie plana parece una montaña. */
  minSpan: number;
  label: string;
}) {
  if (points.length < 2) return null;
  const first = points[0].localDate;
  const days = Math.max(
    1,
    diffDays(first, points[points.length - 1].localDate),
  );
  const trends = points.map((p) => p.trend);
  const mid = (Math.min(...trends) + Math.max(...trends)) / 2;
  const span = Math.max(
    (Math.max(...trends) - Math.min(...trends)) * 1.6,
    minSpan,
  );
  const x = (d: string) => PAD + (diffDays(first, d) / days) * (W - PAD * 2);
  const y = (v: number) =>
    Math.min(
      Math.max(H / 2 - ((v - mid) / span) * (H - PAD * 2), PAD),
      H - PAD,
    );

  const segments: SparkPoint[][] = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    const gap = diffDays(points[i - 1].localDate, points[i].localDate);
    if (gap > GAP_BREAK_DAYS) segments.push([]);
    segments[segments.length - 1].push(points[i]);
  }
  const last = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label={label}
    >
      {points.map((p) => (
        <circle
          key={p.localDate}
          cx={x(p.localDate)}
          cy={y(p.raw)}
          r="1.8"
          fill={color}
          opacity="0.35"
        />
      ))}
      {segments.map((seg) => (
        <polyline
          key={seg[0].localDate}
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={seg.map((p) => `${x(p.localDate)},${y(p.trend)}`).join(" ")}
        />
      ))}
      <circle cx={x(last.localDate)} cy={y(last.trend)} r="4" fill={color} />
    </svg>
  );
}
