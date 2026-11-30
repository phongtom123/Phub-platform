"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./product-insights.module.css";
import { compactVND, formatNumber, shortPeriod } from "./product-insights-data";

export type BarPoint = {
  /** Unique key, e.g. "2026-09", "2026-Q3", or a product SKU. */
  period: string;
  /** Optional custom X-axis tick text (defaults to shortPeriod(period)). */
  axisLabel?: string;
  /** Full label shown in the tooltip. */
  label: string;
  value: number;
  /** Every figure for this bar, shown in the tooltip and read by screen readers. */
  details: [string, string][];
};

const SERIES = "#14a800";

function niceStep(raw: number, integer: boolean) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(candidate => candidate >= raw) ?? 10 * power;
  return integer ? Math.max(1, Math.ceil(step)) : step;
}

/**
 * Single-series vertical bar chart:
 * - Hover a bar to preview a small floating tooltip with that bar's figures.
 * - Click a bar to pin it, highlight its matching table row, and reveal the detail panel below the chart.
 */
export function BarChart({ points, unit, ariaLabel, pinnedPeriod, onPinChange }: {
  points: BarPoint[];
  unit: "count" | "money";
  ariaLabel: string;
  pinnedPeriod?: string | null;
  onPinChange?: (period: string | null) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [internalPinned, setInternalPinned] = useState<string | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    const element = wrap.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const controlled = pinnedPeriod !== undefined;
  const pinnedKey = controlled ? pinnedPeriod : internalPinned;
  const setPinnedKey = (next: string | null) => {
    if (!controlled) setInternalPinned(next);
    onPinChange?.(next);
  };

  const pinnedIndex = pinnedKey ? points.findIndex(p => p.period === pinnedKey) : -1;
  const isPinned = pinnedIndex >= 0;
  const pinnedPoint = isPinned ? points[pinnedIndex] : null;
  const hoveredPoint = hovered !== null && hovered < points.length ? points[hovered] : null;
  const hasFocus = hovered !== null || isPinned;

  const max = Math.max(0, ...points.map(point => point.value));
  const step = niceStep(max / 4, unit === "count");
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step);
  const height = 248, left = 64, right = 12, upper = 26, bottom = 214;
  const slot = (width - left - right) / Math.max(1, points.length);
  const barWidth = Math.max(4, Math.min(40, slot - 2 - slot * 0.3));
  const labelEvery = Math.max(1, Math.ceil(46 / slot));
  const y = (amount: number) => bottom - (amount / top) * (bottom - upper);
  const tick = (amount: number) => (unit === "count" ? formatNumber(amount) : compactVND(amount));
  const valueLabel = (amount: number) => (unit === "count" ? formatNumber(amount) : compactVND(Math.round(amount / 1e5) * 1e5));
  const hoveredCentre = hovered === null ? 0 : left + slot * hovered + slot / 2;
  const tooltipPct = Math.max(0, Math.min(100, (hoveredCentre / width) * 100));

  const togglePin = (p: BarPoint) => {
    const next = pinnedKey === p.period ? null : p.period;
    setPinnedKey(next);
    if (next !== null) setHovered(null);
  };

  return (
    <div className={styles.barChartStack}>
      <div className={styles.chartWrap} ref={wrap}>
        <svg
          className={styles.chartSvg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={ariaLabel}
          onMouseLeave={() => setHovered(null)}
        >
          {ticks.map(value => (
            <g key={value}>
              <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} stroke="#e5e9e2" strokeDasharray={value === 0 ? undefined : "4 5"} />
              <text x={left - 8} y={y(value) + 4} textAnchor="end" className={styles.chartTick}>{tick(value)}</text>
            </g>
          ))}
          {points.map((p, index) => {
            const x = left + slot * index + (slot - barWidth) / 2;
            const barTop = y(p.value);
            const radius = Math.min(4, barWidth / 2, bottom - barTop);
            const barIsPinned = isPinned && pinnedIndex === index;
            const barIsHighlighted = !hasFocus || hovered === index || barIsPinned;
            return (
              <g key={p.period}>
                {barIsPinned && (
                  <rect
                    x={x - 3}
                    y={Math.max(upper, barTop - 3)}
                    width={barWidth + 6}
                    height={Math.max(6, bottom - Math.max(upper, barTop - 3) + 2)}
                    rx={5}
                    fill="rgb(20 168 0 / 10%)"
                    stroke="#14a800"
                    strokeWidth={1.5}
                  />
                )}
                {p.value > 0 && (
                  <path
                    d={`M${x},${bottom} V${barTop + radius} Q${x},${barTop} ${x + radius},${barTop} H${x + barWidth - radius} Q${x + barWidth},${barTop} ${x + barWidth},${barTop + radius} V${bottom} Z`}
                    fill={SERIES}
                    fillOpacity={barIsHighlighted ? 1 : 0.4}
                    stroke={barIsPinned ? "#0d6e00" : undefined}
                    strokeWidth={barIsPinned ? 1.5 : 0}
                  />
                )}
                {p.value > 0 && valueLabel(p.value).length * 6.6 <= slot - 2 && (
                  <text x={x + barWidth / 2} y={barTop - 6} textAnchor="middle" className={styles.chartValue}>{valueLabel(p.value)}</text>
                )}
                {(index % labelEvery === 0 || (index === points.length - 1 && (points.length - 1) % labelEvery >= labelEvery / 2)) && (
                  <text
                    x={left + slot * index + slot / 2}
                    y={height - 14}
                    textAnchor="middle"
                    className={styles.chartTick}
                    style={barIsPinned ? { fill: "#118a00", fontWeight: 800 } : undefined}
                  >
                    {p.axisLabel ?? shortPeriod(p.period)}
                  </text>
                )}
                <rect
                  x={left + slot * index}
                  y={upper}
                  width={slot}
                  height={bottom - upper + 22}
                  fill="transparent"
                  tabIndex={0}
                  style={{ cursor: "pointer" }}
                  aria-label={`${p.label}: ${p.details.map(([name, value]) => `${name} ${value}`).join(", ")}`}
                  onMouseEnter={() => setHovered(index)}
                  onFocus={() => setHovered(index)}
                  onBlur={() => setHovered(null)}
                  onClick={() => togglePin(p)}
                  onKeyDown={event => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      togglePin(p);
                    } else if (event.key === "Escape") {
                      setPinnedKey(null);
                      setHovered(null);
                    }
                  }}
                />
              </g>
            );
          })}
        </svg>
        {hoveredPoint && (
          <div
            className={styles.chartTooltip}
            role="status"
            style={{
              left: `${tooltipPct}%`,
              transform: `translateX(-${tooltipPct}%)`,
            }}
          >
            <strong className={styles.tooltipTitle} title={hoveredPoint.label}>{hoveredPoint.label}</strong>
            {hoveredPoint.details.map(([name, value]) => (
              <span key={name} className={styles.tooltipRow}>
                <span>{name}</span>
                <b>{value}</b>
              </span>
            ))}
          </div>
        )}
      </div>

      {pinnedPoint && (
        <div className={`${styles.chartSelectionCard} ${styles.chartSelectionPinned}`} role="status">
          <div className={styles.chartSelectionHead}>
            <div>
              <strong>{pinnedPoint.label}</strong>
              <span className={styles.pinnedBadge}>Đang ghim</span>
            </div>
            <button type="button" className={styles.linkBtn} onClick={() => setPinnedKey(null)}>
              Bỏ ghim
            </button>
          </div>
          <div className={styles.chartDetailGrid}>
            {pinnedPoint.details.map(([name, value]) => (
              <div key={name}>
                <span>{name}</span>
                <strong title={value}>{value}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
