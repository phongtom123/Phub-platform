"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { BarChart3, Calendar, Download, RefreshCw, X } from "lucide-react";
import base from "../customer-insights/customer-insights.module.css";
import { vietnamDay } from "../dashboard/dashboard-data";
import { BarChart } from "./bar-chart";
import { rankBadgeClass } from "./chart-utils";
import { FinancialOverviewPanel } from "./financial-overview-panel";
import {
  compactVND,
  fetchAllProducts,
  fetchProductInsights,
  formatNumber,
  formatVND,
  MONTHS,
  monthRange,
  monthSpanRange,
  quarterRange,
  yearRange,
  type InsightsRange,
  type MonthNumber,
  type ProductSalesItem,
} from "./product-insights-data";
import { buildProductInsightsWorkbook, productInsightsFileName } from "./product-insights-xlsx";
import styles from "./product-insights.module.css";
import {
  PRODUCT_COLORS,
  ProductQuarterChart,
  QUARTERS,
  quarterStarted,
  storeQuarterTotals,
  useProductQuarterSales,
  type ProductQuarterRow,
  type QuarterCell,
  type QuarterNumber,
} from "./quarterly-product-comparison";
import { ReportTableActions } from "./report-table-actions";
import { useProductInsights } from "./use-product-insights";

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);
const monthStarted = (year: number, month: MonthNumber) => monthRange(year, month) !== null;
const formatMonthSpan = (year: number, from: MonthNumber, to: MonthNumber) =>
  from === to ? `Tháng ${from}/${year}` : `Tháng ${from}–${to}/${year}`;

function sumQuarterCells(cells: QuarterCell[]): QuarterCell {
  return {
    quantity: cells.reduce((sum, cell) => sum + cell.quantity, 0),
    revenue: cells.reduce((sum, cell) => sum + cell.revenue, 0),
  };
}

function buildQuarterlyExcel(rows: ProductQuarterRow[], topTotals: QuarterCell[], storeTotals: QuarterCell[]) {
  const periods = [...QUARTERS.map(q => `Quý ${q}`), "Cả năm"];
  const flatten = (cells: QuarterCell[]) => [...cells, sumQuarterCells(cells)].flatMap(c => [c.quantity, c.revenue]);

  return {
    headers: ["Hạng", "Sản phẩm", "SKU", "Loại sản phẩm", ...periods.flatMap(p => [`${p} - Số lượng`, `${p} - Doanh thu (₫)`])],
    rows: [
      ...rows.map(({ product, cells }, index) => [index + 1, product.name, product.sku, product.category_name, ...flatten(cells)]),
      [null, "Tổng top 10", null, null, ...flatten(topTotals)],
      [null, "Toàn cửa hàng", null, null, ...flatten(storeTotals)],
    ],
  };
}

function renderQuarterCell(cell: QuarterCell, state: "loading" | "error" | "ok") {
  if (state === "loading") return "…";
  if (state === "error") return <span className={styles.muted}>Lỗi</span>;
  if (cell.quantity === 0 && cell.revenue === 0) return <span className={styles.muted}>—</span>;
  return (
    <span className={styles.quarterCellValue} title={`${formatNumber(cell.quantity)} SP · ${formatVND(cell.revenue)}`}>
      <strong>{formatNumber(cell.quantity)} SP</strong>
      <span className={styles.muted}>{compactVND(cell.revenue)}</span>
    </span>
  );
}

