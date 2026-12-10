"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clampTooltipPercent, niceStep, roundedBarPath, useChartWidth } from "./chart-utils";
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
import styles from "./product-insights.module.css";

export type QuarterNumber = 1 | 2 | 3 | 4;
export const QUARTERS: QuarterNumber[] = [1, 2, 3, 4];
export const QUARTER_COLORS: Record<QuarterNumber, string> = {
  1: "#3b82f6",
  2: "#10b981",
  3: "#f59e0b",
  4: "#8b5cf6",
};
export const PRODUCT_COLORS = [
  "#14a800", "#2563eb", "#f59e0b", "#8b5cf6", "#ec4899",
  "#06b6d4", "#f97316", "#10b981", "#6366f1", "#64748b",
] as const;

export type QuarterCell = { quantity: number; revenue: number };
export type ProductQuarterRow = { product: ProductSalesItem; cells: QuarterCell[]; total: QuarterCell; loaded: boolean };

/** Tổng số lượng và doanh thu toàn cửa hàng theo 4 quý từ timeline hóa đơn. */
export function storeQuarterTotals(timeline: InvoiceTimelinePoint[], year: number): QuarterCell[] {
  return fourQuarterSlots(timeline, year).map(slot => ({
    quantity: slot.data?.items_sold ?? 0,
    revenue: Number(slot.data?.pre_tax ?? 0),
  }));
}

export const quarterStarted = (year: number, quarter: QuarterNumber) => quarterRange(year, quarter) !== null;

/**
 * Gọi song song API `product-sales` theo quý cho từng sản phẩm trong Top 10 của năm.
 * Dùng `key` để không hiển thị nhầm dữ liệu cũ khi đổi năm.
 */
