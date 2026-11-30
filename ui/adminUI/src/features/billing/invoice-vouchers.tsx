"use client";

import { useEffect, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch";
import type { DataRow } from "../../lib/inline-table-data";
import { OrderVoucherNote } from "../orders/order-embedded-sections";

export function InvoiceVouchers({ orderId, onReady }: { orderId: string; onReady: (ready: boolean) => void }) {
  const [snapshot, setSnapshot] = useState<{ orderId: string; uses: DataRow[] } | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    onReady(false);
    setSnapshot(null); setError("");
    async function read() {
      const uses: DataRow[] = [];
      let total: number | null = null;
      for (let page = 1; total === null || uses.length < total; page++) {
        const params = new URLSearchParams({ order_id: orderId, page: String(page), page_size: "100" });
        const response = await adminFetch(`/api/backend/data/voucher-uses?${params}`, { signal: controller.signal, cache: "no-cache" });
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : "Không tải được mã giảm giá của hóa đơn.");
        if (body.order_id !== orderId || !Array.isArray(body.data) || !Number.isSafeInteger(body.total) || body.total < 0 || body.total > 100000 ||
            (total !== null && body.total !== total) || body.data.length !== Math.min(100, body.total - uses.length) ||
            body.data.some((row: DataRow) => row.ma_donhang !== orderId || !Number.isSafeInteger(row.ma_su_dung))) {
          throw new Error("Chưa tải đủ mã giảm giá của đúng đơn hàng.");
        }
        total = body.total;
        uses.push(...body.data);
      }
      if (new Set(uses.map(row => row.ma_su_dung)).size !== uses.length) throw new Error("Lượt dùng mã giảm giá bị trùng. Hãy tải lại.");
      if (!controller.signal.aborted) { setSnapshot({ orderId, uses }); onReady(true); }
    }
    void read().catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không tải được mã giảm giá."); });
    return () => controller.abort();
  }, [orderId, revision, onReady]);
  if (error) return <p className="live-error" role="alert">{error} <button type="button" onClick={() => setRevision(value => value + 1)}>Tải lại mã giảm giá</button></p>;
  if (snapshot?.orderId !== orderId) return <p role="status">Đang tải mã giảm giá…</p>;
  return <OrderVoucherNote uses={snapshot.uses} />;
}
