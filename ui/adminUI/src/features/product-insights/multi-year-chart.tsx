"use client";

import { useRef, useState } from "react";
import { clampTooltipPercent, niceStep, roundedBarPath, useChartWidth } from "./chart-utils";
import { compactVND, formatNumber, formatVND, type YearlyCashflowItem } from "./product-insights-data";
import styles from "./product-insights.module.css";
import { QUARTER_COLORS, QUARTERS } from "./quarterly-product-comparison";

type ChartBar = { key: string; label: string; value: number; color: string };

function buildBars(row: YearlyCashflowItem, mode: "cashflow" | "quarters"): ChartBar[] {
  if (mode === "cashflow") {
    const net = Number(row.net_amount);
    return [
      { key: "in", label: "Tổng thu", value: Number(row.total_income), color: "#14a800" },
      { key: "out", label: "Tổng chi", value: Number(row.total_expense), color: "#f59e0b" },
      { key: "net", label: "Thu − Chi", value: net, color: net >= 0 ? "#2563eb" : "#dc2626" },
    ];
  }
  return QUARTERS.map((q, i) => ({
    key: `q${q}`,
    label: `Quý ${q}`,
    value: Number(row.quarters[i] ?? 0),
    color: QUARTER_COLORS[q],
  }));
}

/**
 * Biểu đồ cột nhóm nhiều năm:
 * - `mode="cashflow"`: mỗi năm gồm 3 cột (Tổng thu / Tổng chi / Thu − Chi).
 * - `mode="quarters"`: mỗi năm gồm 4 cột (Quý 1 → Quý 4).
 */