export function useProductQuarterSales(products: ProductSalesItem[], year: number) {
  const [revision, setRevision] = useState(0);
  const range = useMemo(() => yearRange(year), [year]);
  const key = `${year}:${products.map(p => p.sku).join(",")}:${revision}`;
  const [state, setState] = useState<{ key: string; reports: Record<string, ProductSalesReport>; failed: number }>({
    key: "",
    reports: {},
    failed: 0,
  });

  useEffect(() => {
    if (products.length === 0) return;
    const controller = new AbortController();
    Promise.all(
      products.map(p =>
        fetchProductSales(p.sku, "quarter", range, controller.signal)
          .then(report => [p.sku, report] as const)
          .catch(() => [p.sku, null] as const),
      ),
    ).then(entries => {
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
    // `key` đã mã hóa đủ products, year và revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const refresh = useCallback(() => setRevision(v => v + 1), []);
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
      total: {
        quantity: cells.reduce((sum, c) => sum + c.quantity, 0),
        revenue: cells.reduce((sum, c) => sum + c.revenue, 0),
      },
      loaded: Boolean(report),
    };
  });

  return { rows, loading: products.length > 0 && !settled, failed: settled ? state.failed : 0, refresh };
}

/**
 * Biểu đồ cột nhóm 4 quý × Top 10 sản phẩm (#1–#10):
 * - Rê chuột lên cột hoặc chip #1–#10 để theo dõi 1 sản phẩm qua cả 4 quý.
 * - Bấm cột / chip để ghim và mở bảng chi tiết 4 quý bên dưới.
 * - Bấm nút Quý 1–4 để phóng to riêng quý đó.
 */
export function ProductQuarterChart({ rows, metric, selected, year, loading, pinnedSku, onPinSku, onSelect }: {
  rows: ProductQuarterRow[];
  metric: "quantity" | "revenue";
  selected: QuarterNumber | null;
  year: number;
  loading: boolean;
  pinnedSku: string | null;
  onPinSku: (sku: string | null) => void;
  onSelect: (quarter: QuarterNumber | null) => void;
}) {
  const [hoveredBar, setHoveredBar] = useState<{ quarter: QuarterNumber; productIndex: number; x: number } | null>(null);
  const [hoveredChip, setHoveredChip] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const width = useChartWidth(wrap, 520, 300);

  if (rows.length === 0) return <p className={styles.empty}>Chưa có sản phẩm bán ra trong năm {year}.</p>;

  const cellValue = (cell: QuarterCell) => (metric === "quantity" ? cell.quantity : cell.revenue);
  const formatTick = (amount: number) => (metric === "quantity" ? formatNumber(amount) : compactVND(amount));
  const formatBarValue = (amount: number) =>
    metric === "quantity" ? formatNumber(amount) : compactVND(Math.round(amount / 1e5) * 1e5);
  const formatFull = (amount: number) => (metric === "quantity" ? `${formatNumber(amount)} SP` : formatVND(amount));
  const colorOf = (index: number) => PRODUCT_COLORS[index % PRODUCT_COLORS.length];

  const visibleQuarters: QuarterNumber[] = selected ? [selected] : QUARTERS;
  const isZoomed = visibleQuarters.length === 1;

  // Tính thang đo trục tung (Y) theo các quý đang hiển thị.
  const allValues = visibleQuarters.flatMap(q => rows.map(row => cellValue(row.cells[q - 1])));
  const max = Math.max(0, ...allValues);
  const step = niceStep(max / 4, metric === "quantity");
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  // Thông số bố cục SVG cho chế độ 4 quý hoặc phóng to 1 quý.
  const height = isZoomed ? 286 : 276;
  const left = 54, right = 10, upper = 24, bottom = isZoomed ? 232 : 236;
  const plotHeight = bottom - upper;
  const y = (amount: number) => bottom - (amount / top) * plotHeight;

  const slot = (width - left - right) / visibleQuarters.length;
  const clusterMargin = isZoomed ? Math.max(10, slot * 0.04) : Math.max(5, slot * 0.06);
  const clusterOuterW = Math.max(24, slot - clusterMargin * 2);
  const clusterPadX = isZoomed ? 10 : Math.max(3, Math.min(6, clusterOuterW * 0.06));
  const innerW = Math.max(16, clusterOuterW - clusterPadX * 2);
  const count = rows.length;
  const barGap = isZoomed ? Math.max(4, Math.min(10, innerW * 0.02)) : width < 420 ? 1 : 2;
  const barWidth = Math.max(3.5, Math.min(isZoomed ? 36 : 16, (innerW - barGap * Math.max(0, count - 1)) / Math.max(1, count)));
  const barsSpan = barWidth * count + barGap * Math.max(0, count - 1);

  const pinnedIndex = pinnedSku ? rows.findIndex(r => r.product.sku === pinnedSku) : -1;
  const pinnedRow = pinnedIndex >= 0 ? rows[pinnedIndex] : null;
  const activeProductIdx = hoveredBar?.productIndex ?? hoveredChip ?? (pinnedRow ? pinnedIndex : null);

  const tooltipProductIdx = hoveredBar?.productIndex ?? hoveredChip;
  const tooltipRow = tooltipProductIdx !== null ? rows[tooltipProductIdx] ?? null : null;
  const tooltipPct = hoveredBar ? clampTooltipPercent(hoveredBar.x, width) : 50;

  const togglePin = (sku: string) => {
    const next = pinnedSku === sku ? null : sku;
    onPinSku(next);
    if (next !== null) {
      setHoveredBar(null);
      setHoveredChip(null);
    }
  };

  return (
    <>
      {/* Nút chuyển nhanh Cả năm / Quý 1–4 */}
      <div className={styles.groupedLegend} role="group" aria-label="Chọn cả năm hoặc quý trên biểu đồ">
        <button
          type="button"
          aria-pressed={selected === null}
          className={`${styles.groupedLegendItem} ${styles.quarterLegendBtn} ${selected === null ? styles.quarterLegendActive : ""}`}
          onClick={() => onSelect(null)}
        >
          Cả năm
        </button>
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
              style={selected !== null && !isSelected ? { opacity: 0.55 } : undefined}
              title={started ? `Chỉ xem Quý ${q}/${year}` : `Quý ${q}/${year} chưa bắt đầu`}
              onClick={() => onSelect(isSelected ? null : q)}
            >
              Quý {q}
            </button>
          );
        })}
      </div>

      {/* Chú thích màu #1–#10 */}
      <div className={styles.productChipRow} role="group" aria-label="Chú thích màu top 10 sản phẩm">
        {rows.map((row, idx) => {
          const isChipPinned = pinnedRow !== null && pinnedIndex === idx;
          const isChipActive = activeProductIdx === idx;
          return (
            <button
              key={row.product.sku}
              type="button"
              aria-pressed={isChipPinned}
              className={`${styles.productChip} ${isChipActive ? styles.productChipActive : ""} ${isChipPinned ? styles.productChipPinned : ""}`}
              title={`#${idx + 1} · ${row.product.name} (${row.product.sku})`}
              onMouseEnter={() => setHoveredChip(idx)}
              onMouseLeave={() => setHoveredChip(null)}
              onClick={() => togglePin(row.product.sku)}
            >
              <span className={styles.productColorDot} style={{ backgroundColor: colorOf(idx) }} />
              <span>#{idx + 1}</span>
            </button>
          );
        })}
      </div>

      <div className={styles.chartWrap} ref={wrap}>
        <svg
          className={styles.chartSvg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`Biểu đồ cột dọc 4 quý và top ${rows.length} sản phẩm năm ${year}`}
          onMouseLeave={() => setHoveredBar(null)}
        >
          {/* Trục tung & đường lưới */}
          {ticks.map(val => (
            <g key={val}>
              <line x1={left} x2={width - right} y1={y(val)} y2={y(val)} stroke="#e5e9e2" strokeDasharray={val === 0 ? undefined : "4 5"} />
              <text x={left - 8} y={y(val) + 4} textAnchor="end" className={styles.chartTick}>{formatTick(val)}</text>
            </g>
          ))}

          {/* Cụm cột cho từng quý */}
          {visibleQuarters.map((q, qIdx) => {
            const slotLeft = left + slot * qIdx;
            const slotCenter = slotLeft + slot / 2;
            const clusterX = slotLeft + clusterMargin;
            const barsStartX = slotCenter - barsSpan / 2;
            const started = quarterStarted(year, q);
            const isSelectedQ = selected === q;

            return (
              <g key={q}>
                <rect
                  x={clusterX}
                  y={upper - 4}
                  width={clusterOuterW}
                  height={plotHeight + 6}
                  rx={8}
                  fill={isSelectedQ ? "rgb(20 168 0 / 5%)" : started ? "#f8faf7" : "#fafbf9"}
                  stroke={isSelectedQ ? "#9ad88c" : "#eaefe4"}
                  strokeWidth={1}
                />

                {!loading && rows.map((row, pIdx) => {
                  const val = cellValue(row.cells[q - 1]);
                  const bx = barsStartX + pIdx * (barWidth + barGap);
                  const barH = val > 0 ? Math.max(3, (val / top) * plotHeight) : 0;
                  const by = bottom - barH;
                  const isBarHovered = hoveredBar?.quarter === q && hoveredBar.productIndex === pIdx;
                  const isProductPinned = pinnedRow !== null && pinnedIndex === pIdx;
                  const isProductFocused = activeProductIdx === pIdx;
                  const opacity = activeProductIdx === null ? 1 : isProductFocused ? 1 : 0.2;
                  const color = colorOf(pIdx);

                  return (
                    <g key={row.product.sku}>
                      {(isBarHovered || isProductPinned) && (
                        <rect
                          x={bx - 1.5}
                          y={upper}
                          width={barWidth + 3}
                          height={plotHeight}
                          rx={3}
                          fill={isProductPinned ? "rgb(20 168 0 / 10%)" : "rgb(20 168 0 / 7%)"}
                        />
                      )}

                      {val > 0 ? (
                        <path
                          d={roundedBarPath(bx, by, bottom, barWidth, 3, true)}
                          fill={color}
                          fillOpacity={opacity}
                          stroke={isBarHovered || isProductPinned ? "#192616" : undefined}
                          strokeWidth={isBarHovered || isProductPinned ? 1.2 : 0}
                        />
                      ) : (
                        <rect
                          x={bx}
                          y={bottom - 2}
                          width={barWidth}
                          height={2}
                          rx={1}
                          fill={isProductFocused ? color : "#dde5da"}
                          fillOpacity={isProductFocused ? 0.55 : opacity}
                        />
                      )}

                      {isZoomed && val > 0 && formatBarValue(val).length * 6.2 <= barWidth + barGap && (
                        <text x={bx + barWidth / 2} y={Math.max(14, by - 5)} textAnchor="middle" className={styles.chartValue}>
                          {formatBarValue(val)}
                        </text>
                      )}

                      {isZoomed && (
                        <text
                          x={bx + barWidth / 2}
                          y={bottom + 16}
                          textAnchor="middle"
                          className={styles.chartTick}
                          style={isProductPinned ? { fill: "#118a00", fontWeight: 800 } : undefined}
                        >
                          #{pIdx + 1}
                        </text>
                      )}

                      <rect
                        x={bx - barGap / 2}
                        y={upper}
                        width={barWidth + barGap}
                        height={plotHeight + (isZoomed ? 22 : 4)}
                        fill="transparent"
                        tabIndex={0}
                        style={{ cursor: "pointer" }}
                        aria-label={`Quý ${q}/${year} · #${pIdx + 1} ${row.product.name}: ${formatFull(val)}`}
                        onMouseEnter={() => setHoveredBar({ quarter: q, productIndex: pIdx, x: bx + barWidth / 2 })}
                        onFocus={() => setHoveredBar({ quarter: q, productIndex: pIdx, x: bx + barWidth / 2 })}
                        onBlur={() => setHoveredBar(null)}
                        onClick={() => togglePin(row.product.sku)}
                        onKeyDown={event => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            togglePin(row.product.sku);
                          } else if (event.key === "Escape") {
                            onPinSku(null);
                            setHoveredBar(null);
                          }
                        }}
                      />
                    </g>
                  );
                })}

                <text
                  x={slotCenter}
                  y={height - 10}
                  textAnchor="middle"
                  className={`${styles.chartTick} ${started ? styles.quarterAxisLabel : ""}`}
                  style={isSelectedQ ? { fill: "#118a00", fontWeight: 800 } : !started ? { fill: "#b0baa9" } : undefined}
                  onClick={() => started && onSelect(q)}
                >
                  Quý {q}
                </text>
              </g>
            );
          })}
        </svg>

        {tooltipRow && tooltipProductIdx !== null && (
          <div
            className={styles.chartTooltip}
            role="status"
            style={{ left: `${tooltipPct}%`, transform: `translateX(-${tooltipPct}%)` }}
          >
            <strong className={styles.tooltipTitle} title={`#${tooltipProductIdx + 1} · ${tooltipRow.product.name}`}>
              <i className={styles.legendDot} style={{ backgroundColor: colorOf(tooltipProductIdx) }} />
              #{tooltipProductIdx + 1} · {tooltipRow.product.name}
            </strong>
            {loading ? (
              <span>Đang tải số liệu quý…</span>
            ) : hoveredBar ? (
              <>
                <span className={`${styles.tooltipRow} ${styles.tooltipRowActive}`}>
                  <span>Quý {hoveredBar.quarter}/{year}</span>
                  <b>{formatNumber(tooltipRow.cells[hoveredBar.quarter - 1].quantity)} SP · {formatVND(tooltipRow.cells[hoveredBar.quarter - 1].revenue)}</b>
                </span>
                <span className={`${styles.tooltipRow} ${styles.tooltipTotal}`}>
                  <span>Cả năm</span>
                  <b>{formatNumber(tooltipRow.total.quantity)} SP · {formatVND(tooltipRow.total.revenue)}</b>
                </span>
              </>
            ) : (
              <>
                {QUARTERS.map((q, i) => (
                  <span key={q} className={`${styles.tooltipRow} ${selected === q ? styles.tooltipRowActive : ""}`}>
                    <span>Quý {q}</span>
                    <b>{formatNumber(tooltipRow.cells[i].quantity)} SP · {compactVND(tooltipRow.cells[i].revenue)}</b>
                  </span>
                ))}
                <span className={`${styles.tooltipRow} ${styles.tooltipTotal}`}>
                  <span>Cả năm</span>
                  <b>{formatNumber(tooltipRow.total.quantity)} SP · {formatVND(tooltipRow.total.revenue)}</b>
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Thẻ chi tiết khi người dùng ghim một sản phẩm */}
      {pinnedRow && (
        <div className={`${styles.chartSelectionCard} ${styles.chartSelectionPinned}`} role="status">
          <div className={styles.chartSelectionHead}>
            <div>
              <span className={styles.productColorDot} style={{ backgroundColor: colorOf(pinnedIndex), marginRight: 6 }} />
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
                <span>Quý {q}</span>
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
