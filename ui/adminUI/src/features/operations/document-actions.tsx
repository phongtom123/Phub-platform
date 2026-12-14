"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Printer } from "lucide-react";
import { adminFetch } from "../../lib/admin-fetch";
import { invoiceDocument, receiptDocument, renderBusinessDocument, transferDocument } from "../../lib/business-documents";
import type { AdminOrderDetailData } from "../orders/order-detail-data";
import type { DataRow } from "../../lib/inline-table-data";
import styles from "./document-actions.module.css";

export function DocumentActions({ kind, id, disabled = false, downloadOnly = false, leadingAction }: {
  kind: "invoice" | "receipt" | "dispatch" | "transfer"; id: string; disabled?: boolean; downloadOnly?: boolean; leadingAction?: ReactNode;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function run(mode: "download" | "print") {
    if (busy || disabled) return;
    const task = new AbortController(); controller.current = task;
    setBusy(true); setError("");
    async function read(path: string) {
      const response = await adminFetch(`/api/backend/${path}`, { cache: "reload", signal: task.signal });
      const body = await response.json();
      if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Không tải được chứng từ để xuất.");
      return body;
    }
    try {
      let document;
      if (kind === "receipt") {
        const body = await read(`warehouse/receipts/${encodeURIComponent(id)}`);
        if (String(body.receipt?.ma_phieu_nhap) !== id || !Array.isArray(body.lines)) throw new Error("API chưa trả đúng phiếu nhập.");
        document = receiptDocument(body);
      } else if (kind === "transfer") {
        const result = await read(`data/transfers?key=${encodeURIComponent(JSON.stringify([Number(id)]))}`);
        const header = result.data?.[0];
        if (String(header?.ma_phieu_chuyen) !== id) throw new Error("Không tìm thấy phiếu chuyển.");
        const lines: DataRow[] = []; let total: number | null = null;
        for (let page = 1; total === null || lines.length < total; page++) {
          const params = new URLSearchParams({ filters: JSON.stringify({ ma_phieu_chuyen: id }), page: String(page), page_size: "100" });
          const body = await read(`data/transfer-lines?${params}`);
          if (!Array.isArray(body.data) || !Number.isSafeInteger(body.total) || body.total < 0 || body.total > 2000 || (total !== null && total !== body.total) || body.data.length !== Math.min(100, body.total - lines.length) || body.data.some((line: DataRow) => String(line.ma_phieu_chuyen) !== id)) throw new Error("Chưa tải đủ đúng dòng phiếu chuyển.");
          total = body.total; lines.push(...body.data);
        }
        if (new Set(lines.map(line => line.sku)).size !== lines.length) throw new Error("Dòng chuyển kho bị lặp.");
        document = transferDocument(header, lines);
      } else {
        const body = await read(`admin/orders/${encodeURIComponent(id)}/detail`) as AdminOrderDetailData;
        if (body.order_id !== id || body.order?.ma_donhang !== id || !Array.isArray(body.lines) || body.invoice && body.invoice.ma_donhang !== id) throw new Error("API chưa trả đúng đơn hàng và hóa đơn.");
        document = invoiceDocument(body, kind === "dispatch");
      }
      // Settings are optional branding; the source document remains authoritative.
      const store = await read("admin/operations/read/settings").catch(() => undefined);
      if (!task.signal.aborted) await renderBusinessDocument(document, mode, store);
    } catch (cause) { if (!task.signal.aborted) setError(cause instanceof Error ? cause.message : "Không tạo được PDF."); }
    finally { if (!task.signal.aborted) setBusy(false); }
  }
  const label = kind === "invoice" ? "hóa đơn" : kind === "receipt" ? "phiếu nhập" : kind === "dispatch" ? "phiếu xuất" : "phiếu chuyển";
  return <div className={styles.root}><div className={styles.toolbar} role="group" aria-label={`In và tải ${label}`} data-document-toolbar>
    {leadingAction}
    <button type="button" disabled={busy || disabled} onClick={() => void run("download")}><Download size={15} aria-hidden="true" />{busy ? "Đang tạo chứng từ…" : `Tải PDF ${label}`}</button>
    {!downloadOnly && <button type="button" disabled={busy || disabled} onClick={() => void run("print")}><Printer size={15} aria-hidden="true" />In {label}</button>}
  </div>{error && <p className={`live-error ${styles.error}`} role="alert">{error}</p>}</div>;
}
