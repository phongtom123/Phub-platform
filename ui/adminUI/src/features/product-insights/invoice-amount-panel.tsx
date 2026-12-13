"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, Clock, FileText, Wallet, X } from "lucide-react";
import base from "../customer-insights/customer-insights.module.css";
import { vietnamDay } from "../dashboard/dashboard-data";
import { compactVND, formatNumber, formatVND, selectedDateRange, type InsightsRange } from "./product-insights-data";
import styles from "./product-insights.module.css";
import { useProductInsights } from "./use-product-insights";
import { BarChart } from "./bar-chart";
import { ReportTableActions } from "./report-table-actions";

const displayDate = (value: string | null) => value?.split("-").reverse().join("/") ?? "";

export function InvoiceAmountPanel({ revision, active }: { revision: number; active: boolean }) {
  const today = vietnamDay(new Date())!;
  const [range, setRange] = useState<InsightsRange>(() => ({ start: `${today.slice(0, 4)}-01-01`, end: today }));
  const [start, setStart] = useState(range.start ?? "");
  const [end, setEnd] = useState(range.end ?? "");
  const endInput = useRef<HTMLInputElement>(null);
  let validationError: string | null = null;
  try {
    selectedDateRange("custom", start, end);
  } catch (cause) {
    validationError = cause instanceof Error ? cause.message : "Khoảng ngày không hợp lệ.";
  }
  const dirty = start !== range.start || end !== range.end;
  const insights = useProductInsights("month", range, active && !validationError && !dirty, revision);
  const error = validationError ?? insights.error;
  const summary = !dirty && !error && !insights.loading ? insights.report?.invoice_summary : null;

  useEffect(() => {
    if (!dirty || validationError) return;
    // Đợi người dùng hoàn tất thay đổi hai ô, tránh gửi truy vấn cho từng phím gõ.
    const timer = setTimeout(() => setRange({ start, end }), 400);
    return () => clearTimeout(timer);
  }, [start, end, dirty, validationError]);

  function changeStart(value: string) {
    setStart(value);
    if (!value || Number(value.slice(0, 4)) < 1000) return;
    try {
      selectedDateRange("day", value, value);
    } catch {
      return;
    }
    if (end && value > end) setEnd(value);
    endInput.current?.focus();
    try {
      endInput.current?.showPicker();
    } catch {
      // Trình duyệt có thể không cho mở lịch bằng mã; vẫn chuyển focus.
    }
  }

  return (
    <div className={styles.invoiceRangePanel} role="tabpanel" aria-labelledby="overview-tab-range">
      <div className={styles.overviewKpiGrid} aria-label="Chỉ số hóa đơn theo khoảng ngày">
        <div className={`${styles.kpiBox} ${styles.kpiGreen}`} role="group" aria-label="Tổng tiền hóa đơn (sau thuế)">
          <div className={styles.kpiLabel}><span>Tổng tiền hóa đơn</span><Wallet size={16} color="#14a800" /></div>
          <strong className={styles.kpiValue} title={summary ? formatVND(summary.total_amount) : undefined}>{summary ? formatVND(summary.total_amount) : "—"}</strong>
          <small className={styles.kpiMeta}>Sau thuế · Bao gồm phần chưa thanh toán</small>
        </div>
        <div className={`${styles.kpiBox} ${styles.kpiBlue}`} role="group" aria-label="Hóa đơn hợp lệ">
          <div className={styles.kpiLabel}><span>Hóa đơn hợp lệ</span><FileText size={16} color="#2563eb" /></div>
          <strong className={styles.kpiValue}>{summary ? formatNumber(summary.valid_invoices) : "—"}</strong>
          <small className={styles.kpiMeta}>Không tính hóa đơn thuộc đơn đã hủy</small>
        </div>
        <div className={`${styles.kpiBox} ${styles.kpiPurple}`} role="group" aria-label="Tiền đã thu">
          <div className={styles.kpiLabel}><span>Đã thu</span><ArrowUpCircle size={16} color="#7c3aed" /></div>
          <strong className={styles.kpiValue} title={summary ? formatVND(summary.collected_amount) : undefined}>{summary ? formatVND(summary.collected_amount) : "—"}</strong>
          <small className={styles.kpiMeta}>Tiền thực thu trên các hóa đơn trong kỳ</small>
        </div>
        <div className={`${styles.kpiBox} ${styles.kpiAmber}`} role="group" aria-label="Tiền còn phải thu">
          <div className={styles.kpiLabel}><span>Còn phải thu</span><Clock size={16} color="#d97706" /></div>
          <strong className={styles.kpiValue} title={summary ? formatVND(summary.outstanding_amount) : undefined}>{summary ? formatVND(summary.outstanding_amount) : "—"}</strong>
          <small className={styles.kpiMeta}>Phần hóa đơn chưa được thanh toán đủ</small>
        </div>
      </div>

      <div className={styles.scopeBar} role="group" aria-label="Khoảng ngày thống kê hóa đơn">
        <span className={styles.pairTag}>Khoảng ngày</span>
        <div className={`${styles.yearSelect} ${styles.invoiceDateField}`}>
          <label htmlFor="invoice-start-date">Từ ngày</label>
          <div className={styles.invoiceDateControl}>
            <input id="invoice-start-date" type="date" value={start} max={today} onChange={event => changeStart(event.target.value)} />
            {start && <button type="button" aria-label="Xóa ngày bắt đầu" onClick={() => setStart("")}><X size={14} /></button>}
          </div>
        </div>
        <div className={`${styles.yearSelect} ${styles.invoiceDateField}`}>
          <label htmlFor="invoice-end-date">Đến ngày</label>
          <div className={styles.invoiceDateControl}>
            <input ref={endInput} id="invoice-end-date" type="date" value={end} min={start || undefined} max={today}
              onChange={event => setEnd(event.target.value)} />
            {end && <button type="button" aria-label="Xóa ngày kết thúc" onClick={() => setEnd("")}><X size={14} /></button>}
          </div>
        </div>
        {summary && <span className={styles.scopeChip}>Từ {displayDate(range.start)} đến {displayDate(range.end)}</span>}
      </div>

      <div aria-live="polite" aria-busy={!error && (insights.loading || dirty)}>
        {error ? <>
          <p className={styles.dateFilterError} role="alert">{error}</p>
          {!validationError && <button type="button" className={base.btn} onClick={insights.refresh}>Thử lại</button>}
        </>
          : dirty ? <p className={styles.invoiceAmountNote} role="status">Đang cập nhật theo khoảng ngày đã chọn…</p>
          : insights.loading ? <p className={styles.invoiceAmountNote} role="status">Đang tính tổng tiền hóa đơn…</p>
          : summary && <>
            <div className={styles.overviewSplit}>
              <div className={styles.overviewPane}>
                <ReportTableActions
                  fileName={`hoa-don-${range.start}-${range.end}.xlsx`}
                  sheetName="Hóa đơn theo khoảng ngày"
                  printTitle={`Hóa đơn từ ${displayDate(range.start)} đến ${displayDate(range.end)}`}
                >
                  <span className={styles.pairTag}>Bảng số liệu</span>
                  <div className={styles.overviewTableFrame}>
                    <table className={`${base.timelineTable} ${styles.overviewTable} ${styles.invoiceAmountTable}`} aria-label="Tổng tiền hóa đơn theo khoảng ngày">
                      <colgroup><col style={{ width: "25%" }} /><col style={{ width: "12%" }} /><col style={{ width: "21%" }} /><col style={{ width: "18%" }} /><col style={{ width: "24%" }} /></colgroup>
                      <thead><tr><th>Thời gian</th><th className={styles.num}>Hóa đơn</th><th className={styles.num}>Trước thuế</th><th className={styles.num}>Thuế</th><th className={styles.num}>Tổng sau thuế</th></tr></thead>
                      <tbody>
                        {(insights.report?.timeline ?? []).map(point => (
                          <tr key={point.period}>
                            <td><strong>{point.label}</strong></td>
                            <td className={styles.num} data-excel-value={point.invoice_count}>{formatNumber(point.invoice_count)}</td>
                            <td className={styles.num} title={formatVND(point.pre_tax)} data-excel-value={point.pre_tax}>{compactVND(Number(point.pre_tax))}</td>
                            <td className={styles.num} title={formatVND(point.tax)} data-excel-value={point.tax}>{compactVND(Number(point.tax))}</td>
                            <td className={styles.num} title={formatVND(point.total)} data-excel-value={point.total}><strong>{compactVND(Number(point.total))}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot><tr className={styles.totalRow}>
                        <td>Tổng</td>
                        <td className={styles.num} data-excel-value={summary.valid_invoices}>{formatNumber(summary.valid_invoices)}</td>
                        <td className={styles.num} title={formatVND(summary.pre_tax_amount)} data-excel-value={summary.pre_tax_amount}>{compactVND(Number(summary.pre_tax_amount))}</td>
                        <td className={styles.num} title={formatVND(summary.tax_amount)} data-excel-value={summary.tax_amount}>{compactVND(Number(summary.tax_amount))}</td>
                        <td className={styles.num} title={formatVND(summary.total_amount)} data-excel-value={summary.total_amount}>{compactVND(Number(summary.total_amount))}</td>
                      </tr></tfoot>
                    </table>
                  </div>
                </ReportTableActions>
                <p className={styles.invoiceAmountNote}>Theo ngày lập hóa đơn · Không tính đơn đã hủy</p>
              </div>
              <div className={styles.overviewPane}>
                <div className={styles.pairCardHead}>
                  <span className={styles.pairTag}>Biểu đồ</span>
                  <span className={styles.muted}>Tổng tiền hóa đơn theo tháng</span>
                </div>
                <BarChart
                  key={`${range.start}:${range.end}`}
                  unit="money"
                  ariaLabel="Tổng tiền hóa đơn theo tháng trong khoảng ngày đã chọn"
                  points={(insights.report?.timeline ?? []).map(point => ({
                    period: point.period,
                    label: point.label,
                    value: Number(point.total),
                    details: [
                      ["Tổng tiền sau thuế", formatVND(point.total)],
                      ["Hóa đơn hợp lệ", formatNumber(point.invoice_count)],
                      ["Trước thuế", formatVND(point.pre_tax)],
                      ["Thuế", formatVND(point.tax)],
                    ],
                  }))}
                />
              </div>
            </div>
          </>}
      </div>
    </div>
  );
}
