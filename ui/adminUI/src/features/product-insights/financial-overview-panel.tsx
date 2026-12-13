"use client";

import { useEffect, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, Calendar, Scale, TrendingUp, UserCheck, Users, Wallet } from "lucide-react";
import base from "../customer-insights/customer-insights.module.css";
import { BarChart } from "./bar-chart";
import { rankBadgeClass } from "./chart-utils";
import { MultiYearGroupedChart } from "./multi-year-chart";
import { InvoiceAmountPanel } from "./invoice-amount-panel";
import {
  compactVND,
  fetchFinancialOverview,
  formatNumber,
  formatVND,
  type FinancialOverviewReport,
  type InsightsRange,
  type YearlyCashflowItem,
} from "./product-insights-data";
import styles from "./product-insights.module.css";
import { QUARTERS, quarterStarted, type QuarterNumber } from "./quarterly-product-comparison";
import { ReportTableActions } from "./report-table-actions";

type OverviewTab = "range" | "cashflow" | "quarters" | "employees" | "customers";

const OVERVIEW_TABLE_NAMES: Record<OverviewTab, string> = {
  range: "Hóa đơn theo khoảng ngày",
  cashflow: "Thu chi theo năm",
  quarters: "Doanh thu theo quý",
  employees: "Doanh thu theo nhân viên",
  customers: "Doanh thu theo khách hàng",
};

