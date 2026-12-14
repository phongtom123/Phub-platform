"use client";

import { useEffect, useRef, useState } from "react";
import { adminFetch } from "../../lib/admin-fetch";
import type { DataColumn, DataRow } from "../../lib/inline-table-data";
import { dataRowKey } from "../../lib/inline-table-data";
import { addExcelTable, createExcelWorkbook, downloadExcelWorkbook } from "../../lib/excel-export";
import { excelImportResources, importColumns, parseImportWorkbook, type ImportLine } from "../../lib/excel-import";

export function ExcelDataTools({ resource, title, columns, keys, writable, query, filters, orderId, disabled, onSaved, onEditingChange }: {
  resource: string; title: string; columns: DataColumn[]; keys: string[]; writable: boolean;
  query: string; filters: Record<string, unknown>; orderId: string | null; disabled: boolean;
  onSaved: (count: number) => void; onEditingChange: (value: boolean) => void;
}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [notice, setNotice] = useState(""), [lines, setLines] = useState<ImportLine[]>([]);
  const fileInput = useRef<HTMLInputElement>(null), controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const editable = writable && excelImportResources.has(resource);
  const allowed = importColumns(columns);
  async function template() {
    const workbook = await createExcelWorkbook();
    addExcelTable(workbook, "Du lieu", allowed.map(column => column.name), []);
    const guide = workbook.addWorksheet("Huong dan");
    guide.addRow(["Trường", "Bắt buộc", "Kiểu", "Mặc định", "Giá trị cho phép"]);
    allowed.forEach(column => guide.addRow([column.name, column.required && column.default == null ? "Có" : "Không", column.type, column.default, column.choices?.join(", ") ?? ""]));
    guide.addRow(["Điền dữ liệu ở sheet Du lieu. Tối đa 200 dòng; chỉ thêm mới, không ghi đè bản ghi có sẵn. Điện thoại/mã/số tiền lớn dùng ô Text; ngày YYYY-MM-DD."]);
    await downloadExcelWorkbook(workbook, `${resource}-mau.xlsx`);
  }
  async function readFile(file: File | undefined) {
    setError(""); setNotice(""); setLines([]);
    if (!file) return;
    setBusy(true);
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 2 * 1024 * 1024) throw new Error("Chọn file .xlsx không quá 2 MB.");
      const workbook = await createExcelWorkbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      setLines(parseImportWorkbook(workbook, columns));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không đọc được file Excel."); }
    finally { setBusy(false); }
  }
  async function save() {
    if (busy || !lines.length || lines.some(line => line.errors.length)) return;
    setBusy(true); setError("");
    const task = new AbortController(); controller.current = task;
    try {
      const response = await adminFetch(`/api/backend/data/${resource}/import`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: task.signal, body: JSON.stringify({ rows: lines.map(line => line.values) }) });
      const body = await response.json();
      if (!response.ok) {
        if (Array.isArray(body.detail)) throw new Error(body.detail.map((item: { row?: number; detail?: unknown; msg?: string }) => `${item.row ? `Dòng ${item.row}: ` : ""}${typeof item.detail === "string" ? item.detail : item.msg ?? JSON.stringify(item.detail)}`).join("; "));
        throw new Error(typeof body.detail === "string" ? body.detail : "Không nhập được dữ liệu.");
      }
      if (body.imported !== lines.length) throw new Error("Chưa xác nhận đủ số dòng đã nhập. Kiểm tra danh sách trước khi nhập lại.");
      setNotice(`Đã thêm ${body.imported} dòng.`); setLines([]); if (fileInput.current) fileInput.current.value = "";
      setOpen(false); onEditingChange(false); onSaved(body.imported);
    } catch (cause) { if (!task.signal.aborted) setError(`${cause instanceof Error ? cause.message : "Không xác nhận được kết quả nhập."} Nếu mất kết nối, kiểm tra danh sách trước khi nhập lại.`); }
    finally { if (!task.signal.aborted) setBusy(false); }
  }
  async function exportRows() {
    setBusy(true); setError("");
    const task = new AbortController(); controller.current = task;
    try {
      const rows: DataRow[] = [], seen = new Set<string>(); let total: number | null = null;
      for (let page = 1; total === null || rows.length < total; page++) {
        const params = new URLSearchParams({ q: query, page: String(page), page_size: "100", filters: JSON.stringify(filters) });
        if (orderId) params.set("order_id", orderId);
        const response = await adminFetch(`/api/backend/data/${resource}?${params}`, { signal: task.signal, cache: "reload" });
        const body = await response.json();
        if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Không đọc được dữ liệu xuất.");
        if (!Array.isArray(body.data) || !Number.isSafeInteger(body.total) || body.total < 0 || body.total > 5000) throw new Error("Chỉ xuất tối đa 5.000 dòng mỗi lần. Hãy thu hẹp bộ lọc.");
        if (total !== null && body.total !== total) throw new Error("Danh sách vừa thay đổi. Hãy xuất lại.");
        total = body.total;
        if (body.data.length !== Math.min(100, (total as number) - rows.length)) throw new Error("Chưa tải đủ dữ liệu để xuất.");
        for (const row of body.data) { const key = dataRowKey(row, keys); if (seen.has(key)) throw new Error("Danh sách vừa thay đổi. Hãy xuất lại."); seen.add(key); rows.push(row); }
      }
      const workbook = await createExcelWorkbook();
      // Decimal money and identifiers stay text, preserving all digits on an import round trip.
      const exportedColumns = editable ? allowed : columns;
      addExcelTable(workbook, "Du lieu", exportedColumns.map(column => column.name), rows.map(row => exportedColumns.map(column => row[column.name] ?? null)));
      await downloadExcelWorkbook(workbook, `${resource}.xlsx`);
    } catch (cause) { if (!task.signal.aborted) setError(cause instanceof Error ? cause.message : "Không xuất được Excel."); }
    finally { if (!task.signal.aborted) setBusy(false); }
  }
  return <section className="excel-data-tools" aria-label={`Excel ${title}`}>
    <div className="live-tools"><button type="button" disabled={busy || disabled} onClick={() => void exportRows()}>Xuất Excel theo bộ lọc</button>
      {editable && <button type="button" disabled={busy || disabled && !open} onClick={() => { const next = !open; setOpen(next); onEditingChange(next); setError(""); }}> {open ? "Đóng nhập Excel" : "Nhập Excel"}</button>}
    </div>
    {open && <div className="excel-import-panel"><h3>Nhập {title.toLowerCase()} từ Excel</h3>
      <p>Chỉ thêm mới. Kiểm tra toàn bộ file trước khi lưu; không nhập trực tiếp hóa đơn, thanh toán hoặc tồn kho.</p>
      <div className="live-tools"><button type="button" disabled={busy} onClick={() => void template().catch(cause => setError(String(cause)))}>Tải mẫu Excel</button>
        <label>Chọn file .xlsx<input ref={fileInput} type="file" accept=".xlsx" disabled={busy} onChange={event => void readFile(event.target.files?.[0])} /></label></div>
      {lines.length > 0 && <><p>{lines.length} dòng · {lines.filter(line => line.errors.length).length} dòng lỗi</p>
        <div className="excel-preview"><table><thead><tr><th>Dòng Excel</th><th>Dữ liệu xem trước</th><th>Kiểm tra</th></tr></thead><tbody>{lines.map(line => <tr key={line.row}><td>{line.row}</td><td>{Object.entries(line.values).map(([key, value]) => `${key}: ${value}`).join(" · ")}</td><td>{line.errors.join("; ") || "Hợp lệ"}</td></tr>)}</tbody></table></div>
        <button type="button" className="live-primary" disabled={busy || lines.some(line => line.errors.length > 0)} onClick={() => void save()}>{busy ? "Đang lưu…" : `Lưu ${lines.length} dòng`}</button></>}
    </div>}
    {error && <p className="live-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
