"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { BarChart3, Calendar, CalendarDays, Download, Layers, RefreshCw, Tag, X } from "lucide-react";
import { PieChartSVG } from "../customer-insights/pie-chart-svg";
import base from "../customer-insights/customer-insights.module.css";
import styles from "./product-insights.module.css";
import {
  compactVND,
  fetchAllProducts,
  formatNumber,
  formatVND,
  MONTHS,
  monthRange,
  monthSpanRange,
  quarterRange,
  yearRange,
  type InvoiceTimelinePoint,
  type MonthNumber,
} from "./product-insights-data";
import { useProductInsights } from "./use-product-insights";
import { BarChart } from "./bar-chart";
import { FinancialOverviewPanel } from "./financial-overview-panel";
import {
  PRODUCT_COLORS,
  ProductQuarterChart,
  QUARTERS,
  quarterStarted,
  storeQuarterTotals,
  useProductQuarterSales,
  type QuarterCell,
  type QuarterNumber,
} from "./quarterly-product-comparison";
import { buildProductInsightsWorkbook, productInsightsFileName } from "./product-insights-xlsx";
import { vietnamDay } from "../dashboard/dashboard-data";
import { ReportTableActions } from "./report-table-actions";

const PALETTE = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#06b6d4", "#f97316", "#64748b"];
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

type MonthMetric = "revenue" | "items" | "invoices";
const MONTH_METRICS: Record<MonthMetric, { tab: string; unit: "count" | "money"; value: (row: InvoiceTimelinePoint) => number }> = {
  revenue: { tab: "Doanh thu", unit: "money", value: row => Number(row.pre_tax) },
  items: { tab: "Số lượng", unit: "count", value: row => row.items_sold },
  invoices: { tab: "Hóa đơn", unit: "count", value: row => row.invoice_count },
};

/** One topic shown twice: the table on the left and the same figures as a chart on the right. */
function Pair({ index, icon, title, table, chart, chartTools, wideLeft = false, fileName, sheetName, tableDisabled = false, excelData }: {
  index: number; icon: React.ReactNode; title: string; table: React.ReactNode; chart: React.ReactNode; chartTools?: React.ReactNode;
  wideLeft?: boolean; fileName: string; sheetName: string; tableDisabled?: boolean;
  excelData?: React.ComponentProps<typeof ReportTableActions>["excelData"];
}) {
  const tableContainer = useRef<HTMLDivElement>(null);
  return (
    <section className={styles.pairSection} aria-label={title}>
      <div className={styles.pairHeading}>
        <h2>{icon} {index}. {title}</h2>
        <ReportTableActions fileName={fileName} sheetName={sheetName} printTitle={title}
          disabled={tableDisabled} excelData={excelData} tableContainer={tableContainer} />
      </div>
      <div className={`${styles.pairRow} ${wideLeft ? styles.pairRowWide : ""}`}>
        <div className={`${base.card} ${styles.pairCard}`}>
          <div ref={tableContainer} className={styles.tablePrintArea}>
            <span className={styles.pairTag}>Bảng số liệu</span>
            {table}
          </div>
        </div>
        <div className={`${base.card} ${styles.pairCard}`}>
          <div className={styles.pairCardHead}>
            <span className={styles.pairTag}>Biểu đồ</span>
            {chartTools}
          </div>
          {chart}
        </div>
      </div>
    </section>
  );
}

