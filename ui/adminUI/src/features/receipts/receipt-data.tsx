"use client";

import { useCallback, useEffect, useState } from "react";
import { PackageOpen } from "lucide-react";
import { adminFetch, invalidateAdminCache, sameAdminData } from "@internal/lib/admin-fetch";
import type { DataRow } from "@internal/lib/inline-table-data";
import { useAdminPolling } from "@internal/lib/use-admin-polling";
import { OperationPanel } from "../operations/operation-panel";
import { DocumentActions } from "../operations/document-actions";
import { formatMoney } from "../operations/financial-summary";
import { moneyCents, moneyDecimal } from "../operations/order-payment-data";
import { OrderSplitPane } from "../orders/order-split-pane";
import { ScrollableTable } from "../tables/scrollable-table";
import styles from "./receipt-data.module.css";

type Receipt = {
  receipt: DataRow & { ma_phieu_nhap: number; ma_phieu_code: string; trang_thai: string };
  lines: { sku: string; product_name: string; quantity: number; unit_price: string; unit: string }[];
  version: string;
};
type Props = {
  rows: DataRow[]; version: number; initialReceiptId: number | null;
  totals?: Record<string, string>;
  onRowChanged: (row: DataRow, total?: string) => void; onEditingChange: (editing: boolean) => void;
  onDismissInitial: () => void;
};
const statuses: Record<string, string> = { NHAP: "Nháp", DA_NHAP: "Đã nhập", HUY: "Đã hủy" };
const statusClass = (value: string) => value === "DA_NHAP" ? styles.done : value === "HUY" ? styles.cancelled : styles.draft;
const text = (value: DataRow[string] | undefined) => value == null || value === "" ? "—" : String(value);
function date(value: DataRow[string] | undefined) {
  if (!value || typeof value !== "string") return "—";
  const parsed = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}Z`);
  return Number.isFinite(parsed.getTime())
    ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(parsed) : "—";
}
const path = (id: number) => `/api/backend/warehouse/receipts/${id}`;
async function readReceipt(id: number, signal: AbortSignal, cache: RequestCache): Promise<Receipt> {
  const response = await adminFetch(path(id), { signal, cache });
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Không tải được chi tiết nhập hàng.");
  if (body.receipt?.ma_phieu_nhap !== id || !Array.isArray(body.lines) || typeof body.version !== "string") {
    throw new Error("API chưa trả đúng phiếu nhập đã chọn.");
  }
  for (const line of body.lines) {
    if (typeof line.sku !== "string" || !Number.isSafeInteger(line.quantity) || line.quantity < 1) {
      throw new Error("Dòng hàng trong phiếu không hợp lệ.");
    }
    moneyCents(line.unit_price);
  }
  return body;
}

const receiptTotal = (receipt: Receipt) => receipt.lines.reduce((sum, line) => sum + moneyCents(line.unit_price) * BigInt(line.quantity), BigInt(0));

export function ReceiptData({ rows, version, initialReceiptId, totals, onRowChanged, onEditingChange, onDismissInitial }: Props) {
  const [selected, setSelected] = useState<number | null>(initialReceiptId);
  const selectedId = selected !== null && (selected === initialReceiptId || rows.some(row => row.ma_phieu_nhap === selected))
    ? selected : rows.length ? Number(rows[0].ma_phieu_nhap) : null;
  const [detail, setDetail] = useState<Receipt | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const changeEditing = useCallback((value: boolean) => { setEditing(value); onEditingChange(value); }, [onEditingChange]);
  const identity = JSON.stringify([selectedId, version, revision]);
  const current = detail?.receipt.ma_phieu_nhap === selectedId ? detail : null;

  useEffect(() => { if (initialReceiptId !== null) setSelected(initialReceiptId); }, [initialReceiptId]);
  // Keep the selected receipt when polling inserts a newer row above it.
  useEffect(() => { setSelected(selectedId); }, [selectedId]);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    if (selectedId === null) { setDetail(null); setLoading(false); return () => controller.abort(); }
    setLoading(true);
    readReceipt(selectedId, controller.signal, revision ? "reload" : "no-cache")
      .then(data => {
        if (controller.signal.aborted) return;
        setDetail(data); onRowChanged(data.receipt, moneyDecimal(receiptTotal(data)));
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không tải được phiếu nhập."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [selectedId, version, revision, onRowChanged]);

  const pollError = useAdminPolling(identity, !loading && !error && Boolean(current) && !editing, async (signal, canApply) => {
    const data = await readReceipt(selectedId!, signal, "no-cache");
    if (!canApply()) return;
    setDetail(previous => sameAdminData(previous, data) ? previous : data);
    onRowChanged(data.receipt, moneyDecimal(receiptTotal(data)));
  });
  const changed = useCallback((saved?: DataRow) => {
    invalidateAdminCache();
    if (saved) {
      setDetail(previous => previous?.receipt.ma_phieu_nhap === saved.ma_phieu_nhap
        ? { ...previous, receipt: { ...previous.receipt, ...saved } } : previous);
      onRowChanged(saved);
    }
    setRevision(value => value + 1);
  }, [onRowChanged]);
  function select(id: number) {
    if (editing) return;
    setSelected(id);
    if (initialReceiptId !== null) onDismissInitial();
  }
  const total = current ? receiptTotal(current) : BigInt(0);

  return <OrderSplitPane entityLabel="phiếu nhập hàng" storageKey="receipt" defaultWidth={62} list={
    <ScrollableTable contained><table className={styles.list}>
      <thead><tr><th>Mã phiếu</th><th>Ngày tạo</th><th>Kho</th><th className={styles.money}>Tổng tiền</th><th>Trạng thái</th></tr></thead>
      <tbody>{rows.map(row => {
        const id = Number(row.ma_phieu_nhap), status = String(row.trang_thai);
        return <tr key={id} className={id === selectedId ? styles.selected : undefined} onClick={() => select(id)}>
          <td><button className={styles.select} type="button" aria-current={id === selectedId ? "true" : undefined}
            disabled={editing} onClick={event => { event.stopPropagation(); select(id); }} title={String(row.ma_phieu_code ?? id)}>
            {row.ma_phieu_code || `PN-${id}`}</button><small>#{id}</small></td>
          <td>{date(row.ngay_tao)}</td><td>{text(row.ma_kho)}</td>
          <td className={styles.money}>{totals?.[String(id)] !== undefined ? formatMoney(totals[String(id)]) : "—"}</td>
          <td><span className={`${styles.status} ${statusClass(status)}`}>{statuses[status] ?? status}</span></td>
        </tr>;
      })}{!rows.length && <tr><td colSpan={5} className={styles.empty}>Không có phiếu nhập khớp bộ lọc.</td></tr>}</tbody>
    </table></ScrollableTable>
  } detail={
    <section className={styles.detail} aria-label="Chi tiết nhập hàng" aria-busy={loading}>
      <header className={styles.header}>
        <div><small>NHẬP HÀNG</small><h2><PackageOpen size={22} aria-hidden="true" />{current?.receipt.ma_phieu_code ?? (selectedId !== null ? `Phiếu #${selectedId}` : "Chưa có phiếu nhập")}</h2></div>
        {current && <span className={`${styles.status} ${statusClass(current.receipt.trang_thai)}`}>{statuses[current.receipt.trang_thai] ?? current.receipt.trang_thai}</span>}
      </header>
      <div className={styles.content}>
        {error && <p className="live-error" role="alert">{error} <button type="button" onClick={() => setRevision(value => value + 1)}>Thử lại</button></p>}
        {pollError && <p className="live-error" role="alert">Chưa cập nhật được dữ liệu mới. {pollError}</p>}
        {loading && !current && <p role="status">Đang tải chi tiết nhập hàng…</p>}
        {selectedId === null && <p className={styles.empty}>Phiếu nhập được chọn sẽ hiển thị tại đây.</p>}
        {current && <>
          <DocumentActions kind="receipt" id={String(selectedId)} disabled={loading || editing} />
          <OperationPanel key={selectedId} resource="receipts" row={current.receipt} onChanged={changed} onEditingChange={changeEditing} />
          <section className={styles.card}>
            <div className={styles.cardHeading}><h3>Sản phẩm nhập hàng</h3><small>{current.lines.length} sản phẩm</small></div>
            <div className={styles.total} aria-label="Tổng thành tiền nhập hàng">
              <span>Tổng thành tiền</span><strong>{formatMoney(moneyDecimal(total))}</strong>
            </div>
            <ScrollableTable topRail={false}><table className={styles.items}>
              <thead><tr><th>Sản phẩm</th><th>Đơn vị</th><th>SL</th><th>Giá nhập</th><th>Thành tiền</th></tr></thead>
              <tbody>{current.lines.map(line => <tr key={line.sku}>
                <td><strong>{line.product_name || line.sku}</strong><small>{line.sku}</small></td>
                <td>{line.unit || "—"}</td><td>{line.quantity.toLocaleString("vi-VN")}</td>
                <td>{formatMoney(line.unit_price)}</td><td>{formatMoney(moneyDecimal(moneyCents(line.unit_price) * BigInt(line.quantity)))}</td>
              </tr>)}{!current.lines.length && <tr><td colSpan={5}>Phiếu chưa có sản phẩm.</td></tr>}</tbody>
            </table></ScrollableTable>
          </section>
          <section className={styles.card}>
            <h3>Thông tin phiếu nhập</h3><dl className={styles.facts}>
              <div><dt>Nhà cung cấp</dt><dd>{text(current.receipt.supplier_name)} <small>#{text(current.receipt.ma_ncc)}</small></dd></div>
              <div><dt>Kho nhận hàng</dt><dd>Kho {text(current.receipt.ma_kho)}</dd></div>
              <div><dt>Ngày tạo</dt><dd>{date(current.receipt.ngay_tao)}</dd></div>
              <div><dt>Ngày nhập kho</dt><dd>{date(current.receipt.ngay_nhap)}</dd></div>
              <div><dt>Người tạo</dt><dd>{text(current.receipt.nguoi_tao)}</dd></div>
              <div><dt>Người xác nhận</dt><dd>{text(current.receipt.nguoi_xac_nhan)}</dd></div>
              <div className={styles.note}><dt>Ghi chú</dt><dd>{text(current.receipt.ghi_chu)}</dd></div>
            </dl>
          </section>
        </>}
      </div>
    </section>
  } />;
}