/** Thanh lọc thời gian dùng chung cho Top 10 sản phẩm và phạm vi "Kỳ đang xem" ở bảng tổng hợp. */
function TimeFilterBar({
  year,
  yearOptions,
  quarter,
  fromMonth,
  endMonth,
  scope,
  scopeLabel,
  onSelectYear,
  onSelectQuarter,
  onSelectFromMonth,
  onSelectToMonth,
}: {
  year: number;
  yearOptions: number[];
  quarter: QuarterNumber | null;
  fromMonth: MonthNumber | null;
  endMonth: MonthNumber | null;
  scope: InsightsRange;
  scopeLabel: string;
  onSelectYear: (year: number) => void;
  onSelectQuarter: (quarter: QuarterNumber | null) => void;
  onSelectFromMonth: (month: MonthNumber | null) => void;
  onSelectToMonth: (month: MonthNumber | null) => void;
}) {
  const hasMonth = fromMonth !== null;

  return (
    <div className={base.periodCard} role="group" aria-label="Bộ lọc thời gian">
      <div className={styles.scopeBar}>
        <span className={styles.pairTag}>Bộ lọc thời gian</span>

        <label className={styles.yearSelect}>
          <span>Năm</span>
          <select value={year} onChange={e => onSelectYear(Number(e.target.value))} aria-label="Chọn năm">
            {yearOptions.map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>

        <label className={styles.yearSelect}>
          <span>Quý</span>
          <select
            value={!hasMonth ? (quarter ?? "") : ""}
            onChange={e => onSelectQuarter(e.target.value ? (Number(e.target.value) as QuarterNumber) : null)}
            aria-label="Chọn quý"
          >
            <option value="">Tất cả quý</option>
            {QUARTERS.map(q => (
              <option key={q} value={q} disabled={!quarterStarted(year, q)}>Quý {q}</option>
            ))}
          </select>
        </label>

        <label className={styles.yearSelect}>
          <span>Từ tháng</span>
          <select
            value={fromMonth ?? ""}
            onChange={e => onSelectFromMonth(e.target.value ? (Number(e.target.value) as MonthNumber) : null)}
            aria-label="Chọn từ tháng"
          >
            <option value="">Tất cả tháng</option>
            {MONTHS.map(m => (
              <option key={m} value={m} disabled={!monthStarted(year, m)}>Tháng {m}</option>
            ))}
          </select>
        </label>

        <label className={styles.yearSelect}>
          <span>Đến tháng</span>
          <select
            value={endMonth ?? ""}
            onChange={e => onSelectToMonth(e.target.value ? (Number(e.target.value) as MonthNumber) : null)}
            aria-label="Chọn đến tháng"
          >
            <option value="">Tất cả tháng</option>
            {MONTHS.map(m => (
              <option key={m} value={m} disabled={!monthStarted(year, m) || (fromMonth !== null && m < fromMonth)}>
                Tháng {m}
              </option>
            ))}
          </select>
        </label>

        <span className={styles.scopeChip}>
          Đang xem: <strong>{scopeLabel}</strong>
          {scope.start && <small> ({scope.start} → {scope.end})</small>}
          {(quarter !== null || hasMonth) && (
            <button type="button" onClick={() => onSelectQuarter(null)} aria-label="Xem cả năm">
              <X size={13} /> Cả năm
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

/** Bảng Top 10 sản phẩm khi lọc theo tháng hoặc khoảng tháng. */
function MonthlyTopProductsTable({
  products,
  storeQuantity,
  storeRevenue,
  pinnedSku,
  onTogglePin,
}: {
  products: ProductSalesItem[];
  storeQuantity: number;
  storeRevenue: number;
  pinnedSku: string | null;
  onTogglePin: (sku: string) => void;
}) {
  const topQuantity = products.reduce((sum, p) => sum + p.quantity_sold, 0);
  const topRevenue = products.reduce((sum, p) => sum + Number(p.revenue), 0);

  return (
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
        {products.map((product, index) => (
          <tr
            key={product.sku}
            className={`${styles.clickableRow} ${pinnedSku === product.sku ? styles.pinnedTableRow : ""}`}
            onClick={() => onTogglePin(product.sku)}
          >
            <td>
              <div className={styles.rankProductCell}>
                <span className={`${styles.rankBadge} ${rankBadgeClass(index, styles)}`}>{index + 1}</span>
                <div className={styles.rankProductInfo}>
                  <strong className={styles.truncate} title={`${product.name} (${product.sku})`}>{product.name}</strong>
                  <small className={`${styles.muted} ${styles.truncate}`}>{product.sku} · {product.category_name}</small>
                </div>
              </div>
            </td>
            <td className={styles.num}><strong>{formatNumber(product.quantity_sold)} SP</strong></td>
            <td className={styles.num} title={formatVND(product.revenue)} data-excel-value={product.revenue}>
              <strong>{formatVND(product.revenue)}</strong>
            </td>
            <td className={styles.num}>{share(Number(product.revenue), storeRevenue)}%</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className={styles.totalRow}>
          <td>Tổng top 10</td>
          <td className={styles.num}>{formatNumber(topQuantity)} SP</td>
          <td className={styles.num} title={formatVND(topRevenue)} data-excel-value={topRevenue}>{formatVND(topRevenue)}</td>
          <td className={styles.num}>{share(topRevenue, storeRevenue)}%</td>
        </tr>
        <tr className={styles.totalRow}>
          <td>Toàn cửa hàng</td>
          <td className={styles.num}>{formatNumber(storeQuantity)} SP</td>
          <td className={styles.num} title={formatVND(storeRevenue)} data-excel-value={storeRevenue}>{formatVND(storeRevenue)}</td>
          <td className={styles.num}>{storeRevenue > 0 ? "100%" : "—"}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Bảng Top 10 sản phẩm theo 4 quý của một năm. */
function QuarterlyTopProductsTable({
  year,
  rows,
  topTotals,
  storeTotals,
  loading,
  failed,
  selectedQuarter,
  pinnedSku,
  onToggleQuarter,
  onTogglePin,
}: {
  year: number;
  rows: ProductQuarterRow[];
  topTotals: QuarterCell[];
  storeTotals: QuarterCell[];
  loading: boolean;
  failed: number;
  selectedQuarter: QuarterNumber | null;
  pinnedSku: string | null;
  onToggleQuarter: (quarter: QuarterNumber) => void;
  onTogglePin: (sku: string) => void;
}) {
  return (
    <div>
      {failed > 0 && (
        <p className={styles.dateFilterError} role="alert">
          Không tải được số liệu quý của {failed} sản phẩm. Nhấn “Làm mới” để thử lại.
        </p>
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
                <button
                  type="button"
                  disabled={!quarterStarted(year, q)}
                  aria-pressed={selectedQuarter === q}
                  className={`${styles.thButton} ${selectedQuarter === q ? styles.thButtonActive : ""}`}
                  title={quarterStarted(year, q) ? `Chỉ xem Quý ${q}/${year}` : `Quý ${q}/${year} chưa bắt đầu`}
                  onClick={() => onToggleQuarter(q)}
                >
                  Quý {q}
                </button>
              </th>
            ))}
            <th className={styles.num}>Cả năm</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const cellState = loading ? "loading" : row.loaded ? "ok" : "error";
            return (
              <tr
                key={row.product.sku}
                className={`${styles.clickableRow} ${pinnedSku === row.product.sku ? styles.pinnedTableRow : ""}`}
                onClick={() => onTogglePin(row.product.sku)}
              >
                <td>
                  <div className={styles.rankProductCell}>
                    <span className={`${styles.rankBadge} ${rankBadgeClass(index, styles)}`}>{index + 1}</span>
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
                  <td key={i} className={`${styles.num} ${selectedQuarter === QUARTERS[i] ? styles.quarterBestCell : ""}`}>
                    {renderQuarterCell(cell, cellState)}
                  </td>
                ))}
                <td className={styles.num}>{renderQuarterCell(row.total, cellState)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className={styles.totalRow}>
            <td>Tổng top 10</td>
            {topTotals.map((cell, i) => (
              <td key={i} className={`${styles.num} ${selectedQuarter === QUARTERS[i] ? styles.quarterBestCell : ""}`}>
                {renderQuarterCell(cell, loading ? "loading" : "ok")}
              </td>
            ))}
            <td className={styles.num}>{renderQuarterCell(sumQuarterCells(topTotals), loading ? "loading" : "ok")}</td>
          </tr>
          <tr className={styles.totalRow}>
            <td>Toàn cửa hàng</td>
            {storeTotals.map((cell, i) => (
              <td key={i} className={`${styles.num} ${selectedQuarter === QUARTERS[i] ? styles.quarterBestCell : ""}`}>
                {renderQuarterCell(cell, "ok")}
              </td>
            ))}
            <td className={styles.num}>{renderQuarterCell(sumQuarterCells(storeTotals), "ok")}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function ProductInsightsView() {
  const currentYear = Number((vietnamDay(new Date()) ?? "2026-01-01").slice(0, 4));
  const [dataYears, setDataYears] = useState<number[]>([]);
  const yearOptions = useMemo(() => {
    const years = new Set([currentYear, currentYear - 1, currentYear - 2, currentYear - 3, ...dataYears]);
    return Array.from(years).sort((a, b) => b - a);
  }, [currentYear, dataYears]);
  const handleYearsLoaded = useCallback((years: number[]) => setDataYears(years), []);

  // Bộ lọc thời gian duy nhất của trang: Năm -> Quý hoặc Khoảng tháng.
  const [year, setYear] = useState(currentYear);
  const [quarter, setQuarter] = useState<QuarterNumber | null>(null);
  const [fromMonth, setFromMonth] = useState<MonthNumber | null>(null);
  const [toMonth, setToMonth] = useState<MonthNumber | null>(null);

  const [metric, setMetric] = useState<"quantity" | "revenue">("quantity");
  const [pinnedSku, setPinnedSku] = useState<string | null>(null);
  const [overviewRev, setOverviewRev] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const tableContainer = useRef<HTMLDivElement>(null);

  // Tính khoảng ngày gửi API và nhãn hiển thị từ bộ lọc hiện tại.
  const hasMonth = fromMonth !== null;
  const endMonth = fromMonth !== null ? (toMonth ?? fromMonth) : null;
  const yearScope = useMemo(() => yearRange(year), [year]);
  const fetchScope = useMemo(
    () => (fromMonth && endMonth ? monthSpanRange(year, fromMonth, endMonth) : null) ?? yearScope,
    [fromMonth, endMonth, year, yearScope],
  );
  const scope = useMemo(
    () => (fromMonth && endMonth ? monthSpanRange(year, fromMonth, endMonth) : quarter ? quarterRange(year, quarter) : null) ?? yearScope,
    [fromMonth, endMonth, quarter, year, yearScope],
  );
  const scopeLabel = fromMonth && endMonth
    ? formatMonthSpan(year, fromMonth, endMonth)
    : quarter
    ? `Quý ${quarter}/${year}`
    : `Cả năm ${year}`;

  // Gọi API lấy Top 10 sản phẩm và (khi không lọc tháng) chi tiết từng quý của Top 10.
  const insights = useProductInsights("quarter", fetchScope);
  const report = insights.report;
  const topProducts = useMemo(() => (report?.top_products ?? []).slice(0, 10), [report]);
  const quarterProducts = useMemo(() => (hasMonth ? [] : topProducts), [hasMonth, topProducts]);
  const productQuarters = useProductQuarterSales(quarterProducts, year);

  // Các hàm cập nhật bộ lọc (luôn xóa ghim cũ để tránh lệch dữ liệu).
  const selectYear = (nextYear: number) => {
    setYear(nextYear);
    setQuarter(null);
    setFromMonth(null);
    setToMonth(null);
    setPinnedSku(null);
  };
  const selectQuarter = (nextQuarter: QuarterNumber | null) => {
    if (nextQuarter !== null && !quarterStarted(year, nextQuarter)) return;
    setQuarter(nextQuarter);
    setFromMonth(null);
    setToMonth(null);
    setPinnedSku(null);
  };
  const toggleQuarter = (nextQuarter: QuarterNumber | null) => {
    if (nextQuarter === null) return setQuarter(null);
    if (!quarterStarted(year, nextQuarter)) return;
    setQuarter(prev => (prev === nextQuarter ? null : nextQuarter));
  };
  const selectYearQuarter = (nextYear: number, nextQuarter: QuarterNumber) => {
    setYear(nextYear);
    setQuarter(quarterStarted(nextYear, nextQuarter) ? nextQuarter : null);
    setFromMonth(null);
    setToMonth(null);
    setPinnedSku(null);
  };
  const selectFromMonth = (nextMonth: MonthNumber | null) => {
    if (nextMonth === null) {
      setFromMonth(null);
      setToMonth(null);
      setPinnedSku(null);
      return;
    }
    if (!monthStarted(year, nextMonth)) return;
    setQuarter(null);
    setFromMonth(nextMonth);
    setToMonth(prev => (prev !== null && prev >= nextMonth ? prev : nextMonth));
    setPinnedSku(null);
  };
  const selectToMonth = (nextMonth: MonthNumber | null) => {
    if (nextMonth === null) {
      setFromMonth(null);
      setToMonth(null);
      setPinnedSku(null);
      return;
    }
    if (!monthStarted(year, nextMonth)) return;
    setQuarter(null);
    setFromMonth(prev => (prev === null ? 1 : prev > nextMonth ? nextMonth : prev));
    setToMonth(nextMonth);
    setPinnedSku(null);
  };
  const togglePinSku = (sku: string) => setPinnedSku(prev => (prev === sku ? null : sku));

  const refresh = () => {
    insights.refresh();
    productQuarters.refresh();
    setOverviewRev(v => v + 1);
  };

  async function exportExcel() {
    if (!report || insights.loading || insights.error) return;
    setExporting(true);
    setExportError("");
    try {
      const [excelModule, exportReport, products] = await Promise.all([
        import("exceljs"),
        quarter ? fetchProductInsights("quarter", scope) : Promise.resolve(report),
        fetchAllProducts(scope),
      ]);
      const Excel = ((excelModule as unknown as { default?: typeof excelModule }).default ?? excelModule) as typeof import("exceljs");
      const book = buildProductInsightsWorkbook(Excel, exportReport, products, new Date(), exportReport);
      const blob = new Blob([await book.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = productInsightsFileName(exportReport, vietnamDay(new Date()) ?? "hom-nay");
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setExportError(cause instanceof Error ? `Không xuất được file Excel: ${cause.message}` : "Không xuất được file Excel.");
    } finally {
      setExporting(false);
    }
  }

  // Tổng cộng cho bảng Top 10 sản phẩm.
  const topTotals: QuarterCell[] = QUARTERS.map((_, i) => ({
    quantity: productQuarters.rows.reduce((sum, row) => sum + row.cells[i].quantity, 0),
    revenue: productQuarters.rows.reduce((sum, row) => sum + row.cells[i].revenue, 0),
  }));
  const storeTotals = storeQuarterTotals(report?.timeline ?? [], year);
  const storeMonthQuantity = report?.invoice_summary.items_sold ?? 0;
  const storeMonthRevenue = Number(report?.invoice_summary.pre_tax_amount ?? 0);

  const sectionTitle = hasMonth ? `Top 10 sản phẩm · ${scopeLabel}` : `Top 10 sản phẩm theo quý · năm ${year}`;
  const tableDisabled = insights.loading || Boolean(insights.error)
    || (!hasMonth && (productQuarters.loading || productQuarters.failed > 0))
    || topProducts.length === 0;

  return (
    <div className={base.page}>
      <div className={base.heading}>
        <div className={base.headingTitle}>
          <h1><BarChart3 size={26} color="#14a800" /> Thống kê sản phẩm & hóa đơn</h1>
        </div>
        <div className={base.headingActions}>
          <button type="button" className={base.btn} onClick={refresh} disabled={insights.loading || productQuarters.loading}>
            <RefreshCw size={16} /> Làm mới
          </button>
          <button
            type="button"
            className={`${base.btn} ${base.btnPrimary}`}
            onClick={() => void exportExcel()}
            disabled={!report || insights.loading || Boolean(insights.error) || exporting}
          >
            <Download size={16} /> {exporting ? "Đang xuất…" : "Xuất Excel"}
          </button>
        </div>
      </div>

      {exportError && <p className={`${base.stateBox} ${base.errorBox}`} role="alert" style={{ marginTop: 0 }}>{exportError}</p>}

      {/* 1. Bảng tổng hợp thu - chi nhiều năm, tiền bán SP theo quý, theo nhân viên & khách hàng */}
      <FinancialOverviewPanel
        selectedYear={year}
        selectedQuarter={!hasMonth ? quarter : null}
        scope={scope}
        scopeLabel={scopeLabel}
        revision={overviewRev}
        onYearsLoaded={handleYearsLoaded}
        onSelectYear={selectYear}
        onSelectYearQuarter={selectYearQuarter}
      />

      {/* 2. Bộ lọc thời gian */}
      <TimeFilterBar
        year={year}
        yearOptions={yearOptions}
        quarter={quarter}
        fromMonth={fromMonth}
        endMonth={endMonth}
        scope={scope}
        scopeLabel={scopeLabel}
        onSelectYear={selectYear}
        onSelectQuarter={selectQuarter}
        onSelectFromMonth={selectFromMonth}
        onSelectToMonth={selectToMonth}
      />

      {/* 3. Bảng + Biểu đồ Top 10 sản phẩm */}
      <section className={styles.pairSection} aria-label={sectionTitle}>
        <div className={styles.pairHeading}>
          <h2><Calendar size={18} color="#14a800" /> {sectionTitle}</h2>
          <ReportTableActions
            fileName={`top-10-san-pham-${fetchScope.start ?? "tat-ca"}-${fetchScope.end ?? ""}.xlsx`}
            sheetName="Top 10 sản phẩm"
            printTitle={sectionTitle}
            disabled={tableDisabled}
            excelData={hasMonth ? undefined : buildQuarterlyExcel(productQuarters.rows, topTotals, storeTotals)}
            tableContainer={tableContainer}
          />
        </div>

        <div className={styles.pairRow}>
          <div className={`${base.card} ${styles.pairCard}`}>
            <div ref={tableContainer} className={styles.tablePrintArea}>
              <span className={styles.pairTag}>Bảng số liệu</span>
              {insights.error ? (
                <p className={styles.dateFilterError} role="alert">{insights.error}</p>
              ) : insights.loading ? (
                <p className={styles.empty} role="status">Đang tải {scopeLabel}…</p>
              ) : topProducts.length === 0 ? (
                <p className={styles.empty}>Chưa có sản phẩm bán ra trong {scopeLabel}.</p>
              ) : hasMonth ? (
                <MonthlyTopProductsTable
                  products={topProducts}
                  storeQuantity={storeMonthQuantity}
                  storeRevenue={storeMonthRevenue}
                  pinnedSku={pinnedSku}
                  onTogglePin={togglePinSku}
                />
              ) : (
                <QuarterlyTopProductsTable
                  year={year}
                  rows={productQuarters.rows}
                  topTotals={topTotals}
                  storeTotals={storeTotals}
                  loading={productQuarters.loading}
                  failed={productQuarters.failed}
                  selectedQuarter={quarter}
                  pinnedSku={pinnedSku}
                  onToggleQuarter={toggleQuarter}
                  onTogglePin={togglePinSku}
                />
              )}
            </div>
          </div>

          <div className={`${base.card} ${styles.pairCard}`}>
            <div className={styles.pairCardHead}>
              <span className={styles.pairTag}>Biểu đồ</span>
              <div className={base.periodTabs} aria-label="Chỉ số biểu đồ Top 10 sản phẩm">
                {([["quantity", "Số lượng"], ["revenue", "Doanh thu"]] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={metric === key}
                    className={`${base.periodTab} ${metric === key ? base.periodTabActive : ""}`}
                    onClick={() => setMetric(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {insights.error || insights.loading ? null : hasMonth ? (
              topProducts.length === 0 ? (
                <p className={styles.empty}>Chưa có sản phẩm bán ra trong {scopeLabel}.</p>
              ) : (
                <BarChart
                  unit={metric === "quantity" ? "count" : "money"}
                  ariaLabel={`Biểu đồ cột dọc top ${topProducts.length} sản phẩm ${scopeLabel}`}
                  pinnedPeriod={pinnedSku}
                  onPinChange={setPinnedSku}
                  points={topProducts.map((product, index) => ({
                    period: product.sku,
                    axisLabel: `#${index + 1}`,
                    label: `#${index + 1} · ${product.name}`,
                    value: metric === "quantity" ? product.quantity_sold : Number(product.revenue),
                    details: [
                      ["SKU", product.sku],
                      ["Loại", product.category_name],
                      ["Đã bán", `${formatNumber(product.quantity_sold)} SP`],
                      ["Doanh thu", formatVND(product.revenue)],
                      ["Tỷ trọng", `${share(Number(product.revenue), storeMonthRevenue)}%`],
                    ],
                  }))}
                />
              )
            ) : (
              <ProductQuarterChart
                rows={productQuarters.rows}
                metric={metric}
                selected={quarter}
                year={year}
                loading={productQuarters.loading}
                pinnedSku={pinnedSku}
                onPinSku={setPinnedSku}
                onSelect={toggleQuarter}
              />
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