export function ProductInsightsView() {
  const currentYear = Number((vietnamDay(new Date()) ?? "2026-01-01").slice(0, 4));
  const [dataYears, setDataYears] = useState<number[]>([]);
  const yearOptions = useMemo(() => {
    const set = new Set([currentYear, currentYear - 1, currentYear - 2, currentYear - 3, ...dataYears]);
    return Array.from(set).sort((a, b) => b - a);
  }, [currentYear, dataYears]);
  const handleYearsLoaded = useCallback((years: number[]) => setDataYears(years), []);

  // Section 1 has its own independent year/quarter/month-range filter; never affects sections 2–4.
  const [topYear, setTopYear] = useState(currentYear);
  const [topQuarter, setTopQuarter] = useState<QuarterNumber | null>(null);
  const [topFromMonth, setTopFromMonth] = useState<MonthNumber | null>(null);
  const [topToMonth, setTopToMonth] = useState<MonthNumber | null>(null);

  // Sections 2, 3, 4 share their own dedicated year/quarter/month-range filter bar.
  const [detailYear, setDetailYear] = useState(currentYear);
  const [detailQuarter, setDetailQuarter] = useState<QuarterNumber | null>(null);
  const [detailFromMonth, setDetailFromMonth] = useState<MonthNumber | null>(null);
  const [detailToMonth, setDetailToMonth] = useState<MonthNumber | null>(null);

  const [monthMetric, setMonthMetric] = useState<MonthMetric>("revenue");
  const [quarterMetric, setQuarterMetric] = useState<"quantity" | "revenue">("quantity");
  const [pinnedQuarterSku, setPinnedQuarterSku] = useState<string | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState<string | null>(null);
  const [pinnedCategory, setPinnedCategory] = useState<string | null>(null);
  const [pinnedBrand, setPinnedBrand] = useState<string | null>(null);
  const [overviewRev, setOverviewRev] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const monthStarted = (y: number, m: MonthNumber) => monthRange(y, m) !== null;
  const formatMonthSpan = (y: number, from: MonthNumber, to: MonthNumber) =>
    from === to ? `Tháng ${from}/${y}` : `Tháng ${from}–${to}/${y}`;

  const topHasMonth = topFromMonth !== null;
  const topEndMonth = topFromMonth !== null ? (topToMonth ?? topFromMonth) : null;
  const topYearScope = useMemo(() => yearRange(topYear), [topYear]);
  const topFetchScope = useMemo(
    () => (topFromMonth && topEndMonth ? monthSpanRange(topYear, topFromMonth, topEndMonth) : null) ?? topYearScope,
    [topFromMonth, topEndMonth, topYear, topYearScope],
  );
  const topScope = useMemo(
    () => (topFromMonth && topEndMonth ? monthSpanRange(topYear, topFromMonth, topEndMonth) : topQuarter ? quarterRange(topYear, topQuarter) : null) ?? topYearScope,
    [topFromMonth, topEndMonth, topQuarter, topYear, topYearScope],
  );
  const topScopeLabel = topFromMonth && topEndMonth
    ? formatMonthSpan(topYear, topFromMonth, topEndMonth)
    : topQuarter
    ? `Quý ${topQuarter}/${topYear}`
    : `Cả năm ${topYear}`;

  const detailHasMonth = detailFromMonth !== null;
  const detailEndMonth = detailFromMonth !== null ? (detailToMonth ?? detailFromMonth) : null;
  const detailYearScope = useMemo(() => yearRange(detailYear), [detailYear]);
  const detailScope = useMemo(
    () => (detailFromMonth && detailEndMonth ? monthSpanRange(detailYear, detailFromMonth, detailEndMonth) : detailQuarter ? quarterRange(detailYear, detailQuarter) : null) ?? detailYearScope,
    [detailFromMonth, detailEndMonth, detailQuarter, detailYear, detailYearScope],
  );
  const detailScopeLabel = detailFromMonth && detailEndMonth
    ? formatMonthSpan(detailYear, detailFromMonth, detailEndMonth)
    : detailQuarter
    ? `Quý ${detailQuarter}/${detailYear}`
    : `năm ${detailYear}`;

  const quarterly = useProductInsights("quarter", topFetchScope);
  const detail = useProductInsights("month", detailScope);
  const report = detail.report;

  const chooseTopYear = (next: number) => {
    setTopYear(next);
    setTopQuarter(null);
    setTopFromMonth(null);
    setTopToMonth(null);
    setPinnedQuarterSku(null);
  };
  const chooseTopQuarter = (next: QuarterNumber | null) => {
    if (next !== null && !quarterStarted(topYear, next)) return;
    setTopQuarter(next);
    setTopFromMonth(null);
    setTopToMonth(null);
    setPinnedQuarterSku(null);
  };
  const chooseTopFromMonth = (next: MonthNumber | null) => {
    if (next === null) {
      setTopFromMonth(null);
      setTopToMonth(null);
      setPinnedQuarterSku(null);
      return;
    }
    if (!monthStarted(topYear, next)) return;
    setTopQuarter(null);
    setTopFromMonth(next);
    setTopToMonth(prev => (prev !== null && prev >= next ? prev : next));
    setPinnedQuarterSku(null);
  };
  const chooseTopToMonth = (next: MonthNumber | null) => {
    if (next === null) {
      setTopFromMonth(null);
      setTopToMonth(null);
      setPinnedQuarterSku(null);
      return;
    }
    if (!monthStarted(topYear, next)) return;
    setTopQuarter(null);
    setTopFromMonth(prev => (prev === null ? 1 : prev > next ? next : prev));
    setTopToMonth(next);
    setPinnedQuarterSku(null);
  };
  const clearDetailPins = () => {
    setPinnedMonth(null);
    setPinnedCategory(null);
    setPinnedBrand(null);
  };
  const chooseDetailYear = (next: number) => {
    setDetailYear(next);
    setDetailQuarter(null);
    setDetailFromMonth(null);
    setDetailToMonth(null);
    clearDetailPins();
  };
  const chooseDetailQuarter = (next: QuarterNumber | null) => {
    if (next !== null && !quarterStarted(detailYear, next)) return;
    setDetailQuarter(next);
    setDetailFromMonth(null);
    setDetailToMonth(null);
    clearDetailPins();
  };
  const chooseDetailFromMonth = (next: MonthNumber | null) => {
    if (next === null) {
      setDetailFromMonth(null);
      setDetailToMonth(null);
      clearDetailPins();
      return;
    }
    if (!monthStarted(detailYear, next)) return;
    setDetailQuarter(null);
    setDetailFromMonth(next);
    setDetailToMonth(prev => (prev !== null && prev >= next ? prev : next));
    clearDetailPins();
  };
  const chooseDetailToMonth = (next: MonthNumber | null) => {
    if (next === null) {
      setDetailFromMonth(null);
      setDetailToMonth(null);
      clearDetailPins();
      return;
    }
    if (!monthStarted(detailYear, next)) return;
    setDetailQuarter(null);
    setDetailFromMonth(prev => (prev === null ? 1 : prev > next ? next : prev));
    setDetailToMonth(next);
    clearDetailPins();
  };
  const chooseOverviewYear = (next: number) => {
    chooseTopYear(next);
    chooseDetailYear(next);
  };
  const chooseOverviewYearQuarter = (nextYear: number, nextQuarter: QuarterNumber) => {
    setDetailYear(nextYear);
    setDetailQuarter(quarterStarted(nextYear, nextQuarter) ? nextQuarter : null);
    setDetailFromMonth(null);
    setDetailToMonth(null);
    clearDetailPins();
  };

  // Section 1: top 10 products of the year (rows × 4 quarters) or of a selected month/month range.
  const yearTop = useMemo(() => (quarterly.report?.top_products ?? []).slice(0, 10), [quarterly.report]);
  const quarterProducts = useMemo(() => (topHasMonth ? [] : yearTop), [topHasMonth, yearTop]);
  const productQuarters = useProductQuarterSales(quarterProducts, topYear);
  const refresh = () => { quarterly.refresh(); detail.refresh(); productQuarters.refresh(); setOverviewRev(v => v + 1); };

  async function exportExcel() {
    if (!report || detail.loading || detail.error) return;
    setExporting(true);
    setExportError("");
    try {
      const [module, products] = await Promise.all([import("exceljs"), fetchAllProducts(detailScope)]);
      const Excel = ((module as unknown as { default?: typeof module }).default ?? module) as typeof import("exceljs");
      const book = buildProductInsightsWorkbook(Excel, report, products, new Date(), report);
      const blob = new Blob([await book.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = productInsightsFileName(report, vietnamDay(new Date()) ?? "hom-nay");
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setExportError(cause instanceof Error ? `Không xuất được file Excel: ${cause.message}` : "Không xuất được file Excel.");
    } finally {
      setExporting(false);
    }
  }

  const topTotals: QuarterCell[] = QUARTERS.map((_, i) => ({
    quantity: productQuarters.rows.reduce((s, r) => s + r.cells[i].quantity, 0),
    revenue: productQuarters.rows.reduce((s, r) => s + r.cells[i].revenue, 0),
  }));
  const storeTotals = storeQuarterTotals(quarterly.report?.timeline ?? [], topYear);
  const topMonthStoreQty = quarterly.report?.invoice_summary.items_sold ?? 0;
  const topMonthStoreRev = Number(quarterly.report?.invoice_summary.pre_tax_amount ?? 0);
  const topMonthTopQty = yearTop.reduce((s, p) => s + p.quantity_sold, 0);
  const topMonthTopRev = yearTop.reduce((s, p) => s + Number(p.revenue), 0);
  const sumCells = (cells: QuarterCell[]) => ({ quantity: cells.reduce((s, c) => s + c.quantity, 0), revenue: cells.reduce((s, c) => s + c.revenue, 0) });
  const excelQuarterValues = (cells: QuarterCell[]) => [...cells, sumCells(cells)].flatMap(cell => [cell.quantity, cell.revenue]);
  const quarterlyExcel = {
    headers: ["Hạng", "Sản phẩm", "SKU", "Loại sản phẩm", ...[...QUARTERS.map(q => `Quý ${q}`), "Cả năm"].flatMap(period => [
      `${period} - Số lượng`, `${period} - Doanh thu (₫)`,
    ])],
    rows: [
      ...productQuarters.rows.map(({ product, cells }, index) => [
        index + 1, product.name, product.sku, product.category_name, ...excelQuarterValues(cells),
      ]),
      [null, "Tổng top 10", null, null, ...excelQuarterValues(topTotals)],
      [null, "Toàn cửa hàng", null, null, ...excelQuarterValues(storeTotals)],
    ],
  };
  const quarterCell = (cell: QuarterCell, state: "loading" | "error" | "ok") => state === "loading" ? "…"
    : state === "error" ? <span className={styles.muted}>Lỗi</span>
    : cell.quantity === 0 && cell.revenue === 0
      ? <span className={styles.muted}>—</span>
      : (
        <span className={styles.quarterCellValue} title={`${formatNumber(cell.quantity)} SP · ${formatVND(cell.revenue)}`}>
          <strong>{formatNumber(cell.quantity)} SP</strong>
          <span className={styles.muted}>{compactVND(cell.revenue)}</span>
        </span>
      );
  const selectTopQuarter = (q: QuarterNumber | null) => {
    if (q === null) {
      setTopQuarter(null);
      return;
    }
    if (!quarterStarted(topYear, q)) return;
    setTopQuarter(prev => (prev === q ? null : q));
  };
  const months = report?.timeline ?? [];
  const monthTotal = {
    quantity: months.reduce((s, m) => s + m.items_sold, 0),
    invoices: months.reduce((s, m) => s + m.invoice_count, 0),
    revenue: months.reduce((s, m) => s + Number(m.pre_tax), 0),
  };
  const categories = report?.categories ?? [];
  const brands = report?.top_brands ?? [];

  const detailState = detail.loading ? <p className={styles.empty} role="status">Đang tải {detailScopeLabel}…</p>
    : detail.error ? <p className={styles.dateFilterError} role="alert">{detail.error}</p> : null;

  const section2Table = (
    <table className={`${base.timelineTable} ${styles.compactTable}`}>
      <colgroup>
        <col style={{ width: "24%" }} />
        <col style={{ width: "14%" }} />
        <col style={{ width: "14%" }} />
        <col style={{ width: "32%" }} />
        <col style={{ width: "16%" }} />
      </colgroup>
      <thead>
        <tr>
          <th>Tháng</th>
          <th className={styles.num}>SL bán</th>
          <th className={styles.num}>Hóa đơn</th>
          <th className={styles.num}>Doanh thu</th>
          <th className={styles.num}>Tỷ trọng</th>
        </tr>
      </thead>
      <tbody>
        {months.map(m => (
          <tr
            key={m.period}
            className={`${styles.clickableRow} ${pinnedMonth === m.period ? styles.pinnedTableRow : ""}`}
            onClick={() => setPinnedMonth(prev => (prev === m.period ? null : m.period))}
          >
            <td className={styles.truncate} title={m.label}><strong>{m.label}</strong></td>
            <td className={styles.num}>{formatNumber(m.items_sold)}</td>
            <td className={styles.num}>{formatNumber(m.invoice_count)}</td>
            <td className={styles.num} title={formatVND(m.pre_tax)} data-excel-value={m.pre_tax}><strong>{formatVND(m.pre_tax)}</strong></td>
            <td className={styles.num}>{share(Number(m.pre_tax), monthTotal.revenue)}%</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className={styles.totalRow}>
          <td>Tổng</td>
          <td className={styles.num}>{formatNumber(monthTotal.quantity)}</td>
          <td className={styles.num}>{formatNumber(monthTotal.invoices)}</td>
          <td className={styles.num} title={formatVND(monthTotal.revenue)} data-excel-value={monthTotal.revenue}>{formatVND(monthTotal.revenue)}</td>
          <td className={styles.num}>{monthTotal.revenue > 0 ? "100%" : "—"}</td>
        </tr>
      </tfoot>
    </table>
  );

  return (
    <div className={base.page}>
      <div className={base.heading}>
        <div className={base.headingTitle}>
          <h1><BarChart3 size={26} color="#14a800" /> Thống kê sản phẩm & hóa đơn</h1>
        </div>
        <div className={base.headingActions}>
          <button type="button" className={base.btn} onClick={refresh} disabled={quarterly.loading || detail.loading || productQuarters.loading}>
            <RefreshCw size={16} /> Làm mới
          </button>
          <button type="button" className={`${base.btn} ${base.btnPrimary}`} onClick={() => void exportExcel()}
            disabled={!report || detail.loading || Boolean(detail.error) || exporting}>
            <Download size={16} /> {exporting ? "Đang xuất…" : "Xuất Excel"}
          </button>
        </div>
      </div>
      {exportError && <p className={`${base.stateBox} ${base.errorBox}`} role="alert" style={{ marginTop: 0 }}>{exportError}</p>}

      {/* Tổng hợp thu - chi nhiều năm, tiền bán SP theo quý các năm, theo nhân viên & khách hàng */}
      <FinancialOverviewPanel
        selectedYear={detailYear}
        selectedQuarter={!detailHasMonth ? detailQuarter : null}
        scope={detailScope}
        scopeLabel={detailScopeLabel}
        revision={overviewRev}
        onYearsLoaded={handleYearsLoaded}
        onSelectYear={chooseOverviewYear}
        onSelectYearQuarter={chooseOverviewYearQuarter}
      />

      {/* Bộ lọc riêng cho mục 1 */}
      <div className={base.periodCard} role="group" aria-label="Bộ lọc thời gian mục 1">
        <div className={styles.scopeBar}>
          <span className={styles.pairTag}>Bộ lọc mục 1</span>
          <label className={styles.yearSelect}>
            <span>Năm</span>
            <select value={topYear} onChange={e => chooseTopYear(Number(e.target.value))} aria-label="Chọn năm mục 1">
              {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className={styles.yearSelect}>
            <span>Quý</span>
            <select
              value={!topHasMonth ? (topQuarter ?? "") : ""}
              onChange={e => chooseTopQuarter(e.target.value ? (Number(e.target.value) as QuarterNumber) : null)}
              aria-label="Chọn quý mục 1"
            >
              <option value="">Tất cả quý</option>
              {QUARTERS.map(q => (
                <option key={q} value={q} disabled={!quarterStarted(topYear, q)}>
                  Quý {q}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.yearSelect}>
            <span>Từ tháng</span>
            <select
              value={topFromMonth ?? ""}
              onChange={e => chooseTopFromMonth(e.target.value ? (Number(e.target.value) as MonthNumber) : null)}
              aria-label="Chọn từ tháng mục 1"
            >
              <option value="">Tất cả tháng</option>
              {MONTHS.map(m => (
                <option key={m} value={m} disabled={!monthStarted(topYear, m)}>
                  Tháng {m}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.yearSelect}>
            <span>Đến tháng</span>
            <select
              value={topEndMonth ?? ""}
              onChange={e => chooseTopToMonth(e.target.value ? (Number(e.target.value) as MonthNumber) : null)}
              aria-label="Chọn đến tháng mục 1"
            >
              <option value="">Tất cả tháng</option>
              {MONTHS.map(m => (
                <option key={m} value={m} disabled={!monthStarted(topYear, m) || (topFromMonth !== null && m < topFromMonth)}>
                  Tháng {m}
                </option>
              ))}
            </select>
          </label>
          <span className={styles.scopeChip}>
            Đang xem: <strong>{topScopeLabel}</strong>
            {topScope.start && <small> ({topScope.start} → {topScope.end})</small>}
            {(topQuarter !== null || topHasMonth) && (
              <button
                type="button"
                onClick={() => chooseTopQuarter(null)}
                aria-label="Xem cả năm mục 1"
              >
                <X size={13} /> Cả năm
              </button>
            )}
          </span>
        </div>
      </div>

      {/* 1. Top 10 sản phẩm theo quý / theo khoảng tháng */}
      <Pair
        index={1}
        icon={<Calendar size={18} color="#14a800" />}
        title={topHasMonth ? `Top 10 sản phẩm · ${topScopeLabel}` : `Top 10 sản phẩm theo quý · năm ${topYear}`}
        fileName={`top-10-san-pham-${topFetchScope.start ?? "tat-ca"}-${topFetchScope.end ?? ""}.xlsx`}
        sheetName="Top 10 sản phẩm"
        excelData={topHasMonth ? undefined : quarterlyExcel}
        tableDisabled={quarterly.loading || !!quarterly.error || (!topHasMonth && (productQuarters.loading || productQuarters.failed > 0)) || yearTop.length === 0}
        chartTools={
          <div className={base.periodTabs} aria-label="Chỉ số biểu đồ mục 1">
            {([["quantity", "Số lượng"], ["revenue", "Doanh thu"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={quarterMetric === key}
                className={`${base.periodTab} ${quarterMetric === key ? base.periodTabActive : ""}`} onClick={() => setQuarterMetric(key)}>
                {label}
              </button>
            ))}
          </div>
        }
        table={quarterly.error ? <p className={styles.dateFilterError} role="alert">{quarterly.error}</p>
          : quarterly.loading ? <p className={styles.empty} role="status">Đang tải {topScopeLabel}…</p>
          : yearTop.length === 0 ? <p className={styles.empty}>Chưa có sản phẩm bán ra trong {topScopeLabel}.</p>
          : topHasMonth ? (
          <table className={`${base.timelineTable} ${styles.compactTable}`}>
            <colgroup>
              <col style={{ width: "42%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "28%" }} />
              <col style={{ width: "16%" }} />
            </colgroup>
            <thead>
              <tr>
                <th>Top 10 sản phẩm</th>
                <th className={styles.num}>Đã bán</th>
                <th className={styles.num}>Doanh thu</th>
                <th className={styles.num}>Tỷ trọng</th>
              </tr>
            </thead>
            <tbody>
              {yearTop.map((p, index) => {
                const rankClass = index === 0 ? styles.rank1 : index === 1 ? styles.rank2 : index === 2 ? styles.rank3 : "";
                const isPinnedRow = pinnedQuarterSku === p.sku;
                return (
                  <tr
                    key={p.sku}
                    className={`${styles.clickableRow} ${isPinnedRow ? styles.pinnedTableRow : ""}`}
                    onClick={() => setPinnedQuarterSku(prev => (prev === p.sku ? null : p.sku))}
                  >
                    <td>
                      <div className={styles.rankProductCell}>
                        <span className={`${styles.rankBadge} ${rankClass}`}>{index + 1}</span>
                        <div className={styles.rankProductInfo}>
                          <strong className={styles.truncate} title={`${p.name} (${p.sku})`}>{p.name}</strong>
                          <small className={`${styles.muted} ${styles.truncate}`}>{p.sku} · {p.category_name}</small>
                        </div>
                      </div>
                    </td>
                    <td className={styles.num}><strong>{formatNumber(p.quantity_sold)} SP</strong></td>
                    <td className={styles.num} title={formatVND(p.revenue)} data-excel-value={p.revenue}><strong>{formatVND(p.revenue)}</strong></td>
                    <td className={styles.num}>{share(Number(p.revenue), topMonthStoreRev)}%</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className={styles.totalRow}>
                <td>Tổng top 10</td>
                <td className={styles.num}>{formatNumber(topMonthTopQty)} SP</td>
                <td className={styles.num} title={formatVND(topMonthTopRev)} data-excel-value={topMonthTopRev}>{formatVND(topMonthTopRev)}</td>
                <td className={styles.num}>{share(topMonthTopRev, topMonthStoreRev)}%</td>
              </tr>
              <tr className={styles.totalRow}>
                <td>Toàn cửa hàng</td>
                <td className={styles.num}>{formatNumber(topMonthStoreQty)} SP</td>
                <td className={styles.num} title={formatVND(topMonthStoreRev)} data-excel-value={topMonthStoreRev}>{formatVND(topMonthStoreRev)}</td>
                <td className={styles.num}>{topMonthStoreRev > 0 ? "100%" : "—"}</td>
              </tr>
            </tfoot>
          </table>
        ) : (
          <div>
            {productQuarters.failed > 0 && (
              <p className={styles.dateFilterError} role="alert">Không tải được số liệu quý của {productQuarters.failed} sản phẩm. Nhấn “Làm mới” để thử lại.</p>
            )}
            <table className={`${base.timelineTable} ${styles.quarterTable}`}>
              <colgroup>
                <col style={{ width: "30%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
                <col style={{ width: "14%" }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Top 10 sản phẩm</th>
                  {QUARTERS.map(q => (
                    <th key={q} className={styles.num}>
                      <button type="button" disabled={!quarterStarted(topYear, q)} aria-pressed={topQuarter === q}
                        className={`${styles.thButton} ${topQuarter === q ? styles.thButtonActive : ""}`}
                        title={quarterStarted(topYear, q) ? `Chỉ xem Quý ${q}/${topYear} ở mục 1` : `Quý ${q}/${topYear} chưa bắt đầu`}
                        onClick={() => selectTopQuarter(q)}>
                        Quý {q}
                      </button>
                    </th>
                  ))}
                  <th className={styles.num}>Cả năm</th>
                </tr>
              </thead>
              <tbody>
                {productQuarters.rows.map((row, index) => {
                  const rankClass = index === 0 ? styles.rank1 : index === 1 ? styles.rank2 : index === 2 ? styles.rank3 : "";
                  const cellState = productQuarters.loading ? "loading" : row.loaded ? "ok" : "error";
                  const isPinnedRow = pinnedQuarterSku === row.product.sku;
                  return (
                    <tr
                      key={row.product.sku}
                      className={`${styles.clickableRow} ${isPinnedRow ? styles.pinnedTableRow : ""}`}
                      onClick={() => setPinnedQuarterSku(prev => (prev === row.product.sku ? null : row.product.sku))}
                    >
                      <td>
                        <div className={styles.rankProductCell}>
                          <span className={`${styles.rankBadge} ${rankClass}`}>{index + 1}</span>
                          <span
                            className={styles.productColorDot}
                            style={{ backgroundColor: PRODUCT_COLORS[index % PRODUCT_COLORS.length] }}
                            aria-hidden="true"
                          />
                          <div className={styles.rankProductInfo}>
                            <strong className={styles.truncate} title={`${row.product.name} (${row.product.sku})`}>{row.product.name}</strong>
                            <small className={`${styles.muted} ${styles.truncate}`}>{row.product.sku} · {row.product.category_name}</small>
                          </div>
                        </div>
                      </td>
                      {row.cells.map((cell, i) => (
                        <td key={i} className={`${styles.num} ${topQuarter === QUARTERS[i] ? styles.quarterBestCell : ""}`}>{quarterCell(cell, cellState)}</td>
                      ))}
                      <td className={styles.num}>{quarterCell(row.total, cellState)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className={styles.totalRow}>
                  <td>Tổng top 10</td>
                  {topTotals.map((cell, i) => (
                    <td key={i} className={`${styles.num} ${topQuarter === QUARTERS[i] ? styles.quarterBestCell : ""}`}>
                      {quarterCell(cell, productQuarters.loading ? "loading" : "ok")}
                    </td>
                  ))}
                  <td className={styles.num}>{quarterCell(sumCells(topTotals), productQuarters.loading ? "loading" : "ok")}</td>
                </tr>
                <tr className={styles.totalRow}>
                  <td>Toàn cửa hàng</td>
                  {storeTotals.map((cell, i) => (
                    <td key={i} className={`${styles.num} ${topQuarter === QUARTERS[i] ? styles.quarterBestCell : ""}`}>
                      {quarterCell(cell, "ok")}
                    </td>
                  ))}
                  <td className={styles.num}>{quarterCell(sumCells(storeTotals), "ok")}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        chart={quarterly.error || quarterly.loading ? null
          : topHasMonth ? (
            yearTop.length === 0 ? <p className={styles.empty}>Chưa có sản phẩm bán ra trong {topScopeLabel}.</p> : (
              <BarChart
                unit={quarterMetric === "quantity" ? "count" : "money"}
                ariaLabel={`Biểu đồ cột dọc top ${yearTop.length} sản phẩm ${topScopeLabel}`}
                pinnedPeriod={pinnedQuarterSku}
                onPinChange={setPinnedQuarterSku}
                points={yearTop.map((p, index) => ({
                  period: p.sku,
                  axisLabel: `#${index + 1}`,
                  label: `#${index + 1} · ${p.name}`,
                  value: quarterMetric === "quantity" ? p.quantity_sold : Number(p.revenue),
                  details: [
                    ["SKU", p.sku],
                    ["Loại", p.category_name],
                    ["Đã bán", `${formatNumber(p.quantity_sold)} SP`],
                    ["Doanh thu", formatVND(p.revenue)],
                    ["Tỷ trọng", `${share(Number(p.revenue), topMonthStoreRev)}%`],
                  ],
                }))}
              />
            )
          ) : (
            <ProductQuarterChart
              rows={productQuarters.rows}
              metric={quarterMetric}
              selected={topQuarter}
              year={topYear}
              loading={productQuarters.loading}
              pinnedSku={pinnedQuarterSku}
              onPinSku={setPinnedQuarterSku}
              onSelect={selectTopQuarter}
            />
          )}
      />

      {/* Bộ lọc riêng cho mục 2, 3, 4 */}
      <div className={base.periodCard} role="group" aria-label="Bộ lọc thời gian mục 2, 3, 4">
        <div className={styles.scopeBar}>
          <span className={styles.pairTag}>Bộ lọc mục 2–4</span>
          <label className={styles.yearSelect}>
            <span>Năm</span>
            <select value={detailYear} onChange={e => chooseDetailYear(Number(e.target.value))} aria-label="Chọn năm mục 2 đến 4">
              {yearOptions.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
          <label className={styles.yearSelect}>
            <span>Quý</span>
            <select
              value={!detailHasMonth ? (detailQuarter ?? "") : ""}
              onChange={e => chooseDetailQuarter(e.target.value ? (Number(e.target.value) as QuarterNumber) : null)}
              aria-label="Chọn quý mục 2 đến 4"
            >
              <option value="">Tất cả quý</option>
              {QUARTERS.map(q => (
                <option key={q} value={q} disabled={!quarterStarted(detailYear, q)}>
                  Quý {q}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.yearSelect}>
            <span>Từ tháng</span>
            <select
              value={detailFromMonth ?? ""}
              onChange={e => chooseDetailFromMonth(e.target.value ? (Number(e.target.value) as MonthNumber) : null)}
              aria-label="Chọn từ tháng mục 2 đến 4"
            >
              <option value="">Tất cả tháng</option>
              {MONTHS.map(m => (
                <option key={m} value={m} disabled={!monthStarted(detailYear, m)}>
                  Tháng {m}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.yearSelect}>
            <span>Đến tháng</span>
            <select
              value={detailEndMonth ?? ""}
              onChange={e => chooseDetailToMonth(e.target.value ? (Number(e.target.value) as MonthNumber) : null)}
              aria-label="Chọn đến tháng mục 2 đến 4"
            >
              <option value="">Tất cả tháng</option>
              {MONTHS.map(m => (
                <option key={m} value={m} disabled={!monthStarted(detailYear, m) || (detailFromMonth !== null && m < detailFromMonth)}>
                  Tháng {m}
                </option>
              ))}
            </select>
          </label>
          <span className={styles.scopeChip}>
            Đang xem: <strong>{detailHasMonth && detailFromMonth && detailEndMonth ? formatMonthSpan(detailYear, detailFromMonth, detailEndMonth) : detailQuarter ? `Quý ${detailQuarter}/${detailYear}` : `Cả năm ${detailYear}`}</strong>
            {detailScope.start && <small> ({detailScope.start} → {detailScope.end})</small>}
            {(detailQuarter !== null || detailHasMonth) && (
              <button type="button" onClick={() => chooseDetailQuarter(null)} aria-label="Xem cả năm mục 2 đến 4">
                <X size={13} /> Cả năm
              </button>
            )}
          </span>
        </div>
      </div>

      {/* 2. Theo tháng */}
      <Pair
        index={2}
        icon={<CalendarDays size={18} color="#14a800" />}
        title={`Theo tháng · ${detailScopeLabel}`}
        fileName={`doanh-thu-theo-thang-${detailScope.start ?? "tat-ca"}-${detailScope.end ?? ""}.xlsx`}
        sheetName="Doanh thu theo tháng"
        tableDisabled={detail.loading || !!detail.error || months.length === 0}
        chartTools={
          <div className={base.periodTabs} aria-label="Chỉ số biểu đồ tháng">
            {(Object.keys(MONTH_METRICS) as MonthMetric[]).map(key => (
              <button key={key} type="button" aria-pressed={monthMetric === key}
                className={`${base.periodTab} ${monthMetric === key ? base.periodTabActive : ""}`} onClick={() => setMonthMetric(key)}>
                {MONTH_METRICS[key].tab}
              </button>
            ))}
          </div>
        }
        table={detailState ?? (months.length === 0 ? <p className={styles.empty}>Chưa có hóa đơn trong {detailScopeLabel}.</p> : section2Table)}
        chart={detailState ? null : months.length === 0 ? <p className={styles.empty}>Chưa có hóa đơn trong {detailScopeLabel}.</p> : (
          <BarChart
            unit={MONTH_METRICS[monthMetric].unit}
            ariaLabel={`${MONTH_METRICS[monthMetric].tab} theo tháng, ${detailScopeLabel}`}
            pinnedPeriod={pinnedMonth}
            onPinChange={setPinnedMonth}
            points={months.map(m => ({
              period: m.period, label: m.label, value: MONTH_METRICS[monthMetric].value(m),
              details: [["Số lượng", formatNumber(m.items_sold)], ["Hóa đơn", formatNumber(m.invoice_count)], ["Doanh thu", formatVND(m.pre_tax)]],
            }))}
          />
        )}
      />

      {/* 3. Theo loại sản phẩm */}
      <Pair
        index={3}
        icon={<Layers size={18} color="#14a800" />}
        title={`Theo loại sản phẩm · ${detailScopeLabel}`}
        fileName={`theo-loai-san-pham-${detailScope.start ?? "tat-ca"}-${detailScope.end ?? ""}.xlsx`}
        sheetName="Theo loại sản phẩm"
        tableDisabled={detail.loading || !!detail.error || categories.length === 0}
        table={detailState ?? (categories.length === 0 ? <p className={styles.empty}>Chưa có loại sản phẩm.</p> : (
          <table className={`${base.timelineTable} ${styles.compactTable}`}>
            <colgroup>
              <col style={{ width: "34%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "13%" }} />
              <col style={{ width: "24%" }} />
              <col style={{ width: "15%" }} />
            </colgroup>
            <thead>
              <tr>
                <th>Loại sản phẩm</th>
                <th className={styles.num}>Đã bán</th>
                <th className={styles.num}>Tồn</th>
                <th className={styles.num}>Doanh thu</th>
                <th className={styles.num}>Tỷ trọng</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat, index) => (
                <tr
                  key={cat.category_id}
                  className={`${styles.clickableRow} ${pinnedCategory === cat.category_name ? styles.pinnedTableRow : ""}`}
                  onClick={() => setPinnedCategory(prev => (prev === cat.category_name ? null : cat.category_name))}
                >
                  <td className={styles.truncate} title={cat.category_name}>
                    <span className={styles.legendDot} style={{ backgroundColor: index < 7 && Number(cat.revenue) > 0 ? PALETTE[index % PALETTE.length] : "#cbd5e1" }} />
                    <strong>{cat.category_name}</strong>
                  </td>
                  <td className={styles.num}>{formatNumber(cat.quantity_sold)}</td>
                  <td className={styles.num}>{formatNumber(cat.available_units)}</td>
                  <td className={styles.num} title={formatVND(cat.revenue)} data-excel-value={cat.revenue}><strong>{compactVND(Number(cat.revenue))}</strong></td>
                  <td className={styles.num}>{cat.revenue_percentage}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
        chart={detailState ? null : (
          <PieChartSVG
            title="Tỷ trọng doanh thu"
            slices={categories.slice(0, 7).filter(c => Number(c.revenue) > 0).map((cat) => ({
              label: cat.category_name, value: Number(cat.revenue), percentage: cat.revenue_percentage,
              color: PALETTE[categories.indexOf(cat) % PALETTE.length],
            }))}
            selectedLabel={pinnedCategory}
            onSliceClick={label => setPinnedCategory(prev => (prev === label ? null : label))}
            centerLabel={compactVND(categories.reduce((s, c) => s + Number(c.revenue), 0))}
            centerSub="doanh thu"
            emptyText="Chưa có doanh thu"
          />
        )}
      />

      {/* 4. Theo thương hiệu */}
      <Pair
        index={4}
        icon={<Tag size={18} color="#14a800" />}
        title={`Theo thương hiệu · ${detailScopeLabel}`}
        fileName={`theo-thuong-hieu-${detailScope.start ?? "tat-ca"}-${detailScope.end ?? ""}.xlsx`}
        sheetName="Theo thương hiệu"
        tableDisabled={detail.loading || !!detail.error || brands.length === 0}
        table={detailState ?? (brands.length === 0 ? <p className={styles.empty}>Chưa có dữ liệu thương hiệu.</p> : (
          <table className={`${base.timelineTable} ${styles.compactTable}`}>
            <colgroup>
              <col style={{ width: "34%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "14%" }} />
              <col style={{ width: "23%" }} />
              <col style={{ width: "15%" }} />
            </colgroup>
            <thead>
              <tr>
                <th>Thương hiệu</th>
                <th className={styles.num}>SP bán</th>
                <th className={styles.num}>Đã bán</th>
                <th className={styles.num}>Doanh thu</th>
                <th className={styles.num}>Tỷ trọng</th>
              </tr>
            </thead>
            <tbody>
              {brands.map((b, index) => (
                <tr
                  key={b.brand}
                  className={`${styles.clickableRow} ${pinnedBrand === b.brand ? styles.pinnedTableRow : ""}`}
                  onClick={() => setPinnedBrand(prev => (prev === b.brand ? null : b.brand))}
                >
                  <td className={styles.truncate} title={b.brand}>
                    <span className={styles.legendDot} style={{ backgroundColor: index < 7 && Number(b.revenue) > 0 ? PALETTE[index % PALETTE.length] : "#cbd5e1" }} />
                    <strong>{b.brand}</strong>
                  </td>
                  <td className={styles.num}>{formatNumber(b.product_count)}</td>
                  <td className={styles.num}>{formatNumber(b.quantity_sold)}</td>
                  <td className={styles.num} title={formatVND(b.revenue)} data-excel-value={b.revenue}><strong>{compactVND(Number(b.revenue))}</strong></td>
                  <td className={styles.num}>{b.revenue_percentage}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
        chart={detailState ? null : (
          <PieChartSVG
            title="Tỷ trọng doanh thu"
            slices={brands.slice(0, 7).filter(b => Number(b.revenue) > 0).map(b => ({
              label: b.brand, value: Number(b.revenue), percentage: b.revenue_percentage,
              color: PALETTE[brands.indexOf(b) % PALETTE.length],
            }))}
            selectedLabel={pinnedBrand}
            onSliceClick={label => setPinnedBrand(prev => (prev === label ? null : label))}
            centerLabel={compactVND(brands.reduce((s, b) => s + Number(b.revenue), 0))}
            centerSub="doanh thu"
            emptyText="Chưa có doanh thu"
          />
        )}
      />
    </div>
  );
}
