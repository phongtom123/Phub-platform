"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./product-insights.module.css";
import {
  compactVND,
  fetchProductSales,
  formatNumber,
  formatVND,
  fourQuarterSlots,
  quarterRange,
  yearRange,
  type InvoiceTimelinePoint,
  type ProductSalesItem,
  type ProductSalesReport,
} from "./product-insights-data";

export type QuarterNumber = 1 | 2 | 3 | 4;
export const QUARTERS: QuarterNumber[] = [1, 2, 3, 4];
export const QUARTER_COLORS: Record<QuarterNumber, string> = { 1: "#3b82f6", 2: "#10b981", 3: "#f59e0b", 4: "#8b5cf6" };

export type QuarterCell = { quantity: number; revenue: number };
export type ProductQuarterRow = { product: ProductSalesItem; cells: QuarterCell[]; total: QuarterCell; loaded: boolean };

/** Whole-store quarter totals from the invoice timeline (every non-cancelled order). */
export function storeQuarterTotals(timeline: InvoiceTimelinePoint[], year: number): QuarterCell[] {
  return fourQuarterSlots(timeline, year).map(slot => ({ quantity: slot.data?.items_sold ?? 0, revenue: Number(slot.data?.pre_tax ?? 0) }));
}

export const quarterStarted = (year: number, quarter: QuarterNumber) => quarterRange(year, quarter) !== null;

