"use client";

import { useRef, useState } from "react";
import { clampTooltipPercent, niceStep, roundedBarPath, useChartWidth } from "./chart-utils";
import { compactVND, formatNumber, shortPeriod } from "./product-insights-data";
import styles from "./product-insights.module.css";

export type BarPoint = {
  /** Khóa duy nhất của cột (ví dụ: mã SKU, mã nhân viên, mã khách hàng). */
  period: string;
  /** Nhãn ngắn ở trục hoành (mặc định tự rút gọn từ `period`). */
  axisLabel?: string;
  /** Tiêu đề đầy đủ hiện trong tooltip và thẻ ghim. */
  label: string;
  value: number;
  /** Danh sách cặp [Nhãn, Giá trị] hiển thị trong tooltip và thẻ chi tiết. */
  details: [string, string][];
};

const BAR_COLOR = "#14a800";

/**
 * Biểu đồ cột dọc đơn (1 chuỗi số liệu):
 * - Rê chuột lên cột để xem tooltip nhanh.
 * - Bấm vào cột để ghim, tô sáng dòng tương ứng trong bảng và mở thẻ chi tiết bên dưới.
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
  const width = useChartWidth(wrap, 640, 260);

  // Hỗ trợ cả chế độ controlled (cha truyền pinnedPeriod) và uncontrolled.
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

  // Tính thang đo trục tung (Y) và kích thước vùng vẽ SVG.
  const max = Math.max(0, ...points.map(point => point.value));
  const step = niceStep(max / 4, unit === "count");
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  const height = 248, left = 64, right = 12, upper = 26, bottom = 214;
  const slot = (width - left - right) / Math.max(1, points.length);
  const barWidth = Math.max(4, Math.min(40, slot - 2 - slot * 0.3));
  const labelEvery = Math.max(1, Math.ceil(46 / slot));

  const y = (amount: number) => bottom - (amount / top) * (bottom - upper);
  const formatTick = (amount: number) => (unit === "count" ? formatNumber(amount) : compactVND(amount));
  const formatBarValue = (amount: number) =>
    unit === "count" ? formatNumber(amount) : compactVND(Math.round(amount / 1e5) * 1e5);

  const hoveredCenter = hovered === null ? 0 : left + slot * hovered + slot / 2;
  const tooltipPct = clampTooltipPercent(hoveredCenter, width);

  const togglePin = (point: BarPoint) => {
    const next = pinnedKey === point.period ? null : point.period;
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
          {/* Trục tung và lưới ngang */}
          {ticks.map(val => (
            <g key={val}>
              <line x1={left} x2={width - right} y1={y(val)} y2={y(val)} stroke="#e5e9e2" strokeDasharray={val === 0 ? undefined : "4 5"} />
              <text x={left - 8} y={y(val) + 4} textAnchor="end" className={styles.chartTick}>{formatTick(val)}</text>
            </g>
          ))}

          {/* Các cột dữ liệu */}
          {points.map((point, index) => {
            const x = left + slot * index + (slot - barWidth) / 2;
            const barTop = y(point.value);
            const barIsPinned = isPinned && pinnedIndex === index;
            const barIsHighlighted = !hasFocus || hovered === index || barIsPinned;
            const showAxisLabel = index % labelEvery === 0
              || (index === points.length - 1 && (points.length - 1) % labelEvery >= labelEvery / 2);

            return (
              <g key={point.period}>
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

                {point.value > 0 && (
                  <path
                    d={roundedBarPath(x, barTop, bottom, barWidth, 4, true)}
                    fill={BAR_COLOR}
                    fillOpacity={barIsHighlighted ? 1 : 0.4}
                    stroke={barIsPinned ? "#0d6e00" : undefined}
                    strokeWidth={barIsPinned ? 1.5 : 0}
                  />
                )}

                {point.value > 0 && formatBarValue(point.value).length * 6.6 <= slot - 2 && (
                  <text x={x + barWidth / 2} y={barTop - 6} textAnchor="middle" className={styles.chartValue}>
                    {formatBarValue(point.value)}
                  </text>
                )}

                {showAxisLabel && (
                  <text
                    x={left + slot * index + slot / 2}
                    y={height - 14}
                    textAnchor="middle"
                    className={styles.chartTick}
                    style={barIsPinned ? { fill: "#118a00", fontWeight: 800 } : undefined}
                  >
                    {point.axisLabel ?? shortPeriod(point.period)}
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
                  aria-label={`${point.label}: ${point.details.map(([name, val]) => `${name} ${val}`).join(", ")}`}
                  onMouseEnter={() => setHovered(index)}
                  onFocus={() => setHovered(index)}
                  onBlur={() => setHovered(null)}
                  onClick={() => togglePin(point)}
                  onKeyDown={event => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      togglePin(point);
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

        {/* Tooltip khi rê chuột */}
        {hoveredPoint && (
          <div
            className={styles.chartTooltip}
            role="status"
            style={{ left: `${tooltipPct}%`, transform: `translateX(-${tooltipPct}%)` }}
          >
            <strong className={styles.tooltipTitle} title={hoveredPoint.label}>{hoveredPoint.label}</strong>
            {hoveredPoint.details.map(([name, val]) => (
              <span key={name} className={styles.tooltipRow}>
                <span>{name}</span>
                <b>{val}</b>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Thẻ chi tiết khi người dùng ghim một cột */}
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
            {pinnedPoint.details.map(([name, val]) => (
              <div key={name}>
                <span>{name}</span>
                <strong title={val}>{val}</strong>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
