"use client";

import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import type { BodyFatPoint, SmoothedPoint } from "@/core/body";
import { addDays, diffDays } from "@/core/dates";
import { formatNumber, formatShortDate } from "@/lib/body-labels";

/**
 * Curva de peso y, si hay lecturas, la del % de grasa justo debajo: medido
 * como puntos, EMA como línea.
 *
 * SVG a mano, sin librería: dos paneles y una escala de tiempo no justifican
 * una dependencia de charting en un proyecto que no tiene ninguna.
 *
 * DECISIONES QUE IMPORTAN:
 *
 *   · El % de grasa va en SU panel, no encima del peso. Kilos y porcentaje no
 *     comparten escala, y con dos ejes superpuestos el cruce de las líneas
 *     dependería de cómo se estire cada uno: insinuaría una relación que no
 *     está en los datos. Comparten el eje de tiempo y la lectura al tocar.
 *   · El eje X es TIEMPO REAL, no el índice del pesaje. Dos pesajes separados
 *     por tres semanas se dibujan separados por tres semanas.
 *   · No se inventan puntos. Un día sin pesaje no existe en el gráfico.
 *   · La línea suavizada se PARTE en los huecos largos: unir dos puntos
 *     separados por semanas con una recta continua insinúa datos que no hay.
 *   · La línea es la EMA, NO la regresión, que daría una sensación de
 *     trayectoria limpia que el dato no tiene.
 *   · Un pesaje winsorizado (fuera de la escala) se dibuja en el borde con
 *     forma distinta y su valor REAL sigue siendo el que se lee al señalarlo.
 */

/** Cerca del ancho real en el móvil, para que el texto se lea a su tamaño. */
const W = 400;
const LEFT = 38;
const RIGHT = 10;
const PLOT_W = W - LEFT - RIGHT;
const TITLE_H = 22;
const WEIGHT_H = 150;
const FAT_H = 90;
const PANEL_GAP = 16;
const DATES_H = 24;

/** Días de hueco a partir de los cuales la línea suavizada se corta. */
const GAP_BREAK_DAYS = 10;
/** Con menos lecturas de grasa, una línea ya parecería una tendencia. */
const MIN_FAT_POINTS_FOR_LINE = 5;

const RANGES = [
  { days: 30, label: "30 días" },
  { days: 90, label: "90 días" },
  { days: null, label: "Todo" },
] as const;
type RangeDays = (typeof RANGES)[number]["days"];

interface Reading {
  localDate: string;
  raw: number;
  ema: number;
  gapDays: number;
  winsorized: boolean;
}

/** Marcas en números redondos que cubren [min, max] con 2–4 líneas. */
function niceTicks(min: number, max: number, target: number): number[] {
  const step =
    [0.5, 1, 2, 5, 10, 20].find((s) => (max - min) / s <= target) ?? 50;
  const ticks: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) ticks.push(v);
  return ticks;
}

function buildPanel(
  readings: readonly Reading[],
  x: (localDate: string) => number,
  top: number,
  height: number,
  minSpan: number,
  ticks: number,
) {
  // La escala ignora los atípicos: un error de tecleo de 8,4 kg no puede
  // decidirla. Se dibuja igualmente, pero en el borde.
  const values = readings.flatMap((r) =>
    r.winsorized ? [r.ema] : [r.raw, r.ema],
  );
  const min = Math.min(...values);
  const max = Math.max(...values);
  // Alto mínimo: una serie casi plana no debe verse como una montaña rusa.
  const span = Math.max((max - min) * 1.2, minSpan);
  const yMax = (min + max) / 2 + span / 2;
  const y = (v: number) => top + ((yMax - v) / span) * height;
  const clamp = (v: number) => Math.min(Math.max(v, top), top + height);

  const points = readings.map((r) => ({
    ...r,
    x: x(r.localDate),
    yRaw: clamp(y(r.raw)),
    clipped: y(r.raw) < top || y(r.raw) > top + height,
    yEma: clamp(y(r.ema)),
  }));
  const segments: (typeof points)[] = [];
  points.forEach((p, i) => {
    if (i === 0 || p.gapDays > GAP_BREAK_DAYS) segments.push([]);
    segments[segments.length - 1].push(p);
  });
  return {
    points,
    segments,
    ticks: niceTicks(yMax - span, yMax, ticks).map((value) => ({
      value,
      y: y(value),
    })),
  };
}

type Panel = ReturnType<typeof buildPanel>;

