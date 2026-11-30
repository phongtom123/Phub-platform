"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Calendar, Scale, TrendingUp, UserCheck, Users, Wallet } from "lucide-react";
import base from "../customer-insights/customer-insights.module.css";
import styles from "./product-insights.module.css";
import { BarChart } from "./bar-chart";
import {
  compactVND,
  fetchFinancialOverview,
  formatNumber,
  formatVND,
  type FinancialOverviewReport,
  type InsightsRange,
  type YearlyCashflowItem,
} from "./product-insights-data";
import { QUARTER_COLORS, QUARTERS, quarterStarted, type QuarterNumber } from "./quarterly-product-comparison";
import { ReportTableActions } from "./report-table-actions";

type OverviewTab = "cashflow" | "quarters" | "employees" | "customers";
const OVERVIEW_TABLE_NAMES: Record<OverviewTab, string> = {
  cashflow: "Thu chi theo năm",
  quarters: "Doanh thu theo quý",
  employees: "Doanh thu theo nhân viên",
  customers: "Doanh thu theo khách hàng",
};

type Props = {
  selectedYear: number;
  selectedQuarter: QuarterNumber | null;
  scope: InsightsRange;
  scopeLabel: string;
  revision: number;
  onYearsLoaded: (years: number[]) => void;
  onSelectYear: (year: number) => void;
  onSelectYearQuarter: (year: number, quarter: QuarterNumber) => void;
};

function niceStep(raw: number) {
  if (raw <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * power).find(candidate => candidate >= raw) ?? 10 * power;
}