type PeopleRow = {
  key: string;
  name: string;
  subtitle: string;
  invoiceCount: number;
  itemsSold: number;
  preTaxAmount: string;
  totalAmount: string;
  collectedAmount: string;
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

const netPillClass = (val: string) => {
  const num = Number(val);
  return num > 0 ? styles.netPillPos : num < 0 ? styles.netPillNeg : styles.netPillZero;
};
const formatNet = (val: string) => `${Number(val) > 0 ? "+" : ""}${formatVND(val)}`;
const formatNetCompact = (val: string) => `${Number(val) > 0 ? "+" : ""}${compactVND(Number(val))}`;

/** 4 thẻ chỉ số tổng quan tài chính ở đầu bảng tổng hợp. */
function FinancialKpiCards({ data }: { data: FinancialOverviewReport }) {
  const net = Number(data.totals.net_amount);
  const currentYearRow = data.yearly.find(row => row.year === data.current_year) ?? data.yearly[0] ?? null;
  const bestQuarter = currentYearRow
    ? QUARTERS.reduce(
        (best, q, i) => {
          const amount = Number(currentYearRow.quarters[i] ?? 0);
          return amount > best.amount ? { quarter: q, amount } : best;
        },
        { quarter: 1 as QuarterNumber, amount: -1 },
      )
    : null;

  return (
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

      <div className={`${styles.kpiBox} ${net >= 0 ? styles.kpiBlue : styles.kpiRed}`}>
        <div className={styles.kpiLabel}>
          <span>Chênh lệch (Thu − Chi)</span>
          <Scale size={16} color={net >= 0 ? "#2563eb" : "#b42318"} />
        </div>
        <strong className={`${styles.kpiValue} ${net > 0 ? styles.netPositive : net < 0 ? styles.netNegative : ""}`}>
          {formatNet(data.totals.net_amount)}
        </strong>
        <small className={styles.kpiMeta}>
          {net >= 0 ? "Thu thực tế vượt chi nhập hàng" : "Chi nhập hàng cao hơn thực thu"}
        </small>
      </div>

      <div className={`${styles.kpiBox} ${styles.kpiPurple}`}>
        <div className={styles.kpiLabel}>
          <span>Tiền bán SP năm {data.current_year}</span>
          <TrendingUp size={16} color="#7c3aed" />
        </div>
        <strong className={styles.kpiValue}>{formatVND(currentYearRow?.product_sales ?? "0")}</strong>
        <small className={styles.kpiMeta}>
          {bestQuarter && bestQuarter.amount > 0
            ? `Cao nhất: Quý ${bestQuarter.quarter} (${formatVND(bestQuarter.amount)})`
            : "Chưa phát sinh doanh số trong năm hiện hành"}
        </small>
      </div>
    </div>
  );
}

/** Bảng Thu − Chi theo năm. */
function CashflowTable({
  data,
  selectedYear,
  pinnedYear,
  onToggleYear,
}: {
  data: FinancialOverviewReport;
  selectedYear: number;
  pinnedYear: number | null;
  onToggleYear: (year: number) => void;
}) {
  return (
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
              onClick={() => onToggleYear(row.year)}
            >
              <td className={styles.truncate} data-excel-value={row.year}>
                <strong>{row.year}</strong>
                {row.year === data.current_year && <span className={styles.currentYearBadge}>Hiện hành</span>}
              </td>
              <td className={styles.num} title={formatVND(row.total_income)} data-excel-value={row.total_income}>
                <strong>{compactVND(Number(row.total_income))}</strong>
              </td>
              <td className={styles.num} title={formatVND(row.total_expense)} data-excel-value={row.total_expense}>
                {compactVND(Number(row.total_expense))}
              </td>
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
          <td className={styles.num} title={formatVND(data.totals.total_income)} data-excel-value={data.totals.total_income}>
            {compactVND(Number(data.totals.total_income))}
          </td>
          <td className={styles.num} title={formatVND(data.totals.total_expense)} data-excel-value={data.totals.total_expense}>
            {compactVND(Number(data.totals.total_expense))}
          </td>
          <td className={styles.num} title={formatNet(data.totals.net_amount)} data-excel-value={data.totals.net_amount}>
            <span className={netPillClass(data.totals.net_amount)}>{formatNetCompact(data.totals.net_amount)}</span>
          </td>
          <td className={styles.num}>{formatNumber(data.totals.invoice_count)}/{formatNumber(data.totals.receipt_count)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Bảng tiền bán sản phẩm theo 4 quý của từng năm. */
function YearlyQuartersTable({
  rows,
  currentYear,
  totalProductSales,
  selectedYear,
  selectedQuarter,
  pinnedYear,
  onToggleYear,
  onPickQuarter,
}: {
  rows: YearlyCashflowItem[];
  currentYear: number;
  totalProductSales: string;
  selectedYear: number;
  selectedQuarter: QuarterNumber | null;
  pinnedYear: number | null;
  onToggleYear: (year: number) => void;
  onPickQuarter: (year: number, quarter: QuarterNumber) => void;
}) {
  const quarterTotals = QUARTERS.map((_, i) => rows.reduce((sum, row) => sum + Number(row.quarters[i] ?? 0), 0));

  return (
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
        {rows.map(row => {
          const isHighlighted = pinnedYear === row.year || (pinnedYear === null && row.year === selectedYear);
          return (
            <tr
              key={row.year}
              className={`${styles.clickableRow} ${isHighlighted ? styles.pinnedTableRow : ""}`}
              onClick={() => onToggleYear(row.year)}
            >
              <td className={styles.truncate}>
                <strong>{row.year}</strong>
                {row.year === currentYear && <span className={styles.currentYearBadge}>Hiện hành</span>}
              </td>
              {QUARTERS.map((q, i) => {
                const amount = Number(row.quarters[i] ?? 0);
                const started = quarterStarted(row.year, q);
                const isActiveCell = row.year === selectedYear && selectedQuarter === q;
                return (
                  <td
                    key={q}
                    className={`${styles.num} ${isActiveCell ? styles.quarterBestCell : ""}`}
                    data-excel-value={started ? row.quarters[i] : ""}
                  >
                    {!started ? (
                      <span className={styles.muted}>—</span>
                    ) : (
                      <button
                        type="button"
                        className={`${styles.quarterCellLink} ${amount === 0 ? styles.quarterCellZero : ""}`}
                        title={`Quý ${q}/${row.year}: ${formatVND(amount)} (nhấn để xem chi tiết)`}
                        onClick={event => {
                          event.stopPropagation();
                          onPickQuarter(row.year, q);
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
          {quarterTotals.map((val, i) => (
            <td key={i} className={styles.num} title={formatVND(val)} data-excel-value={val}>
              {val > 0 ? compactVND(val) : "0"}
            </td>
          ))}
          <td className={styles.num} title={formatVND(totalProductSales)} data-excel-value={totalProductSales}>
            {compactVND(Number(totalProductSales))}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Bảng xếp hạng dùng chung cho tab "Theo nhân viên" và tab "Theo khách hàng". */
function PeopleSalesTable({
  columnLabel,
  rows,
  pinnedKey,
  onTogglePin,
}: {
  columnLabel: string;
  rows: PeopleRow[];
  pinnedKey: string | null;
  onTogglePin: (key: string) => void;
}) {
  if (rows.length === 0) {
    return <p className={styles.empty} style={{ padding: "0 12px" }}>Chưa có hóa đơn bán hàng trong phạm vi đã chọn.</p>;
  }

  const totals = {
    invoices: rows.reduce((sum, r) => sum + r.invoiceCount, 0),
    items: rows.reduce((sum, r) => sum + r.itemsSold, 0),
    total: rows.reduce((sum, r) => sum + Number(r.totalAmount), 0),
    collected: rows.reduce((sum, r) => sum + Number(r.collectedAmount), 0),
  };

  return (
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
            <th>{columnLabel}</th>
            <th className={styles.num}>HĐ</th>
            <th className={styles.num}>SL</th>
            <th className={styles.num}>Tổng bán</th>
            <th className={styles.num}>Đã thu</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={row.key}
              className={`${styles.clickableRow} ${pinnedKey === row.key ? styles.pinnedTableRow : ""}`}
              onClick={() => onTogglePin(row.key)}
            >
              <td>
                <div className={styles.rankProductCell}>
                  <span className={`${styles.rankBadge} ${rankBadgeClass(index, styles)}`}>{index + 1}</span>
                  <div className={styles.rankProductInfo}>
                    <strong className={styles.truncate} title={row.name}>{row.name}</strong>
                    <small className={`${styles.muted} ${styles.truncate}`}>{row.subtitle}</small>
                  </div>
                </div>
              </td>
              <td className={styles.num}>{formatNumber(row.invoiceCount)}</td>
              <td className={styles.num}>{formatNumber(row.itemsSold)}</td>
              <td className={styles.num} title={formatVND(row.totalAmount)} data-excel-value={row.totalAmount}>
                <strong>{compactVND(Number(row.totalAmount))}</strong>
              </td>
              <td className={styles.num} title={formatVND(row.collectedAmount)} data-excel-value={row.collectedAmount}>
                {compactVND(Number(row.collectedAmount))}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className={styles.totalRow}>
            <td>Tổng ({rows.length})</td>
            <td className={styles.num}>{formatNumber(totals.invoices)}</td>
            <td className={styles.num}>{formatNumber(totals.items)}</td>
            <td className={styles.num} title={formatVND(totals.total)} data-excel-value={totals.total}>{compactVND(totals.total)}</td>
            <td className={styles.num} title={formatVND(totals.collected)} data-excel-value={totals.collected}>{compactVND(totals.collected)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Biểu đồ cột Top 10 dùng chung cho tab "Theo nhân viên" và tab "Theo khách hàng". */
function PeopleSalesChart({
  entityLabel,
  rows,
  metric,
  pinnedKey,
  onPinChange,
}: {
  entityLabel: string;
  rows: PeopleRow[];
  metric: "total" | "collected";
  pinnedKey: string | null;
  onPinChange: (key: string | null) => void;
}) {
  const top10 = rows.slice(0, 10);
  if (top10.length === 0) {
    return <p className={styles.empty}>Chưa có dữ liệu {entityLabel} trong phạm vi đã chọn.</p>;
  }

  return (
    <div className={styles.overviewChartBox}>
      <BarChart
        unit="money"
        ariaLabel={`Biểu đồ cột dọc doanh số theo ${entityLabel}`}
        pinnedPeriod={pinnedKey}
        onPinChange={onPinChange}
        points={top10.map((row, index) => ({
          period: row.key,
          axisLabel: `#${index + 1}`,
          label: `#${index + 1} · ${row.name}`,
          value: metric === "total" ? Number(row.totalAmount) : Number(row.collectedAmount),
          details: [
            ["Hóa đơn", formatNumber(row.invoiceCount)],
            ["SL bán", `${formatNumber(row.itemsSold)} SP`],
            ["Tiền hàng", formatVND(row.preTaxAmount)],
            ["Tổng bán (sau thuế)", formatVND(row.totalAmount)],
            ["Đã thu", formatVND(row.collectedAmount)],
          ],
        }))}
      />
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
    // onYearsLoaded ổn định nhờ useCallback ở component cha.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, effectiveRange.start, effectiveRange.end]);

  const current = state.key === key ? state : { loading: true, error: null, data: state.data };
  const data = current.data;

  const handlePinYear = (nextYear: number | null) => {
    setPinnedYear(nextYear);
    if (nextYear !== null) onSelectYear(nextYear);
  };
  const toggleYear = (targetYear: number) => handlePinYear(pinnedYear === targetYear ? null : targetYear);
  const pickQuarter = (targetYear: number, q: QuarterNumber) => {
    setPinnedYear(targetYear);
    onSelectYearQuarter(targetYear, q);
  };

  // Chuẩn hóa danh sách nhân viên và khách hàng về cùng kiểu PeopleRow để dùng chung bảng & biểu đồ.
  const employeeRows: PeopleRow[] = (data?.by_employee ?? []).map(emp => ({
    key: emp.employee_id ?? "SYSTEM",
    name: emp.name,
    subtitle: emp.employee_id ?? "Tự động / chưa phân công",
    invoiceCount: emp.invoice_count,
    itemsSold: emp.items_sold,
    preTaxAmount: emp.pre_tax_amount,
    totalAmount: emp.total_amount,
    collectedAmount: emp.collected_amount,
  }));
  const customerRows: PeopleRow[] = (data?.by_customer ?? []).map(cust => ({
    key: cust.customer_id ?? "WALK_IN",
    name: cust.name,
    subtitle: cust.customer_id ? [cust.customer_id, cust.phone].filter(Boolean).join(" · ") : "Chưa gắn mã KH",
    invoiceCount: cust.invoice_count,
    itemsSold: cust.items_sold,
    preTaxAmount: cust.pre_tax_amount,
    totalAmount: cust.total_amount,
    collectedAmount: cust.collected_amount,
  }));

  const isPeopleTab = tab === "employees" || tab === "customers";
  const tableEmpty = !data
    || (tab === "employees" && employeeRows.length === 0)
    || (tab === "customers" && customerRows.length === 0)
    || (!isPeopleTab && data.yearly.length === 0);

  return (
    <section className={`${base.card} ${styles.overviewCard}`} aria-label="Bảng tổng hợp thu chi và bán hàng nhiều năm">
      <div className={styles.overviewTop}>
        <h2 className={styles.overviewTitle}>
          <Wallet size={19} color="#14a800" /> Tổng hợp hóa đơn, thu – chi & doanh số bán hàng
        </h2>
      </div>

      {/* Thanh chuyển tab + chọn phạm vi cho Nhân viên / Khách hàng */}
      <div className={styles.overviewToolbar}>
        <div className={base.periodTabs} role="tablist" aria-label="Chế độ xem bảng tổng hợp">
          {([
            ["cashflow", "Thu − Chi nhiều năm", data ? data.yearly.length : null, <Scale key="i" size={14} />],
            ["quarters", "Tiền bán SP theo quý", null, <Calendar key="i" size={14} />],
            ["employees", "Theo nhân viên", data ? employeeRows.length : null, <UserCheck key="i" size={14} />],
            ["customers", "Theo khách hàng", data ? customerRows.length : null, <Users key="i" size={14} />],
            ["range", "Theo khoảng ngày", null, <Calendar key="i" size={14} />],
          ] as const).map(([keyId, label, countBadge, icon]) => (
            <button
              key={keyId}
              id={`overview-tab-${keyId}`}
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

        {isPeopleTab && (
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

      {tab !== "range" && data && <FinancialKpiCards data={data} />}

      <div hidden={tab !== "range"}>
        <InvoiceAmountPanel revision={revision} active={tab === "range"} />
      </div>

      {tab !== "range" && (current.error ? (
        <p className={styles.dateFilterError} role="alert">{current.error}</p>
      ) : current.loading && !data ? (
        <p className={styles.empty} role="status">Đang tải bảng tổng hợp thu – chi nhiều năm…</p>
      ) : data ? (
        <div className={styles.overviewSplit}>
          {/* BÊN TRÁI: Bảng số liệu */}
          <div className={styles.overviewPane}>
            <ReportTableActions
              fileName={`tong-hop-${tab}-${allYearsScope ? "tat-ca-nam" : `${effectiveRange.start ?? "bat-dau"}-${effectiveRange.end ?? "hien-tai"}`}.xlsx`}
              sheetName={OVERVIEW_TABLE_NAMES[tab]}
              printTitle={`${OVERVIEW_TABLE_NAMES[tab]} · ${allYearsScope ? "Tất cả các năm" : scopeLabel}`}
              disabled={current.loading || tableEmpty}
            >
              <span className={styles.pairTag}>Bảng số liệu</span>
              <div className={styles.overviewTableFrame}>
                {tab === "cashflow" && (
                  <CashflowTable data={data} selectedYear={selectedYear} pinnedYear={pinnedYear} onToggleYear={toggleYear} />
                )}
                {tab === "quarters" && (
                  <YearlyQuartersTable
                    rows={data.yearly}
                    currentYear={data.current_year}
                    totalProductSales={data.totals.product_sales}
                    selectedYear={selectedYear}
                    selectedQuarter={selectedQuarter}
                    pinnedYear={pinnedYear}
                    onToggleYear={toggleYear}
                    onPickQuarter={pickQuarter}
                  />
                )}
                {tab === "employees" && (
                  <PeopleSalesTable
                    columnLabel="Nhân viên"
                    rows={employeeRows}
                    pinnedKey={pinnedEmpKey}
                    onTogglePin={k => setPinnedEmpKey(prev => (prev === k ? null : k))}
                  />
                )}
                {tab === "customers" && (
                  <PeopleSalesTable
                    columnLabel="Khách hàng"
                    rows={customerRows}
                    pinnedKey={pinnedCustKey}
                    onTogglePin={k => setPinnedCustKey(prev => (prev === k ? null : k))}
                  />
                )}
              </div>
            </ReportTableActions>
          </div>

          {/* BÊN PHẢI: Biểu đồ tương ứng */}
          <div className={styles.overviewPane}>
            <div className={styles.pairCardHead}>
              <span className={styles.pairTag}>Biểu đồ</span>
              {isPeopleTab && (
                <div className={base.periodTabs} aria-label="Chỉ số biểu đồ">
                  {([["total", "Tổng bán"], ["collected", "Đã thu"]] as const).map(([metricKey, label]) => (
                    <button
                      key={metricKey}
                      type="button"
                      aria-pressed={peopleMetric === metricKey}
                      className={`${base.periodTab} ${peopleMetric === metricKey ? base.periodTabActive : ""}`}
                      onClick={() => setPeopleMetric(metricKey)}
                    >
                      {label}
                    </button>
                  ))}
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
              <PeopleSalesChart
                entityLabel="nhân viên"
                rows={employeeRows}
                metric={peopleMetric}
                pinnedKey={pinnedEmpKey}
                onPinChange={setPinnedEmpKey}
              />
            )}
            {tab === "customers" && (
              <PeopleSalesChart
                entityLabel="khách hàng"
                rows={customerRows}
                metric={peopleMetric}
                pinnedKey={pinnedCustKey}
                onPinChange={setPinnedCustKey}
              />
            )}
          </div>
        </div>
      ) : null)}
    </section>
  );
}