export function MultiYearGroupedChart({
  rows,
  mode,
  pinnedYear,
  onPinYear,
}: {
  rows: YearlyCashflowItem[];
  mode: "cashflow" | "quarters";
  pinnedYear: number | null;
  onPinYear: (year: number | null) => void;
}) {
  const [hoveredBar, setHoveredBar] = useState<{ year: number; barKey: string | null; x: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const width = useChartWidth(wrap, 500, 280);

  // Sắp xếp năm tăng dần từ trái sang phải trên trục hoành.
  const ordered = [...rows].sort((a, b) => a.year - b.year);
  if (ordered.length === 0) return <p className={styles.empty}>Chưa có dữ liệu các năm.</p>;

  // Tính khoảng giá trị trục tung (hỗ trợ cả số âm cho Thu − Chi).
  const allValues = ordered.flatMap(r => buildBars(r, mode).map(s => s.value));
  const rawMax = Math.max(0, ...allValues);
  const rawMin = Math.min(0, ...allValues);
  const step = niceStep(Math.max(rawMax - rawMin, 1) / 4);
  const top = Math.max(step, Math.ceil(rawMax / step) * step);
  const low = rawMin < 0 ? -Math.ceil(Math.abs(rawMin) / step) * step : 0;

  const ticks: number[] = [];
  for (let v = low; v <= top + step * 0.01; v += step) ticks.push(Math.round(v));

  // Thông số bố cục SVG.
  const height = 266, left = 62, right = 12, upper = 22, bottom = 226;
  const plotHeight = bottom - upper;
  const y = (amount: number) => upper + ((top - amount) / (top - low)) * plotHeight;
  const zeroY = y(0);

  const slot = (width - left - right) / ordered.length;
  const groupPad = Math.max(10, slot * 0.18);
  const groupWidth = Math.max(36, slot - groupPad * 2);
  const barCount = mode === "cashflow" ? 3 : 4;
  const barGap = 4;
  const barWidth = Math.max(8, Math.min(28, (groupWidth - barGap * (barCount - 1)) / barCount));
  const actualGroupWidth = barWidth * barCount + barGap * (barCount - 1);

  const pinnedRow = pinnedYear !== null ? ordered.find(r => r.year === pinnedYear) ?? null : null;
  const hoveredRow = hoveredBar !== null ? ordered.find(r => r.year === hoveredBar.year) ?? null : null;
  const hasFocus = hoveredBar !== null || pinnedRow !== null;
  const tooltipPct = hoveredBar ? clampTooltipPercent(hoveredBar.x, width) : 50;

  const togglePinYear = (yearValue: number) => {
    const next = pinnedYear === yearValue ? null : yearValue;
    onPinYear(next);
    if (next !== null) setHoveredBar(null);
  };

  const legend = mode === "cashflow"
    ? [
        { key: "in", label: "Tổng thu", color: "#14a800" },
        { key: "out", label: "Tổng chi", color: "#f59e0b" },
        { key: "net", label: "Thu − Chi (dương)", color: "#2563eb" },
        ...(rawMin < 0 ? [{ key: "neg", label: "Thu − Chi (âm)", color: "#dc2626" }] : []),
      ]
    : QUARTERS.map(q => ({ key: `q${q}`, label: `Quý ${q}`, color: QUARTER_COLORS[q] }));

  return (
    <div className={styles.overviewChartBox}>
      <div className={styles.groupedLegend} aria-label="Chú thích biểu đồ">
        {legend.map(item => (
          <span key={item.key} className={styles.groupedLegendItem}>
            <span className={styles.groupedLegendDot} style={{ backgroundColor: item.color }} /> {item.label}
          </span>
        ))}
      </div>

      <div className={styles.chartWrap} ref={wrap}>
        <svg
          className={styles.chartSvg}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={mode === "cashflow" ? "Biểu đồ cột dọc thu chi nhiều năm" : "Biểu đồ cột dọc tiền bán sản phẩm theo quý các năm"}
          onMouseLeave={() => setHoveredBar(null)}
        >
          {/* Trục tung và đường lưới */}
          {ticks.map(val => (
            <g key={val}>
              <line
                x1={left}
                x2={width - right}
                y1={y(val)}
                y2={y(val)}
                stroke={val === 0 ? "#b8c5b2" : "#e5e9e2"}
                strokeWidth={val === 0 ? 1.25 : 1}
                strokeDasharray={val === 0 ? undefined : "4 5"}
              />
              <text x={left - 8} y={y(val) + 4} textAnchor="end" className={styles.chartTick}>
                {compactVND(val)}
              </text>
            </g>
          ))}

          {/* Nhóm cột theo từng năm */}
          {ordered.map((row, index) => {
            const bars = buildBars(row, mode);
            const groupX = left + slot * index + (slot - actualGroupWidth) / 2;
            const groupCenterX = left + slot * index + slot / 2;
            const rowIsPinned = pinnedRow !== null && pinnedYear === row.year;
            const rowIsHovered = hoveredBar?.year === row.year;
            const isDimmed = hasFocus && !rowIsHovered && !rowIsPinned;

            return (
              <g key={row.year} opacity={isDimmed ? 0.38 : 1}>
                {rowIsPinned && (
                  <rect
                    x={groupX - 6}
                    y={upper}
                    width={actualGroupWidth + 12}
                    height={plotHeight + 2}
                    rx={8}
                    fill="rgb(20 168 0 / 7%)"
                    stroke="#14a800"
                    strokeWidth={1.25}
                  />
                )}

                {bars.map((bar, bIdx) => {
                  const bx = groupX + bIdx * (barWidth + barGap);
                  const byTop = bar.value >= 0 ? y(bar.value) : zeroY;
                  const byBot = bar.value >= 0 ? zeroY : y(bar.value);
                  const barHeight = Math.max(bar.value === 0 ? 0 : 2, byBot - byTop);
                  if (barHeight <= 0) return null;
                  const barOpacity = rowIsHovered && hoveredBar?.barKey && hoveredBar.barKey !== bar.key ? 0.62 : 1;
                  return (
                    <path
                      key={bar.key}
                      d={roundedBarPath(bx, byTop, byBot, barWidth, 4, bar.value >= 0)}
                      fill={bar.color}
                      fillOpacity={barOpacity}
                    />
                  );
                })}

                <text
                  x={groupCenterX}
                  y={height - 14}
                  textAnchor="middle"
                  className={styles.chartTick}
                  style={rowIsPinned ? { fill: "#118a00", fontWeight: 800 } : undefined}
                >
                  Năm {row.year}
                </text>

                {/* Vùng bấm / focus cả năm */}
                <rect
                  x={left + slot * index}
                  y={upper}
                  width={slot}
                  height={plotHeight + 24}
                  fill="transparent"
                  tabIndex={0}
                  style={{ cursor: "pointer" }}
                  aria-label={`Năm ${row.year}: ${bars.map(b => `${b.label} ${formatVND(b.value)}`).join(", ")}`}
                  onMouseEnter={() => setHoveredBar({ year: row.year, barKey: null, x: groupCenterX })}
                  onFocus={() => setHoveredBar({ year: row.year, barKey: null, x: groupCenterX })}
                  onBlur={() => setHoveredBar(null)}
                  onClick={() => togglePinYear(row.year)}
                  onKeyDown={event => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      togglePinYear(row.year);
                    } else if (event.key === "Escape") {
                      onPinYear(null);
                      setHoveredBar(null);
                    }
                  }}
                />

                {/* Vùng rê chuột từng cột con để tô sáng dòng tương ứng trong tooltip */}
                {bars.map((bar, bIdx) => {
                  const bx = groupX + bIdx * (barWidth + barGap);
                  return (
                    <rect
                      key={`hit-${bar.key}`}
                      x={bx - barGap / 2}
                      y={upper}
                      width={barWidth + barGap}
                      height={plotHeight + 4}
                      fill="transparent"
                      style={{ cursor: "pointer" }}
                      onMouseEnter={() => setHoveredBar({ year: row.year, barKey: bar.key, x: bx + barWidth / 2 })}
                      onClick={() => togglePinYear(row.year)}
                    />
                  );
                })}
              </g>
            );
          })}
        </svg>

        {hoveredBar && hoveredRow && (
          <div
            className={styles.chartTooltip}
            role="status"
            style={{ left: `${tooltipPct}%`, transform: `translateX(-${tooltipPct}%)` }}
          >
            <strong className={styles.tooltipTitle}>Năm {hoveredRow.year}</strong>
            {buildBars(hoveredRow, mode).map(bar => (
              <span
                key={bar.key}
                className={`${styles.tooltipRow} ${hoveredBar.barKey === bar.key ? styles.tooltipRowActive : ""}`}
              >
                <span>
                  <i className={styles.legendDot} style={{ backgroundColor: bar.color }} />
                  {bar.label}
                </span>
                <b>{bar.key === "net" && bar.value > 0 ? `+${formatVND(bar.value)}` : formatVND(bar.value)}</b>
              </span>
            ))}
            {mode === "quarters" && (
              <span className={`${styles.tooltipRow} ${styles.tooltipTotal}`}>
                <span>Cả năm</span>
                <b>{formatVND(hoveredRow.product_sales)}</b>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Thẻ chi tiết khi người dùng ghim một năm */}
      {pinnedRow && (
        <div className={`${styles.chartSelectionCard} ${styles.chartSelectionPinned}`} role="status">
          <div className={styles.chartSelectionHead}>
            <div>
              <strong>Năm {pinnedRow.year}</strong>
              <span className={styles.pinnedBadge}>Đang ghim</span>
            </div>
            <button type="button" className={styles.linkBtn} onClick={() => onPinYear(null)}>
              Bỏ ghim
            </button>
          </div>

          {mode === "cashflow" ? (
            <div className={styles.singleQuarterStats}>
              <div>
                <span>Tổng thu (thực thu)</span>
                <strong>{formatVND(pinnedRow.total_income)}</strong>
                <small className={styles.muted}>{formatNumber(pinnedRow.invoice_count)} hóa đơn</small>
              </div>
              <div>
                <span>Tổng chi (nhập hàng)</span>
                <strong>{formatVND(pinnedRow.total_expense)}</strong>
                <small className={styles.muted}>{formatNumber(pinnedRow.receipt_count)} phiếu nhập</small>
              </div>
              <div>
                <span>Thu − Chi</span>
                <strong className={Number(pinnedRow.net_amount) > 0 ? styles.netPositive : Number(pinnedRow.net_amount) < 0 ? styles.netNegative : ""}>
                  {Number(pinnedRow.net_amount) > 0 ? "+" : ""}{formatVND(pinnedRow.net_amount)}
                </strong>
                <small className={styles.muted}>Tiền bán SP: {compactVND(Number(pinnedRow.product_sales))}</small>
              </div>
            </div>
          ) : (
            <div className={styles.chartSelectionGrid}>
              {QUARTERS.map((q, i) => (
                <div key={q}>
                  <span><i className={styles.legendDot} style={{ backgroundColor: QUARTER_COLORS[q] }} />Quý {q}</span>
                  <strong>{compactVND(Number(pinnedRow.quarters[i] ?? 0))}</strong>
                  <small>{formatVND(pinnedRow.quarters[i] ?? "0")}</small>
                </div>
              ))}
              <div>
                <span>Cả năm</span>
                <strong>{compactVND(Number(pinnedRow.product_sales))}</strong>
                <small>{formatVND(pinnedRow.product_sales)}</small>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
