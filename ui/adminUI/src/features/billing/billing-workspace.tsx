"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CalendarDays, CreditCard, ReceiptText } from "lucide-react";
import { adminFetch, sameAdminData } from "@internal/lib/admin-fetch";
import { dataHref } from "@internal/lib/data-navigation";
import type { DataColumn, DataRow } from "@internal/lib/inline-table-data";
import { useAdminPolling } from "@internal/lib/use-admin-polling";
import { OrderSplitPane } from "../orders/order-split-pane";
import { OrderFinancialSummary } from "../orders/order-financial-summary";
import type { AdminOrderDetailData } from "../orders/order-detail-data";
import { formatMoney } from "../operations/financial-summary";
import { moneyCents, paymentMethods } from "../operations/order-payment-data";
import { ScrollableTable } from "../tables/scrollable-table";
import { InvoiceDetail } from "./invoice-detail";
import styles from "./billing-workspace.module.css";

type Resource = "invoices" | "payments";
type Snapshot = { resource: Resource; id: string; record: DataRow; detail: AdminOrderDetailData };
type Props = {
  resource: Resource; rows: DataRow[]; invoiceColumns: DataColumn[]; version: number; initialId: string | null;
  label: (name: string) => string; onRowChanged: (row: DataRow) => void; onDismissInitial: () => void;
};
const keyField = (resource: Resource) => resource === "invoices" ? "ma_hoadon" : "ma_thanh_toan";
const text = (value: unknown) => value == null || value === "" ? "—" : String(value);
const statuses: Record<string, string> = { CHO_XU_LY: "Chờ xử lý", THANH_CONG: "Thành công", THAT_BAI: "Thất bại" };
const badge = (status: unknown) => `${styles.badge} ${status === "THANH_CONG" ? styles.success : status === "THAT_BAI" ? styles.failed : styles.pending}`;
function date(value: unknown) {
  if (typeof value !== "string" || !value) return "—";
  const parsed = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}+07:00`);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh",
  }).format(parsed) : "—";
}
async function request(path: string, signal: AbortSignal, cache: RequestCache) {
  const response = await adminFetch(`/api/backend/${path}`, { signal, cache });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Không tải được hóa đơn và thanh toán.");
  return body;
}
async function read(resource: Resource, id: string, row: DataRow | undefined, signal: AbortSignal, cache: RequestCache): Promise<Snapshot> {
  const field = keyField(resource);
  if (!row) {
    const key = JSON.stringify([resource === "payments" ? Number(id) : id]);
    const result = await request(`data/${resource}?key=${encodeURIComponent(key)}`, signal, cache);
    if (!Array.isArray(result.data) || result.data.length !== 1 || String(result.data[0][field]) !== id) {
      throw new Error("Không tìm thấy bản ghi đã chọn.");
    }
    row = result.data[0] as DataRow;
  }
  const orderId = row.ma_donhang;
  if (typeof orderId !== "string" || !orderId) throw new Error("Bản ghi chưa có đơn hàng liên kết để đối chiếu hóa đơn và thanh toán.");
  const detail = await request(`admin/orders/${encodeURIComponent(orderId)}/detail`, signal, cache) as AdminOrderDetailData;
  if (detail.order_id !== orderId || detail.order?.ma_donhang !== orderId || !detail.financial ||
      !Array.isArray(detail.lines) || !Array.isArray(detail.payments) || detail.lines.some(line => line.ma_donhang !== orderId)) {
    throw new Error("API chưa trả đầy đủ thông tin của đúng đơn hàng.");
  }
  const record = resource === "invoices" ? detail.invoice : detail.payments.find(payment => String(payment.ma_thanh_toan) === id);
  if (!record || String(record[field]) !== id || record.ma_donhang !== orderId || detail.payments.some(payment => payment.ma_donhang !== orderId)) {
    throw new Error("API chưa xác nhận đúng hóa đơn hoặc giao dịch đã chọn.");
  }
  for (const amount of [detail.financial.collected, detail.financial.refunded, detail.financial.paid]) moneyCents(amount);
  if (detail.financial.total !== null) moneyCents(detail.financial.total);
  if (detail.financial.remaining !== null) moneyCents(detail.financial.remaining);
  return { resource, id, record, detail };
}

export function BillingWorkspace({ resource, rows, invoiceColumns, version, initialId, label, onRowChanged, onDismissInitial }: Props) {
  const [selected, setSelected] = useState<string | null>(initialId);
  const field = keyField(resource);
  const selectedId = selected !== null && (selected === initialId || rows.some(row => String(row[field]) === selected))
    ? selected : rows.length ? String(rows[0][field]) : null;
  const selectedRow = rows.find(row => String(row[field]) === selectedId);
  const orderId = selectedRow?.ma_donhang;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const identity = JSON.stringify([resource, selectedId, version, retry]);
  const current = snapshot?.id === selectedId && snapshot.resource === resource ? snapshot : null;

  useEffect(() => { if (initialId !== null) setSelected(initialId); }, [initialId]);
  useEffect(() => { setSelected(selectedId); }, [selectedId]);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    if (selectedId === null) { setSnapshot(null); setLoading(false); return () => controller.abort(); }
    setLoading(true);
    read(resource, selectedId, selectedRow, controller.signal, retry ? "reload" : "no-cache")
      .then(value => { if (!controller.signal.aborted) { setSnapshot(value); onRowChanged(value.record); } })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không tải được chi tiết."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
    // Rows are revalidated by polling; a same-order row refresh must not remount the invoice.
  }, [resource, selectedId, orderId, version, retry, onRowChanged]);
  const pollError = useAdminPolling(identity, !loading && !error && Boolean(current), async (signal, canApply) => {
    const value = await read(resource, selectedId!, selectedRow, signal, "no-cache");
    if (canApply()) { setSnapshot(previous => sameAdminData(previous, value) ? previous : value); onRowChanged(value.record); }
  });
  function select(id: string) { setSelected(id); if (initialId !== null) onDismissInitial(); }
  const paymentSummary = current && <OrderFinancialSummary orderId={current.detail.order_id} orderStatus={String(current.detail.order.trang_thai)} version={version + retry}
    financial={current.detail.financial} onRefresh={() => setRetry(value => value + 1)} />;
  const isInvoice = resource === "invoices";
  const noun = isInvoice ? "hóa đơn" : "giao dịch thanh toán";

  return <OrderSplitPane noun={noun} preferenceKey={`billing-${resource}`} defaultWidth={66} list={
    <ScrollableTable contained><table className={styles.list}>
      <thead><tr><th>{isInvoice ? "Hóa đơn / người mua" : "Giao dịch / phương thức"}</th><th>Thời gian</th><th>Số tiền</th>{!isInvoice && <th>Trạng thái</th>}</tr></thead>
      <tbody>{rows.map(row => {
        const id = String(row[field]);
        return <tr key={id} className={id === selectedId ? styles.selected : undefined} onClick={() => select(id)}>
          <td><button type="button" className={styles.select} title={id} aria-current={id === selectedId ? "true" : undefined}
            onClick={event => { event.stopPropagation(); select(id); }}>{isInvoice ? id : `#${id}`}</button>
            <small>{isInvoice ? text(row.ten_nguoi_mua) : paymentMethods[String(row.phuong_thuc) as keyof typeof paymentMethods] ?? text(row.phuong_thuc)}</small></td>
          <td>{date(isInvoice ? row.thoi_gian_lap : row.thoi_gian)}</td><td className={styles.money}>{formatMoney(String(isInvoice ? row.tong_tien_sau_thue : row.so_tien))}</td>
          {!isInvoice && <td><span className={badge(row.trang_thai)}>{statuses[String(row.trang_thai)] ?? text(row.trang_thai)}</span></td>}
        </tr>;
      })}{!rows.length && <tr><td colSpan={isInvoice ? 3 : 4} className={styles.empty}>Không có {noun} khớp bộ lọc.</td></tr>}</tbody>
    </table></ScrollableTable>
  } detail={
    <section className={styles.detail} aria-label="Chi tiết hóa đơn và thanh toán" aria-busy={loading}>
      <header className={styles.header}>
        <div className={styles.identity}>
          <span className={styles.headingIcon}>{isInvoice ? <ReceiptText size={24} aria-hidden="true" /> : <CreditCard size={24} aria-hidden="true" />}</span>
          <div>{isInvoice && <span className={styles.eyebrow}>Chi tiết hóa đơn</span>}
            <h2>{isInvoice ? current?.detail.invoice?.ma_hoadon ?? "Hóa đơn" : "Giao dịch thanh toán"}</h2>
          </div>
        </div>
        <div className={styles.headerMeta}>
          {isInvoice && current?.detail.invoice && <div className={styles.issued}>
            <CalendarDays size={18} aria-hidden="true" /><div><span>Thời gian lập</span><strong>{date(current.detail.invoice.thoi_gian_lap)}</strong></div>
          </div>}
          {current && <Link href={dataHref("orders", { key: JSON.stringify([current.detail.order_id]) })}>Chi tiết đơn hàng →</Link>}
        </div>
      </header>
      <div className={styles.content}>
        {error && <p className="live-error" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></p>}
        {pollError && <p className="live-error" role="alert">Chưa cập nhật được dữ liệu mới. {pollError}</p>}
        {loading && !current && <p role="status">Đang tải hóa đơn và thanh toán…</p>}
        {selectedId === null && <p className={styles.empty}>Chọn {noun} để xem chi tiết tại đây.</p>}
        {current && <>
          {!isInvoice && <section className={styles.card} aria-label="Giao dịch được chọn">
            <div className={styles.cardHeading}><h3>Giao dịch #{current.id}</h3><span className={badge(current.record.trang_thai)}>{statuses[String(current.record.trang_thai)] ?? text(current.record.trang_thai)}</span></div>
            <dl className={styles.facts}>{["so_tien", "loai_giao_dich", "phuong_thuc", "ma_giao_dich", "thoi_gian", "ma_tk_ghi_nhan", "la_bypass"].map(name => <div key={name}>
              <dt>{label(name)}</dt><dd>{name === "so_tien" ? formatMoney(String(current.record[name])) : name === "thoi_gian" ? date(current.record[name])
                : name === "loai_giao_dich" ? current.record[name] === "THU" ? "Thu tiền" : "Hoàn tiền"
                : name === "phuong_thuc" ? paymentMethods[String(current.record[name]) as keyof typeof paymentMethods] ?? text(current.record[name])
                : name === "la_bypass" ? String(current.record[name]) === "true" ? "Thanh toán mô phỏng" : "Không" : text(current.record[name])}</dd>
            </div>)}</dl>
          </section>}
          {current.detail.invoice ? <InvoiceDetail key={String(current.detail.invoice.ma_hoadon)} row={current.detail.invoice}
            columns={invoiceColumns} label={label} orderLines={current.detail.lines} embedded hideHeader={isInvoice} paymentSummary={paymentSummary} />
            : <>{paymentSummary}<p className={styles.empty}>Đơn hàng chưa có hóa đơn.</p></>}
          <section className={styles.card}>
            <h3>Lịch sử thu và hoàn tiền</h3>
            {current.detail.payments.length ? <ScrollableTable topRail={false}><table className={styles.transactions}>
              <thead><tr><th>Mã giao dịch</th><th>Thời gian</th><th>Loại</th><th>Phương thức</th><th>Số tiền</th><th>Trạng thái</th></tr></thead>
              <tbody>{current.detail.payments.map(payment => <tr key={String(payment.ma_thanh_toan)} className={!isInvoice && String(payment.ma_thanh_toan) === current.id ? styles.selected : undefined}>
                <td>#{payment.ma_thanh_toan}<small>{text(payment.ma_giao_dich)}</small></td><td>{date(payment.thoi_gian)}</td>
                <td>{payment.loai_giao_dich === "THU" ? "Thu tiền" : "Hoàn tiền"}</td>
                <td>{paymentMethods[String(payment.phuong_thuc) as keyof typeof paymentMethods] ?? text(payment.phuong_thuc)}</td>
                <td className={styles.money}>{formatMoney(String(payment.so_tien))}</td><td><span className={badge(payment.trang_thai)}>{statuses[String(payment.trang_thai)] ?? text(payment.trang_thai)}</span></td>
              </tr>)}</tbody>
            </table></ScrollableTable> : <p className={styles.empty}>Chưa có giao dịch thu hoặc hoàn tiền.</p>}
          </section>
        </>}
      </div>
    </section>
  } />;
}