/** Vertical grouped bar chart for multi-year Cashflow (Thu / Chi / Thu − Chi) or Yearly Quarters (Q1..Q4). */
function MultiYearGroupedChart({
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
  const [width, setWidth] = useState(500);

  useEffect(() => {
    const element = wrap.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Chronological order left-to-right on the X-axis.
  const ordered = [...rows].sort((a, b) => a.year - b.year);
  if (ordered.length === 0) return <p className={styles.empty}>Chưa có dữ liệu các năm.</p>;

  const seriesFor = (row: YearlyCashflowItem) =>
    mode === "cashflow"
      ? [
          { key: "in", label: "Tổng thu", value: Number(row.total_income), color: "#14a800" },
          { key: "out", label: "Tổng chi", value: Number(row.total_expense), color: "#f59e0b" },
          { key: "net", label: "Thu − Chi", value: Number(row.net_amount), color: Number(row.net_amount) >= 0 ? "#2563eb" : "#dc2626" },
        ]
      : QUARTERS.map((q, i) => ({
          key: `q${q}`,
          label: `Quý ${q}`,
          value: Number(row.quarters[i] ?? 0),
          color: QUARTER_COLORS[q],
        }));

  const allValues = ordered.flatMap(r => seriesFor(r).map(s => s.value));
  const rawMax = Math.max(0, ...allValues);
  const rawMin = Math.min(0, ...allValues);
  const span = Math.max(rawMax - rawMin, 1);
  const step = niceStep(span / 4);
  const top = Math.max(step, Math.ceil(rawMax / step) * step);
  const low = rawMin < 0 ? -Math.ceil(Math.abs(rawMin) / step) * step : 0;
  const ticks: number[] = [];
  for (let v = low; v <= top + step * 0.01; v += step) ticks.push(Math.round(v));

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
  const isPinned = pinnedRow !== null;
  const hoveredRow = hoveredBar !== null ? ordered.find(r => r.year === hoveredBar.year) ?? null : null;
  const hasFocus = hoveredBar !== null || isPinned;
  const tooltipPct = hoveredBar ? Math.max(0, Math.min(100, (hoveredBar.x / width) * 100)) : 50;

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

          {ordered.map((row, index) => {
            const bars = seriesFor(row);
            const groupX = left + slot * index + (slot - actualGroupWidth) / 2;
            const groupCenterX = left + slot * index + slot / 2;
            const rowIsPinned = isPinned && pinnedYear === row.year;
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
                  const bh = Math.max(bar.value === 0 ? 0 : 2, byBot - byTop);
                  if (bh <= 0) return null;
                  const r = Math.min(4, barWidth / 2, bh);
                  const d = bar.value >= 0
                    ? `M${bx},${byBot} V${byTop + r} Q${bx},${byTop} ${bx + r},${byTop} H${bx + barWidth - r} Q${bx + barWidth},${byTop} ${bx + barWidth},${byTop + r} V${byBot} Z`
                    : `M${bx},${byTop} V${byBot - r} Q${bx},${byBot} ${bx + r},${byBot} H${bx + barWidth - r} Q${bx + barWidth},${byBot} ${bx + barWidth},${byBot - r} V${byTop} Z`;
                  const barOpacity = rowIsHovered && hoveredBar?.barKey && hoveredBar.barKey !== bar.key ? 0.62 : 1;
                  return <path key={bar.key} d={d} fill={bar.color} fillOpacity={barOpacity} />;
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
            style={{
              left: `${tooltipPct}%`,
              transform: `translateX(-${tooltipPct}%)`,
            }}
          >
            <strong className={styles.tooltipTitle}>Năm {hoveredRow.year}</strong>
            {seriesFor(hoveredRow).map(bar => (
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

export function FinancialOverviewPanel({
  selectedYear,
  selectedQuarter,
  scope,
  scopeLabel,
  revision,
  onYearsLoaded,
  onSelectYear,
  onSelectYearQuarter,
}: Props) {
  const [tab, setTab] = useState<OverviewTab>("cashflow");
  const [allYearsScope, setAllYearsScope] = useState(false);
  const [peopleMetric, setPeopleMetric] = useState<"total" | "collected">("total");
  const [pinnedYear, setPinnedYear] = useState<number | null>(null);
  const [pinnedEmpKey, setPinnedEmpKey] = useState<string | null>(null);
  const [pinnedCustKey, setPinnedCustKey] = useState<string | null>(null);

  const effectiveRange: InsightsRange = allYearsScope ? { start: null, end: null } : scope;
  const key = `${effectiveRange.start ?? ""}:${effectiveRange.end ?? ""}:${revision}`;
  const [state, setState] = useState<{ key: string; loading: boolean; error: string | null; data: FinancialOverviewReport | null }>({
    key,
    loading: true,
    error: null,
    data: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    setState(prev => ({ ...prev, key, loading: true, error: null }));
    void fetchFinancialOverview(effectiveRange, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setState({ key, loading: false, error: null, data });
          onYearsLoaded(data.yearly.map(row => row.year));
        }
      })
      .catch(cause => {
        if (!controller.signal.aborted) {
          setState({
            key,
            loading: false,
            error: cause instanceof Error ? cause.message : "Không thể tải bảng tổng hợp tài chính.",
            data: null,
          });
        }
      });
    return () => controller.abort();
    // onYearsLoaded is stable via useCallback in parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, effectiveRange.start, effectiveRange.end]);

  const current = state.key === key ? state : { loading: true, error: null, data: state.data };
  const data = current.data;

  const netValue = (val: string) => Number(val);
  const netPillClass = (val: string) => {
    const num = netValue(val);
    if (num > 0) return styles.netPillPos;
    if (num < 0) return styles.netPillNeg;
    return styles.netPillZero;
  };
  const formatNet = (val: string) => {
    const num = netValue(val);
    return `${num > 0 ? "+" : ""}${formatVND(num)}`;
  };
  const formatNetCompact = (val: string) => {
    const num = netValue(val);
    return `${num > 0 ? "+" : ""}${compactVND(num)}`;
  };

  const handlePinYear = (y: number | null) => {
    setPinnedYear(y);
    if (y !== null) onSelectYear(y);
  };

  const currentYearRow = data?.yearly.find(row => row.year === data.current_year) ?? data?.yearly[0] ?? null;
  const bestCurrentQuarter = currentYearRow
    ? QUARTERS.reduce((best, q, i) => {
        const amt = Number(currentYearRow.quarters[i] ?? 0);
        return amt > best.amount ? { quarter: q, amount: amt } : best;
      }, { quarter: 1 as QuarterNumber, amount: -1 })
    : null;

  const quarterYearTotals = QUARTERS.map((_, i) =>
    (data?.yearly ?? []).reduce((sum, row) => sum + Number(row.quarters[i] ?? 0), 0),
  );
  const empTotals = {
    invoices: (data?.by_employee ?? []).reduce((s, r) => s + r.invoice_count, 0),
    items: (data?.by_employee ?? []).reduce((s, r) => s + r.items_sold, 0),
    total: (data?.by_employee ?? []).reduce((s, r) => s + Number(r.total_amount), 0),
    collected: (data?.by_employee ?? []).reduce((s, r) => s + Number(r.collected_amount), 0),
  };
  const custTotals = {
    invoices: (data?.by_customer ?? []).reduce((s, r) => s + r.invoice_count, 0),
    items: (data?.by_customer ?? []).reduce((s, r) => s + r.items_sold, 0),
    total: (data?.by_customer ?? []).reduce((s, r) => s + Number(r.total_amount), 0),
    collected: (data?.by_customer ?? []).reduce((s, r) => s + Number(r.collected_amount), 0),
  };

  const empChartRows = (data?.by_employee ?? []).slice(0, 10);
  const custChartRows = (data?.by_customer ?? []).slice(0, 10);

  return (
    <section className={`${base.card} ${styles.overviewCard}`} aria-label="Bảng tổng hợp thu chi và bán hàng nhiều năm">
      <div className={styles.overviewTop}>
        <div>
          <h2 className={styles.overviewTitle}>
            <Wallet size={19} color="#14a800" /> Tổng hợp thu – chi nhiều năm & doanh số bán hàng
          </h2>
        </div>
      </div>

      {/* 4 balanced KPI cards */}
      {data && (
        <div className={styles.overviewKpiGrid} aria-label="Chỉ số tổng hợp nhiều năm">
          <div className={`${styles.kpiBox} ${styles.kpiGreen}`}>
            <div className={styles.kpiLabel}>
              <span>Tổng thu ({data.yearly.length} năm)</span>
              <ArrowUpCircle size={16} color="#14a800" />
            </div>
            <strong className={styles.kpiValue}>{formatVND(data.totals.total_income)}</strong>
            <small className={styles.kpiMeta}>
              {formatNumber(data.totals.invoice_count)} hóa đơn · tổng bán {formatVND(data.totals.invoiced_sales)}
            </small>
          </div>

          <div className={`${styles.kpiBox} ${styles.kpiAmber}`}>
            <div className={styles.kpiLabel}>
              <span>Tổng chi nhập hàng</span>
              <ArrowDownCircle size={16} color="#d97706" />
            </div>
            <strong className={styles.kpiValue}>{formatVND(data.totals.total_expense)}</strong>
            <small className={styles.kpiMeta}>
              {formatNumber(data.totals.receipt_count)} phiếu nhập đã xác nhận (DA_NHAP)
            </small>
          </div>

          <div className={`${styles.kpiBox} ${netValue(data.totals.net_amount) >= 0 ? styles.kpiBlue : styles.kpiRed}`}>
            <div className={styles.kpiLabel}>
              <span>Chênh lệch (Thu − Chi)</span>
              <Scale size={16} color={netValue(data.totals.net_amount) >= 0 ? "#2563eb" : "#b42318"} />
            </div>
            <strong className={`${styles.kpiValue} ${netValue(data.totals.net_amount) > 0 ? styles.netPositive : netValue(data.totals.net_amount) < 0 ? styles.netNegative : ""}`}>
              {formatNet(data.totals.net_amount)}
            </strong>
            <small className={styles.kpiMeta}>
              {netValue(data.totals.net_amount) >= 0 ? "Thu thực tế vượt chi nhập hàng" : "Chi nhập hàng cao hơn thực thu"}
            </small>
          </div>

          <div className={`${styles.kpiBox} ${styles.kpiPurple}`}>
            <div className={styles.kpiLabel}>
              <span>Tiền bán SP năm {data.current_year}</span>
              <TrendingUp size={16} color="#7c3aed" />
            </div>
            <strong className={styles.kpiValue}>{formatVND(currentYearRow?.product_sales ?? "0")}</strong>
            <small className={styles.kpiMeta}>
              {bestCurrentQuarter && bestCurrentQuarter.amount > 0
                ? `Cao nhất: Quý ${bestCurrentQuarter.quarter} (${formatVND(bestCurrentQuarter.amount)})`
                : "Chưa phát sinh doanh số trong năm hiện hành"}
            </small>
          </div>
        </div>
      )}

      {/* Clean tab bar + scope switch */}
      <div className={styles.overviewToolbar}>
        <div className={base.periodTabs} role="tablist" aria-label="Chế độ xem bảng tổng hợp">
          {([
            ["cashflow", "Thu − Chi nhiều năm", data ? data.yearly.length : null, <Scale key="i" size={14} />],
            ["quarters", "Tiền bán SP theo quý", null, <Calendar key="i" size={14} />],
            ["employees", "Theo nhân viên", data ? data.by_employee.length : null, <UserCheck key="i" size={14} />],
            ["customers", "Theo khách hàng", data ? data.by_customer.length : null, <Users key="i" size={14} />],
          ] as const).map(([keyId, label, countBadge, icon]) => (
            <button
              key={keyId}
              type="button"
              role="tab"
              aria-selected={tab === keyId}
              className={`${base.periodTab} ${styles.overviewTabBtn} ${tab === keyId ? base.periodTabActive : ""}`}
              onClick={() => setTab(keyId)}
            >
              {icon}
              <span>{label}</span>
              {countBadge !== null && <span className={styles.tabCount}>{countBadge}</span>}
            </button>
          ))}
        </div>

        {(tab === "employees" || tab === "customers") && (
          <div className={base.periodTabs} aria-label="Phạm vi thống kê nhân viên và khách hàng">
            <button
              type="button"
              aria-pressed={!allYearsScope}
              className={`${base.periodTab} ${!allYearsScope ? base.periodTabActive : ""}`}
              onClick={() => setAllYearsScope(false)}
            >
              Kỳ đang xem ({scopeLabel})
            </button>
            <button
              type="button"
              aria-pressed={allYearsScope}
              className={`${base.periodTab} ${allYearsScope ? base.periodTabActive : ""}`}
              onClick={() => setAllYearsScope(true)}
            >
              Tất cả các năm
            </button>
          </div>
        )}
      </div>

      {current.error ? (
        <p className={styles.dateFilterError} role="alert">{current.error}</p>
      ) : current.loading && !data ? (
        <p className={styles.empty} role="status">Đang tải bảng tổng hợp thu – chi nhiều năm…</p>
      ) : data ? (
        <div className={styles.overviewSplit}>
          {/* LEFT: Data Table */}
          <div className={styles.overviewPane}>
            <ReportTableActions
              fileName={`tong-hop-${tab}-${allYearsScope ? "tat-ca-nam" : `${effectiveRange.start ?? "bat-dau"}-${effectiveRange.end ?? "hien-tai"}`}.xlsx`}
              sheetName={OVERVIEW_TABLE_NAMES[tab]}
              printTitle={`${OVERVIEW_TABLE_NAMES[tab]} · ${allYearsScope ? "Tất cả các năm" : scopeLabel}`}
              disabled={current.loading || (tab === "employees" && data.by_employee.length === 0) || (tab === "customers" && data.by_customer.length === 0)
                || ((tab === "cashflow" || tab === "quarters") && data.yearly.length === 0)}
            >
              <span className={styles.pairTag}>Bảng số liệu</span>
              <div className={styles.overviewTableFrame}>
              {tab === "cashflow" && (
                <table className={`${base.timelineTable} ${styles.overviewTable}`}>
                  <colgroup>
                    <col style={{ width: "22%" }} />
                    <col style={{ width: "21%" }} />
                    <col style={{ width: "21%" }} />
                    <col style={{ width: "22%" }} />
                    <col style={{ width: "14%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Năm</th>
                      <th className={styles.num}>Tổng thu</th>
                      <th className={styles.num}>Tổng chi</th>
                      <th className={styles.num}>Thu − Chi</th>
                      <th className={styles.num}>HĐ/PN</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.yearly.map(row => {
                      const isHighlighted = pinnedYear === row.year || (pinnedYear === null && row.year === selectedYear);
                      return (
                        <tr
                          key={row.year}
                          className={`${styles.clickableRow} ${isHighlighted ? styles.pinnedTableRow : ""}`}
                          title={`Năm ${row.year}: Thu ${formatVND(row.total_income)} · Chi ${formatVND(row.total_expense)} · Thu−Chi ${formatNet(row.net_amount)}`}
                          onClick={() => handlePinYear(pinnedYear === row.year ? null : row.year)}
                        >
                          <td className={styles.truncate} data-excel-value={row.year}>
                            <strong>{row.year}</strong>
                            {row.year === data.current_year && <span className={styles.currentYearBadge}>Hiện hành</span>}
                          </td>
                          <td className={styles.num} title={formatVND(row.total_income)} data-excel-value={row.total_income}><strong>{compactVND(Number(row.total_income))}</strong></td>
                          <td className={styles.num} title={formatVND(row.total_expense)} data-excel-value={row.total_expense}>{compactVND(Number(row.total_expense))}</td>
                          <td className={styles.num} title={formatNet(row.net_amount)} data-excel-value={row.net_amount}>
                            <span className={netPillClass(row.net_amount)}>{formatNetCompact(row.net_amount)}</span>
                          </td>
                          <td className={styles.num} title={`${formatNumber(row.invoice_count)} hóa đơn · ${formatNumber(row.receipt_count)} phiếu nhập`}>
                            <span className={styles.muted}>{formatNumber(row.invoice_count)}/{formatNumber(row.receipt_count)}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className={styles.totalRow}>
                      <td>Tổng</td>
                      <td className={styles.num} title={formatVND(data.totals.total_income)} data-excel-value={data.totals.total_income}>{compactVND(Number(data.totals.total_income))}</td>
                      <td className={styles.num} title={formatVND(data.totals.total_expense)} data-excel-value={data.totals.total_expense}>{compactVND(Number(data.totals.total_expense))}</td>
                      <td className={styles.num} title={formatNet(data.totals.net_amount)} data-excel-value={data.totals.net_amount}>
                        <span className={netPillClass(data.totals.net_amount)}>{formatNetCompact(data.totals.net_amount)}</span>
                      </td>
                      <td className={styles.num}>{formatNumber(data.totals.invoice_count)}/{formatNumber(data.totals.receipt_count)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}

              {tab === "quarters" && (
                <table className={`${base.timelineTable} ${styles.overviewTable}`}>
                  <colgroup>
                    <col style={{ width: "22%" }} />
                    <col style={{ width: "15%" }} />
                    <col style={{ width: "15%" }} />
                    <col style={{ width: "15%" }} />
                    <col style={{ width: "15%" }} />
                    <col style={{ width: "18%" }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Năm</th>
                      <th className={styles.num}>Quý 1</th>
                      <th className={styles.num}>Quý 2</th>
                      <th className={styles.num}>Quý 3</th>
                      <th className={styles.num}>Quý 4</th>
                      <th className={styles.num}>Cả năm</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.yearly.map(row => {
                      const isHighlighted = pinnedYear === row.year || (pinnedYear === null && row.year === selectedYear);
                      return (
                        <tr
                          key={row.year}
                          className={`${styles.clickableRow} ${isHighlighted ? styles.pinnedTableRow : ""}`}
                          onClick={() => handlePinYear(pinnedYear === row.year ? null : row.year)}
                        >
                          <td className={styles.truncate}>
                            <strong>{row.year}</strong>
                            {row.year === data.current_year && <span className={styles.currentYearBadge}>Hiện hành</span>}
                          </td>
                          {QUARTERS.map((q, i) => {
                            const amount = Number(row.quarters[i] ?? 0);
                            const started = quarterStarted(row.year, q);
                            const isActiveCell = row.year === selectedYear && selectedQuarter === q;
                            return (
                              <td key={q} className={`${styles.num} ${isActiveCell ? styles.quarterBestCell : ""}`} data-excel-value={started ? row.quarters[i] : ""}>
                                {!started ? (
                                  <span className={styles.muted}>—</span>
                                ) : (
                                  <button
                                    type="button"
                                    className={`${styles.quarterCellLink} ${amount === 0 ? styles.quarterCellZero : ""}`}
                                    title={`Quý ${q}/${row.year}: ${formatVND(amount)} (nhấn để xem chi tiết)`}
                                    onClick={event => {
                                      event.stopPropagation();
                                      setPinnedYear(row.year);
                                      onSelectYearQuarter(row.year, q);
                                    }}
                                  >
                                    {amount > 0 ? compactVND(amount) : "0"}
                                  </button>
                                )}
                              </td>
                            );
                          })}
                          <td className={styles.num} title={formatVND(row.product_sales)} data-excel-value={row.product_sales}>
                            <strong>{compactVND(Number(row.product_sales))}</strong>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className={styles.totalRow}>
                      <td>Tổng</td>
                      {quarterYearTotals.map((val, i) => (
                        <td key={i} className={styles.num} title={formatVND(val)} data-excel-value={val}>
                          {val > 0 ? compactVND(val) : "0"}
                        </td>
                      ))}
                      <td className={styles.num} title={formatVND(data.totals.product_sales)} data-excel-value={data.totals.product_sales}>
                        {compactVND(Number(data.totals.product_sales))}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              )}

              {tab === "employees" && (
                data.by_employee.length === 0 ? (
                  <p className={styles.empty} style={{ padding: "0 12px" }}>Chưa có hóa đơn bán hàng trong phạm vi đã chọn.</p>
                ) : (
                  <div className={styles.overviewScrollY}>
                    <table className={`${base.timelineTable} ${styles.overviewTable}`}>
                      <colgroup>
                        <col style={{ width: "40%" }} />
                        <col style={{ width: "10%" }} />
                        <col style={{ width: "12%" }} />
                        <col style={{ width: "19%" }} />
                        <col style={{ width: "19%" }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>Nhân viên</th>
                          <th className={styles.num}>HĐ</th>
                          <th className={styles.num}>SL</th>
                          <th className={styles.num}>Tổng bán</th>
                          <th className={styles.num}>Đã thu</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.by_employee.map((emp, index) => {
                          const rowKey = emp.employee_id ?? "SYSTEM";
                          const rankClass = index === 0 ? styles.rank1 : index === 1 ? styles.rank2 : index === 2 ? styles.rank3 : "";
                          return (
                            <tr
                              key={rowKey}
                              className={`${styles.clickableRow} ${pinnedEmpKey === rowKey ? styles.pinnedTableRow : ""}`}
                              onClick={() => setPinnedEmpKey(prev => (prev === rowKey ? null : rowKey))}
                            >
                              <td>
                                <div className={styles.rankProductCell}>
                                  <span className={`${styles.rankBadge} ${rankClass}`}>{index + 1}</span>
                                  <div className={styles.rankProductInfo}>
                                    <strong className={styles.truncate} title={emp.name}>{emp.name}</strong>
                                    <small className={`${styles.muted} ${styles.truncate}`}>
                                      {emp.employee_id ?? "Tự động / chưa phân công"}
                                    </small>
                                  </div>
                                </div>
                              </td>
                              <td className={styles.num}>{formatNumber(emp.invoice_count)}</td>
                              <td className={styles.num}>{formatNumber(emp.items_sold)}</td>
                              <td className={styles.num} title={formatVND(emp.total_amount)} data-excel-value={emp.total_amount}><strong>{compactVND(Number(emp.total_amount))}</strong></td>
                              <td className={styles.num} title={formatVND(emp.collected_amount)} data-excel-value={emp.collected_amount}>{compactVND(Number(emp.collected_amount))}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className={styles.totalRow}>
                          <td>Tổng ({data.by_employee.length})</td>
                          <td className={styles.num}>{formatNumber(empTotals.invoices)}</td>
                          <td className={styles.num}>{formatNumber(empTotals.items)}</td>
                          <td className={styles.num} title={formatVND(empTotals.total)} data-excel-value={empTotals.total}>{compactVND(empTotals.total)}</td>
                          <td className={styles.num} title={formatVND(empTotals.collected)} data-excel-value={empTotals.collected}>{compactVND(empTotals.collected)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )
              )}

              {tab === "customers" && (
                data.by_customer.length === 0 ? (
                  <p className={styles.empty} style={{ padding: "0 12px" }}>Chưa có hóa đơn bán hàng trong phạm vi đã chọn.</p>
                ) : (
                  <div className={styles.overviewScrollY}>
                    <table className={`${base.timelineTable} ${styles.overviewTable}`}>
                      <colgroup>
                        <col style={{ width: "40%" }} />
                        <col style={{ width: "10%" }} />
                        <col style={{ width: "12%" }} />
                        <col style={{ width: "19%" }} />
                        <col style={{ width: "19%" }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>Khách hàng</th>
                          <th className={styles.num}>HĐ</th>
                          <th className={styles.num}>SL</th>
                          <th className={styles.num}>Tổng bán</th>
                          <th className={styles.num}>Đã thu</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.by_customer.map((cust, index) => {
                          const rowKey = cust.customer_id ?? "WALK_IN";
                          const rankClass = index === 0 ? styles.rank1 : index === 1 ? styles.rank2 : index === 2 ? styles.rank3 : "";
                          return (
                            <tr
                              key={rowKey}
                              className={`${styles.clickableRow} ${pinnedCustKey === rowKey ? styles.pinnedTableRow : ""}`}
                              onClick={() => setPinnedCustKey(prev => (prev === rowKey ? null : rowKey))}
                            >
                              <td>
                                <div className={styles.rankProductCell}>
                                  <span className={`${styles.rankBadge} ${rankClass}`}>{index + 1}</span>
                                  <div className={styles.rankProductInfo}>
                                    <strong className={styles.truncate} title={cust.name}>{cust.name}</strong>
                                    <small className={`${styles.muted} ${styles.truncate}`}>
                                      {cust.customer_id ? [cust.customer_id, cust.phone].filter(Boolean).join(" · ") : "Chưa gắn mã KH"}
                                    </small>
                                  </div>
                                </div>
                              </td>
                              <td className={styles.num}>{formatNumber(cust.invoice_count)}</td>
                              <td className={styles.num}>{formatNumber(cust.items_sold)}</td>
                              <td className={styles.num} title={formatVND(cust.total_amount)} data-excel-value={cust.total_amount}><strong>{compactVND(Number(cust.total_amount))}</strong></td>
                              <td className={styles.num} title={formatVND(cust.collected_amount)} data-excel-value={cust.collected_amount}>{compactVND(Number(cust.collected_amount))}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className={styles.totalRow}>
                          <td>Tổng ({data.by_customer.length})</td>
                          <td className={styles.num}>{formatNumber(custTotals.invoices)}</td>
                          <td className={styles.num}>{formatNumber(custTotals.items)}</td>
                          <td className={styles.num} title={formatVND(custTotals.total)} data-excel-value={custTotals.total}>{compactVND(custTotals.total)}</td>
                          <td className={styles.num} title={formatVND(custTotals.collected)} data-excel-value={custTotals.collected}>{compactVND(custTotals.collected)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )
              )}
            </div>
            </ReportTableActions>
          </div>

          {/* RIGHT: Matching Vertical Bar Chart */}
          <div className={styles.overviewPane}>
            <div className={styles.pairCardHead}>
              <span className={styles.pairTag}>Biểu đồ</span>
              {(tab === "employees" || tab === "customers") && (
                <div className={base.periodTabs} aria-label="Chỉ số biểu đồ">
                  <button
                    type="button"
                    aria-pressed={peopleMetric === "total"}
                    className={`${base.periodTab} ${peopleMetric === "total" ? base.periodTabActive : ""}`}
                    onClick={() => setPeopleMetric("total")}
                  >
                    Tổng bán
                  </button>
                  <button
                    type="button"
                    aria-pressed={peopleMetric === "collected"}
                    className={`${base.periodTab} ${peopleMetric === "collected" ? base.periodTabActive : ""}`}
                    onClick={() => setPeopleMetric("collected")}
                  >
                    Đã thu
                  </button>
                </div>
              )}
            </div>

            {tab === "cashflow" && (
              <MultiYearGroupedChart rows={data.yearly} mode="cashflow" pinnedYear={pinnedYear} onPinYear={handlePinYear} />
            )}

            {tab === "quarters" && (
              <MultiYearGroupedChart rows={data.yearly} mode="quarters" pinnedYear={pinnedYear} onPinYear={handlePinYear} />
            )}

            {tab === "employees" && (
              empChartRows.length === 0 ? (
                <p className={styles.empty}>Chưa có dữ liệu nhân viên trong phạm vi đã chọn.</p>
              ) : (
                <div className={styles.overviewChartBox}>
                  <BarChart
                    unit="money"
                    ariaLabel="Biểu đồ cột dọc doanh số theo nhân viên"
                    pinnedPeriod={pinnedEmpKey}
                    onPinChange={setPinnedEmpKey}
                    points={empChartRows.map((emp, index) => ({
                      period: emp.employee_id ?? "SYSTEM",
                      axisLabel: `#${index + 1}`,
                      label: `#${index + 1} · ${emp.name}`,
                      value: peopleMetric === "total" ? Number(emp.total_amount) : Number(emp.collected_amount),
                      details: [
                        ["Hóa đơn", formatNumber(emp.invoice_count)],
                        ["SL bán", `${formatNumber(emp.items_sold)} SP`],
                        ["Tiền hàng", formatVND(emp.pre_tax_amount)],
                        ["Tổng bán (sau thuế)", formatVND(emp.total_amount)],
                        ["Đã thu", formatVND(emp.collected_amount)],
                      ],
                    }))}
                  />
                </div>
              )
            )}

            {tab === "customers" && (
              custChartRows.length === 0 ? (
                <p className={styles.empty}>Chưa có dữ liệu khách hàng trong phạm vi đã chọn.</p>
              ) : (
                <div className={styles.overviewChartBox}>
                  <BarChart
                    unit="money"
                    ariaLabel="Biểu đồ cột dọc doanh số theo khách hàng"
                    pinnedPeriod={pinnedCustKey}
                    onPinChange={setPinnedCustKey}
                    points={custChartRows.map((cust, index) => ({
                      period: cust.customer_id ?? "WALK_IN",
                      axisLabel: `#${index + 1}`,
                      label: `#${index + 1} · ${cust.name}`,
                      value: peopleMetric === "total" ? Number(cust.total_amount) : Number(cust.collected_amount),
                      details: [
                        ["Hóa đơn", formatNumber(cust.invoice_count)],
                        ["SL bán", `${formatNumber(cust.items_sold)} SP`],
                        ["Tiền hàng", formatVND(cust.pre_tax_amount)],
                        ["Tổng bán (sau thuế)", formatVND(cust.total_amount)],
                        ["Đã thu", formatVND(cust.collected_amount)],
                      ],
                    }))}
                  />
                </div>
              )
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