/** Quarterly sales of each product of the year's top list, one request per product (at most 10). */
export function useProductQuarterSales(products: ProductSalesItem[], year: number) {
  const [revision, setRevision] = useState(0);
  const range = useMemo(() => yearRange(year), [year]);
  const key = `${year}:${products.map(p => p.sku).join(",")}:${revision}`;
  const [state, setState] = useState<{ key: string; reports: Record<string, ProductSalesReport>; failed: number }>({ key: "", reports: {}, failed: 0 });

  useEffect(() => {
    if (products.length === 0) return;
    const controller = new AbortController();
    Promise.all(products.map(p =>
      fetchProductSales(p.sku, "quarter", range, controller.signal).then(report => [p.sku, report] as const).catch(() => [p.sku, null] as const),
    )).then(entries => {
      if (controller.signal.aborted) return;
      const reports: Record<string, ProductSalesReport> = {};
      let failed = 0;
      for (const [sku, report] of entries) {
        if (report) reports[sku] = report;
        else failed += 1;
      }
      setState({ key, reports, failed });
    });
    return () => controller.abort();
    // `key` encodes the products, year and refresh revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const settled = state.key === key;
  const rows: ProductQuarterRow[] = products.map(product => {
    const report = settled ? state.reports[product.sku] : undefined;
    const cells = fourQuarterSlots(report?.timeline ?? [], year).map(slot => ({
      quantity: slot.data?.quantity ?? 0,
      revenue: Number(slot.data?.revenue ?? 0),
    }));
    return {
      product,
      cells,
      total: { quantity: cells.reduce((s, c) => s + c.quantity, 0), revenue: cells.reduce((s, c) => s + c.revenue, 0) },
      loaded: Boolean(report),
    };
  });
  return { rows, loading: products.length > 0 && !settled, failed: settled ? state.failed : 0, refresh };
}

function niceStep(raw: number, integer: boolean) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(candidate => candidate >= raw) ?? 10 * power;
  return integer ? Math.max(1, Math.ceil(step)) : step;
}

/**
 * Vertical bar chart view of the top-10 products × 4 quarters table.
 * - Hover a column to preview its quarterly figures immediately (when nothing is pinned).
 * - Click a column to pin it and highlight that product in the table beside it.
 */
export function ProductQuarterChart({ rows, metric, selected, year, loading, pinnedSku, onPinSku, onSelect }: {
  rows: ProductQuarterRow[];
  metric: "quantity" | "revenue";
  selected: QuarterNumber | null;
  year: number;
  loading: boolean;
  pinnedSku: string | null;
  onPinSku: (sku: string | null) => void;
  onSelect: (quarter: QuarterNumber) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(520);

  useEffect(() => {
    const element = wrap.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (rows.length === 0) return <p className={styles.empty}>Chưa có sản phẩm bán ra trong năm {year}.</p>;

  const value = (cell: QuarterCell) => (metric === "quantity" ? cell.quantity : cell.revenue);
  const tick = (amount: number) => (metric === "quantity" ? formatNumber(amount) : compactVND(amount));
  const valueLabel = (amount: number) => (metric === "quantity" ? formatNumber(amount) : compactVND(Math.round(amount / 1e5) * 1e5));
  const fullText = (amount: number) => (metric === "quantity" ? `${formatNumber(amount)} SP` : formatVND(amount));

  const totals = rows.map(row => (selected ? value(row.cells[selected - 1]) : value(row.total)));
  const max = Math.max(0, ...totals);
  const step = niceStep(max / 4, metric === "quantity");
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step);

  const height = 276, left = 60, right = 12, upper = 26, bottom = 236;
  const plotHeight = bottom - upper;
  const slot = (width - left - right) / rows.length;
  const barWidth = Math.max(12, Math.min(36, slot * 0.62));
  const y = (amount: number) => bottom - (amount / top) * plotHeight;

  const pinnedIndex = pinnedSku ? rows.findIndex(r => r.product.sku === pinnedSku) : -1;
  const isPinned = pinnedIndex >= 0;
  const pinnedRow = isPinned ? rows[pinnedIndex] : null;
  const hoveredRow = hovered !== null && hovered < rows.length ? rows[hovered] : null;
  const hasFocus = hovered !== null || isPinned;
  const hoveredCentre = hovered === null ? 0 : left + slot * hovered + slot / 2;
  const tooltipPct = Math.max(0, Math.min(100, (hoveredCentre / width) * 100));

  const togglePin = (sku: string) => {
    const next = pinnedSku === sku ? null : sku;
    onPinSku(next);
    if (next !== null) setHovered(null);
  };

  return (
    <>
      <div className={styles.groupedLegend} role="group" aria-label="Chọn quý trên biểu đồ">
        {QUARTERS.map(q => {
          const started = quarterStarted(year, q);
          const isSelected = selected === q;
          return (
            <button
              key={q}
              type="button"
              disabled={!started}
              aria-pressed={isSelected}
              className={`${styles.groupedLegendItem} ${styles.quarterLegendBtn} ${isSelected ? styles.quarterLegendActive : ""}`}
              style={selected && !isSelected ? { opacity: 0.45 } : undefined}
              title={started ? `Nhấn để lọc Quý ${q}/${year}` : `Quý ${q}/${year} chưa bắt đầu`}
              onClick={() => onSelect(q)}
            >
              <span className={styles.groupedLegendDot} style={{ backgroundColor: QUARTER_COLORS[q] }} /> Quý {q}
            </button>
          );
        })}
      </div>

      <div className={styles.chartWrap} ref={wrap}>
        <svg
          className={styles.chartSvg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Biểu đồ cột dọc top ${rows.length} sản phẩm ${selected ? `Quý ${selected}/${year}` : `năm ${year}`}`}
          onMouseLeave={() => setHovered(null)}
        >
          {ticks.map(val => (
            <g key={val}>
              <line x1={left} x2={width - right} y1={y(val)} y2={y(val)} stroke="#e5e9e2" strokeDasharray={val === 0 ? undefined : "4 5"} />
              <text x={left - 8} y={y(val) + 4} textAnchor="end" className={styles.chartTick}>{tick(val)}</text>
            </g>
          ))}

          {rows.map((row, index) => {
            const x = left + slot * index + (slot - barWidth) / 2;
            const colTotal = totals[index];
            const colIsPinned = isPinned && pinnedIndex === index;
            const isDimmed = hasFocus && hovered !== index && !colIsPinned;
            const segments = selected
              ? [{ q: selected, amount: colTotal }]
              : QUARTERS.map((q, i) => ({ q, amount: value(row.cells[i]) })).filter(seg => seg.amount > 0);

            let cursor = bottom;
            const rects = segments.map((seg, segIdx) => {
              const segH = seg.amount > 0 ? Math.max(2, (seg.amount / top) * plotHeight) : 0;
              const segY = Math.max(upper, cursor - segH);
              const actualH = Math.max(0, cursor - segY);
              cursor = segY;
              return { ...seg, y: segY, h: actualH, isTop: segIdx === segments.length - 1 };
            });

            const topY = rects.length > 0 ? rects[rects.length - 1].y : bottom;

            return (
              <g key={row.product.sku} opacity={isDimmed ? 0.4 : 1}>
                {colIsPinned && (
                  <rect
                    x={x - 3}
                    y={Math.max(upper, topY - 3)}
                    width={barWidth + 6}
                    height={Math.max(6, bottom - Math.max(upper, topY - 3) + 2)}
                    rx={5}
                    fill="rgb(20 168 0 / 10%)"
                    stroke="#14a800"
                    strokeWidth={1.5}
                  />
                )}
                {!loading && rects.map(seg => {
                  const r = seg.isTop ? Math.min(4, barWidth / 2, seg.h) : 0;
                  if (seg.h <= 0) return null;
                  const d = r > 0
                    ? `M${x},${seg.y + seg.h} V${seg.y + r} Q${x},${seg.y} ${x + r},${seg.y} H${x + barWidth - r} Q${x + barWidth},${seg.y} ${x + barWidth},${seg.y + r} V${seg.y + seg.h} Z`
                    : `M${x},${seg.y} H${x + barWidth} V${seg.y + seg.h} H${x} Z`;
                  return <path key={seg.q} d={d} fill={QUARTER_COLORS[seg.q]} stroke="#fff" strokeWidth={rects.length > 1 ? 0.8 : 0} />;
                })}

                {!loading && colTotal > 0 && valueLabel(colTotal).length * 6.4 <= slot - 2 && (
                  <text x={x + barWidth / 2} y={Math.max(14, topY - 6)} textAnchor="middle" className={styles.chartValue}>
                    {valueLabel(colTotal)}
                  </text>
                )}

                <text x={left + slot * index + slot / 2} y={height - 16} textAnchor="middle" className={styles.chartTick}
                  style={colIsPinned ? { fill: "#118a00", fontWeight: 800 } : undefined}>
                  #{index + 1}
                </text>

                <rect
                  x={left + slot * index}
                  y={upper}
                  width={slot}
                  height={plotHeight + 24}
                  fill="transparent"
                  tabIndex={0}
                  style={{ cursor: "pointer" }}
                  aria-label={`#${index + 1} ${row.product.name}: ${fullText(colTotal)}`}
                  onMouseEnter={() => setHovered(index)}
                  onFocus={() => setHovered(index)}
                  onBlur={() => setHovered(null)}
                  onClick={() => togglePin(row.product.sku)}
                  onKeyDown={event => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      togglePin(row.product.sku);
                    } else if (event.key === "Escape") {
                      onPinSku(null);
                      setHovered(null);
                    }
                  }}
                />
              </g>
            );
          })}
        </svg>

        {hovered !== null && hoveredRow && (
          <div
            className={styles.chartTooltip}
            role="status"
            style={{
              left: `${tooltipPct}%`,
              transform: `translateX(-${tooltipPct}%)`,
            }}
          >
            <strong className={styles.tooltipTitle} title={`#${hovered + 1} · ${hoveredRow.product.name}`}>
              #{hovered + 1} · {hoveredRow.product.name}
            </strong>
            {loading ? (
              <span>Đang tải số liệu quý…</span>
            ) : selected ? (
              <>
                <span className={`${styles.tooltipRow} ${styles.tooltipRowActive}`}>
                  <span><i className={styles.legendDot} style={{ backgroundColor: QUARTER_COLORS[selected] }} />Quý {selected}</span>
                  <b>{formatNumber(hoveredRow.cells[selected - 1].quantity)} SP · {compactVND(hoveredRow.cells[selected - 1].revenue)}</b>
                </span>
                <span className={`${styles.tooltipRow} ${styles.tooltipTotal}`}>
                  <span>Cả năm</span>
                  <b>{formatNumber(hoveredRow.total.quantity)} SP · {compactVND(hoveredRow.total.revenue)}</b>
                </span>
              </>
            ) : (
              <>
                {QUARTERS.map((q, i) => (
                  <span key={q} className={styles.tooltipRow}>
                    <span><i className={styles.legendDot} style={{ backgroundColor: QUARTER_COLORS[q] }} />Quý {q}</span>
                    <b>{formatNumber(hoveredRow.cells[i].quantity)} SP · {compactVND(hoveredRow.cells[i].revenue)}</b>
                  </span>
                ))}
                <span className={`${styles.tooltipRow} ${styles.tooltipTotal}`}>
                  <span>Cả năm</span>
                  <b>{formatNumber(hoveredRow.total.quantity)} SP · {formatVND(hoveredRow.total.revenue)}</b>
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {pinnedRow && (
        <div className={`${styles.chartSelectionCard} ${styles.chartSelectionPinned}`} role="status">
          <div className={styles.chartSelectionHead}>
            <div>
              <strong>#{pinnedIndex + 1} · {pinnedRow.product.name}</strong>
              <small className={styles.muted}> ({pinnedRow.product.sku})</small>
              <span className={styles.pinnedBadge}>Đang ghim</span>
            </div>
            <div className={styles.chartSelectionActions}>
              <button type="button" className={styles.linkBtn} onClick={() => onPinSku(null)}>
                Bỏ ghim
              </button>
            </div>
          </div>
          <div className={styles.chartSelectionGrid}>
            {QUARTERS.map((q, i) => (
              <div key={q} className={selected === q ? styles.chartSelectionActiveCell : undefined}>
                <span><i className={styles.legendDot} style={{ backgroundColor: QUARTER_COLORS[q] }} />Quý {q}</span>
                <strong>{formatNumber(pinnedRow.cells[i].quantity)} SP</strong>
                <small>{formatVND(pinnedRow.cells[i].revenue)}</small>
              </div>
            ))}
            <div>
              <span>Cả năm</span>
              <strong>{formatNumber(pinnedRow.total.quantity)} SP</strong>
              <small>{formatVND(pinnedRow.total.revenue)}</small>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