export function WeightChart({
  series,
  fatSeries = [],
  todayLocalDate,
}: {
  series: readonly SmoothedPoint[];
  /** Solo lecturas comparables entre sí (misma procedencia). */
  fatSeries?: readonly BodyFatPoint[];
  todayLocalDate: string;
}) {
  // Un rango se ofrece solo si recorta algo y deja curva que enseñar.
  const ranges = useMemo(
    () =>
      RANGES.filter(({ days }) => {
        if (days === null) return true;
        const since = addDays(todayLocalDate, -(days - 1));
        const inside = series.filter((p) => p.localDate >= since).length;
        return inside >= 2 && inside < series.length;
      }),
    [series, todayLocalDate],
  );
  const [range, setRange] = useState<RangeDays>(() =>
    ranges.some((r) => r.days === 90) ? 90 : null,
  );
  const [selected, setSelected] = useState<string | null>(null);

  const model = useMemo(() => {
    const since = range === null ? "" : addDays(todayLocalDate, -(range - 1));
    const weight: Reading[] = series
      .filter((p) => p.localDate >= since)
      .map((p) => ({
        localDate: p.localDate,
        raw: p.rawKg,
        ema: p.emaKg,
        gapDays: p.gapDays,
        winsorized: p.winsorized,
      }));
    if (weight.length < 2) return null;
    const fat: Reading[] = fatSeries
      .filter((p) => p.localDate >= since)
      .map((p) => ({
        localDate: p.localDate,
        raw: p.rawPct,
        ema: p.emaPct,
        gapDays: p.gapDays,
        winsorized: false,
      }));

    const dates = [
      ...new Set([...weight, ...fat].map((r) => r.localDate)),
    ].sort();
    const first = dates[0];
    const last = dates[dates.length - 1];
    const totalDays = Math.max(1, diffDays(first, last));
    const x = (d: string) => LEFT + (diffDays(first, d) / totalDays) * PLOT_W;

    const fatTop = TITLE_H + WEIGHT_H + PANEL_GAP + TITLE_H;
    return {
      dates,
      first,
      last,
      x,
      fatTop,
      bottom: fat.length > 0 ? fatTop + FAT_H : TITLE_H + WEIGHT_H,
      weight: buildPanel(weight, x, TITLE_H, WEIGHT_H, 2, 4),
      fat: fat.length > 0 ? buildPanel(fat, x, fatTop, FAT_H, 4, 3) : null,
    };
  }, [series, fatSeries, range, todayLocalDate]);

  if (!model) return null;

  const height = model.bottom + DATES_H;
  // Al cambiar de rango, el día señalado puede haberse quedado fuera.
  const active =
    selected !== null && model.dates.includes(selected) ? selected : null;
  const readDate = active ?? model.last;
  const readWeight = model.weight.points.find((p) => p.localDate === readDate);
  const readFat = model.fat?.points.find((p) => p.localDate === readDate);

  const select = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    setSelected(
      model.dates.reduce((best, d) =>
        Math.abs(model.x(d) - svgX) < Math.abs(model.x(best) - svgX) ? d : best,
      ),
    );
  };

  const lastWeight = model.weight.points[model.weight.points.length - 1];
  const lastFat = model.fat?.points[model.fat.points.length - 1];
  const resumen =
    `Curva de peso de ${model.weight.points.length} pesajes, del ${formatShortDate(model.first, todayLocalDate)} al ${formatShortDate(model.last, todayLocalDate)}. Último pesaje ${formatNumber(lastWeight.raw)} kilos.` +
    (lastFat
      ? ` Debajo, ${model.fat!.points.length} lecturas del porcentaje de grasa. Última ${formatNumber(lastFat.raw)} por ciento.`
      : "");

  // La tabla accesible lleva SIEMPRE el historial entero, sea cual sea el rango.
  const weightByDate = new Map(series.map((p) => [p.localDate, p.rawKg]));
  const fatByDate = new Map(fatSeries.map((p) => [p.localDate, p.rawPct]));
  const tableDates = [
    ...new Set([...weightByDate.keys(), ...fatByDate.keys()]),
  ].sort();

  return (
    <div>
      {ranges.length > 1 ? (
        <div
          role="group"
          aria-label="Periodo de la gráfica"
          className="mb-3 flex gap-1.5"
        >
          {ranges.map((r) => (
            <Button
              key={r.label}
              type="button"
              size="sm"
              variant={range === r.days ? "secondary" : "ghost"}
              aria-pressed={range === r.days}
              className="min-h-9 flex-1"
              onClick={() => setRange(r.days)}
            >
              {r.label}
            </Button>
          ))}
        </div>
      ) : null}

      {/* Lectura del día señalado. Ocupa sitio siempre para que el gráfico
          no dé un salto al pasar el dedo por encima. */}
      <p className="text-muted-foreground mb-1 text-xs" aria-live="polite">
        <span className="tnum">
          {formatShortDate(readDate, todayLocalDate)}
        </span>
        {readWeight ? (
          <>
            {" · "}
            <span className="tnum text-foreground font-medium">
              {formatNumber(readWeight.raw)} kg
            </span>
          </>
        ) : null}
        {readFat ? (
          <>
            {" · "}
            <span className="tnum text-foreground font-medium">
              {formatNumber(readFat.raw)} % grasa
            </span>
          </>
        ) : null}
        {readWeight?.winsorized
          ? " · pesaje atípico, suavizado para la tendencia"
          : null}
        {active === null ? " · último" : null}
      </p>

      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="h-auto w-full touch-pan-y"
        role="img"
        aria-label={resumen}
        onPointerLeave={() => setSelected(null)}
        onPointerDown={select}
        onPointerMove={select}
      >
        {active !== null ? (
          <line
            x1={model.x(active)}
            x2={model.x(active)}
            y1={TITLE_H}
            y2={model.bottom}
            stroke="var(--muted-foreground)"
            strokeWidth="1"
            opacity="0.5"
          />
        ) : null}

        <PanelMarks
          panel={model.weight}
          title="Peso (kg)"
          titleY={12}
          color="var(--primary)"
          selected={active}
          showLine
        />
        {model.fat ? (
          <PanelMarks
            panel={model.fat}
            title="Grasa (%)"
            titleY={model.fatTop - TITLE_H + 12}
            color="var(--viz-fat)"
            selected={active}
            showLine={fatSeries.length >= MIN_FAT_POINTS_FOR_LINE}
          />
        ) : null}

        {/* Anclados a los extremos: centrados, la mitad de la última fecha
            se salía del viewBox y se veía cortada. */}
        <g fill="var(--muted-foreground)" fontSize="11">
          <text x={LEFT} y={height - 6} textAnchor="start">
            {formatShortDate(model.first, todayLocalDate)}
          </text>
          <text x={W - RIGHT} y={height - 6} textAnchor="end">
            {formatShortDate(model.last, todayLocalDate)}
          </text>
        </g>
      </svg>

      <p className="text-muted-foreground mt-1 text-xs">
        Puntos: lo medido cada día. Línea: tendencia suavizada.
      </p>

      {/* La misma serie en tabla, para lectores de pantalla: un `role="img"`
          con etiqueta resume, pero no deja leer los datos uno a uno. */}
      <table className="sr-only">
        <caption>Pesajes registrados</caption>
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Peso en kg</th>
            {fatSeries.length > 0 ? <th scope="col">% de grasa</th> : null}
          </tr>
        </thead>
        <tbody>
          {tableDates.map((d) => {
            const kilos = weightByDate.get(d);
            const pct = fatByDate.get(d);
            return (
              <tr key={d}>
                <th scope="row">{d}</th>
                <td>
                  {kilos === undefined ? "sin dato" : formatNumber(kilos)}
                </td>
                {fatSeries.length > 0 ? (
                  <td>{pct === undefined ? "sin dato" : formatNumber(pct)}</td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PanelMarks({
  panel,
  title,
  titleY,
  color,
  selected,
  showLine,
}: {
  panel: Panel;
  title: string;
  titleY: number;
  color: string;
  selected: string | null;
  showLine: boolean;
}) {
  return (
    <g>
      <line
        x1={LEFT}
        x2={LEFT + 12}
        y1={titleY - 4}
        y2={titleY - 4}
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <text
        x={LEFT + 19}
        y={titleY}
        fontSize="12"
        fontWeight="500"
        fill="var(--foreground)"
      >
        {title}
      </text>
      {panel.ticks.map((t) => (
        <g key={t.value}>
          <line
            x1={LEFT}
            x2={W - RIGHT}
            y1={t.y}
            y2={t.y}
            stroke="var(--border)"
            strokeWidth="1"
          />
          <text
            x={LEFT - 7}
            y={t.y + 4}
            fontSize="11"
            textAnchor="end"
            fill="var(--muted-foreground)"
            className="tnum"
          >
            {formatNumber(t.value, Number.isInteger(t.value) ? 0 : 1)}
          </text>
        </g>
      ))}

      {/* Lo medido, recesivo: la lectura importante es la línea. */}
      {panel.points.map((p) =>
        p.clipped ? (
          // Fuera de escala: rombo en el borde, para que se vea que el valor
          // real está más allá.
          <path
            key={p.localDate}
            d={`M ${p.x} ${p.yRaw - 4} l 4 4 l -4 4 l -4 -4 Z`}
            fill="var(--muted-foreground)"
          />
        ) : (
          <circle
            key={p.localDate}
            cx={p.x}
            cy={p.yRaw}
            r={showLine ? 2 : 3}
            fill={showLine ? "var(--muted-foreground)" : color}
            opacity={showLine ? 0.7 : 1}
          />
        ),
      )}
      {showLine
        ? panel.segments.map((seg) => (
            <polyline
              key={seg[0].localDate}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={seg.map((p) => `${p.x},${p.yEma}`).join(" ")}
            />
          ))
        : null}
      {panel.points
        .filter((p) => p.localDate === selected)
        .map((p) => (
          <circle
            key={p.localDate}
            cx={p.x}
            cy={p.yRaw}
            r="5"
            fill={color}
            stroke="var(--card)"
            strokeWidth="2"
          />
        ))}
    </g>
  );
}
