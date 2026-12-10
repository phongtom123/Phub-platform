"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * Làm tròn khoảng cách giữa các vạch trục tung (Y) về các bước đẹp: 1, 2, 2.5, 5, 10 × 10^n.
 * Khi `integer = true` (đếm số lượng), bước nhảy tối thiểu là 1 và luôn là số nguyên.
 */
export function niceStep(raw: number, integer = false): number {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(candidate => candidate >= raw) ?? 10 * power;
  return integer ? Math.max(1, Math.ceil(step)) : step;
}

/** Theo dõi chiều rộng thực tế của khung chứa biểu đồ SVG bằng ResizeObserver. */
export function useChartWidth(ref: RefObject<HTMLDivElement | null>, defaultWidth: number, minWidth = 260): number {
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(minWidth, Math.round(entry.contentRect.width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, minWidth]);

  return width;
}

/**
 * Tạo đường dẫn SVG cho một cột bo góc ở đầu cột:
 * - `upward = true`: cột hướng lên (giá trị dương), bo 2 góc trên.
 * - `upward = false`: cột hướng xuống (giá trị âm), bo 2 góc dưới.
 */
export function roundedBarPath(
  x: number,
  topY: number,
  bottomY: number,
  width: number,
  maxRadius = 4,
  upward = true,
): string {
  const height = Math.max(0, bottomY - topY);
  const r = Math.min(maxRadius, width / 2, height);
  if (upward) {
    return `M${x},${bottomY} V${topY + r} Q${x},${topY} ${x + r},${topY} H${x + width - r} Q${x + width},${topY} ${x + width},${topY + r} V${bottomY} Z`;
  }
  return `M${x},${topY} V${bottomY - r} Q${x},${bottomY} ${x + r},${bottomY} H${x + width - r} Q${x + width},${bottomY} ${x + width},${bottomY - r} V${topY} Z`;
}

/** Đổi tọa độ X (pixel) thành phần trăm 0–100% để tooltip không tràn ra ngoài khung biểu đồ. */
export function clampTooltipPercent(x: number, width: number): number {
  if (width <= 0) return 50;
  return Math.max(0, Math.min(100, (x / width) * 100));
}

/** Trả về class huy hiệu Top 1 / Top 2 / Top 3 cho bảng xếp hạng. */
export function rankBadgeClass(index: number, styles: Readonly<Record<string, string>>): string {
  if (index === 0) return styles.rank1 ?? "";
  if (index === 1) return styles.rank2 ?? "";
  if (index === 2) return styles.rank3 ?? "";
  return "";
}
