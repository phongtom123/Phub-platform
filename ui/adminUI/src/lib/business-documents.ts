import type { Content, TDocumentDefinitions } from "pdfmake/interfaces";
import type { DataRow } from "./inline-table-data";
import type { AdminOrderDetailData } from "../features/orders/order-detail-data";
import { moneyCents, moneyDecimal } from "../features/operations/order-payment-data";
import { formatMoney } from "./format-money";
import { inlineChoiceLabel } from "./inline-table-data";

export type BusinessDocument = {
  title: string; code: string; facts: [string, string][]; headers: string[]; rows: string[][];
  totals: [string, string][]; note?: string;
};
const text = (value: unknown) => value == null || value === "" ? "—" : String(value);
const money = (value: unknown) => { moneyCents(String(value)); return formatMoney(String(value)); };
export function documentDate(value: unknown) {
  if (!value) return "—";
  const raw = String(value), date = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? raw : `${raw}+07:00`);
  if (!Number.isFinite(date.getTime())) throw new Error("Thời gian trên chứng từ không hợp lệ.");
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(date);
}

export function invoiceDocument(detail: AdminOrderDetailData, dispatch = false): BusinessDocument {
  const invoice = detail.invoice;
  if (!dispatch && !invoice) throw new Error("Đơn hàng chưa có hóa đơn.");
  if (!detail.lines.length || detail.lines.some(line => line.ma_donhang !== detail.order_id || !Number.isSafeInteger(line.so_luong) || Number(line.so_luong) < 1)) throw new Error("Thiếu hoặc sai dòng hàng của chứng từ.");
  const order = detail.order;
  return {
    title: dispatch ? "PHIẾU XUẤT HÀNG THEO ĐƠN" : "HÓA ĐƠN BÁN HÀNG",
    code: text(dispatch ? order.ma_donhang : invoice!.ma_hoadon),
    facts: [["Mã đơn hàng", detail.order_id], ["Ngày lập", documentDate(dispatch ? order.thoi_gian_xuat_kho : invoice!.thoi_gian_lap)],
      ["Khách hàng", text(invoice?.ten_nguoi_mua ?? detail.customer?.ten_kh ?? order.ten_nguoi_nhan)],
      ["Địa chỉ", text(invoice?.dia_chi_nguoi_mua ?? order.dia_chi_giao_hang)],
      ["Mã số thuế", text(invoice?.ma_so_thue)], ["Trạng thái đơn", inlineChoiceLabel("trang_thai", order.trang_thai)]],
    headers: dispatch ? ["SKU / Sản phẩm", "Kho xuất", "Đơn vị", "Số lượng"] : ["SKU / Sản phẩm", "SL", "Đơn giá", "Giảm giá", "Thành tiền"],
    rows: detail.lines.map(line => dispatch
      ? [`${text(line.sku)}\n${text(line.ten_sp_luc_ban)}`, text(line.ma_kho_xuat), text(line.don_vi), text(line.so_luong)]
      : [`${text(line.sku)}\n${text(line.ten_sp_luc_ban)}`, text(line.so_luong), money(line.don_gia),
        money(moneyDecimal(moneyCents(String(line.giam_gia ?? "0")) + moneyCents(String(line.giam_gia_voucher ?? "0")))), money(line.thanh_tien)]),
    totals: dispatch ? [["Tổng số lượng", String(detail.lines.reduce((sum, line) => sum + Number(line.so_luong), 0))]]
      : [["Tổng giảm giá", money(invoice!.tong_tien_giam)], ["Tổng trước thuế", money(invoice!.tong_tien_truoc_thue)], ["Thuế", money(invoice!.tong_tien_thue)], ["Tổng thanh toán sau thuế", money(invoice!.tong_tien_sau_thue)]],
    note: order.trang_thai === "HUY" ? "ĐƠN HÀNG ĐÃ HỦY — Chứng từ chỉ dùng đối chiếu, không dùng thu tiền hoặc xuất hàng."
      : dispatch && !["DA_XUAT_KHO", "HOAN_THANH"].includes(String(order.trang_thai)) ? "BẢN DỰ KIẾN — Đơn chưa được xác nhận xuất kho. In phiếu không thực hiện xuất hàng."
      : !dispatch ? "Hóa đơn ghi nhận giá trị bán hàng; không thay thế xác nhận đã thanh toán." : undefined,
  };
}

export function receiptDocument(data: { receipt: DataRow; lines: { sku: string; product_name: string; quantity: number; unit_price: string; unit: string }[] }): BusinessDocument {
  if (!data.lines.length) throw new Error("Phiếu chưa có dòng hàng để in.");
  let total = BigInt(0);
  const rows = data.lines.map(line => {
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error("Số lượng nhập không hợp lệ.");
    const amount = moneyCents(line.unit_price) * BigInt(line.quantity); total += amount;
    return [`${line.sku}\n${line.product_name || line.sku}`, text(line.unit), String(line.quantity), money(line.unit_price), money(moneyDecimal(amount))];
  });
  const receipt = data.receipt;
  return { title: "PHIẾU NHẬP HÀNG", code: text(receipt.ma_phieu_code ?? receipt.ma_phieu_nhap),
    facts: [["Nhà cung cấp", text(receipt.supplier_name ?? receipt.ma_ncc)], ["Kho nhập", text(receipt.ma_kho)], ["Ngày tạo", documentDate(receipt.ngay_tao)],
      ["Ngày nhập", documentDate(receipt.ngay_nhap)], ["Trạng thái", inlineChoiceLabel("trang_thai", receipt.trang_thai)], ["Người xác nhận", text(receipt.nguoi_xac_nhan)]],
    headers: ["SKU / Sản phẩm", "Đơn vị", "SL", "Giá nhập", "Thành tiền"], rows, totals: [["Tổng tiền nhập", money(moneyDecimal(total))]],
    note: `${receipt.trang_thai === "NHAP" ? "PHIẾU NHÁP — Chưa ghi tăng tồn kho. " : receipt.trang_thai === "HUY" ? "PHIẾU ĐÃ HỦY. " : ""}${receipt.ghi_chu ?? ""}` };
}

export function transferDocument(header: DataRow, lines: DataRow[]): BusinessDocument {
  if (!lines.length) throw new Error("Phiếu chuyển chưa có dòng hàng.");
  return { title: "PHIẾU CHUYỂN KHO", code: text(header.ma_phieu_code ?? header.ma_phieu_chuyen),
    facts: [["Kho xuất", text(header.ma_kho_xuat)], ["Kho nhận", text(header.ma_kho_nhan)], ["Ngày tạo", documentDate(header.ngay_tao)], ["Trạng thái", inlineChoiceLabel("trang_thai", header.trang_thai)]],
    headers: ["SKU", "Số lượng"], rows: lines.map(line => { if (!Number.isSafeInteger(line.so_luong) || Number(line.so_luong) < 1) throw new Error("Số lượng chuyển không hợp lệ."); return [text(line.sku), text(line.so_luong)]; }),
    totals: [["Tổng số lượng", String(lines.reduce((sum, line) => sum + Number(line.so_luong), 0))]], note: `Trạng thái: ${inlineChoiceLabel("trang_thai", header.trang_thai)}. In phiếu không thay đổi tồn kho. ${header.ghi_chu ?? ""}` };
}

export function documentDefinition(document: BusinessDocument, store?: { store_name?: string; store_address?: string; store_phone?: string }): TDocumentDefinitions {
  const content: Content[] = [
    { text: store?.store_name || "PHUB", bold: true, fontSize: 16 },
    { text: [store?.store_address, store?.store_phone].filter(Boolean).join(" · "), margin: [0, 3, 0, 16] },
    { text: document.title, alignment: "center", bold: true, fontSize: 18 },
    { text: document.code, alignment: "center", margin: [0, 5, 0, 18] },
    ...document.facts.map(([label, value]) => ({ text: [{ text: `${label}: `, bold: true }, value], margin: [0, 0, 0, 5] } as Content)),
    ...(document.note ? [{ text: document.note, bold: true, margin: [0, 8, 0, 10] } as Content] : []),
    { margin: [0, 10, 0, 12], table: { headerRows: 1, widths: ["*", ...document.headers.slice(1).map(() => "auto")],
      body: [document.headers.map(text => ({ text, bold: true, fillColor: "#eeeeee" })), ...document.rows.map(row => document.headers.map((_, index) => row[index] ?? ""))] }, layout: "lightHorizontalLines" },
    ...document.totals.map(([label, value]) => ({ text: `${label}: ${value}`, alignment: "right", bold: true, margin: [0, 4, 0, 4] } as Content)),
    { columns: ["Người lập", "Người giao / nhận", "Khách hàng / Đại diện"].map(text => ({ text, alignment: "center", bold: true })), margin: [0, 35, 0, 50] },
  ];
  return { pageSize: "A4", pageOrientation: document.headers.length > 5 ? "landscape" : "portrait", pageMargins: [36, 36, 36, 42], defaultStyle: { font: "Roboto", fontSize: 10 }, content,
    footer: (current, total) => ({ text: `PHUB · Trang ${current}/${total}`, alignment: "center", fontSize: 9, margin: [0, 12, 0, 0] }) };
}

export async function renderBusinessDocument(document: BusinessDocument, mode: "download" | "print", store?: { store_name?: string; store_address?: string; store_phone?: string }) {
  const [module, fonts] = await Promise.all([import("pdfmake/build/pdfmake"), import("pdfmake/build/vfs_fonts")]);
  const pdf = module.default ?? module;
  const generator = pdf.createPdf(documentDefinition(document, store), undefined, undefined, fonts.default ?? fonts);
  if (mode === "print") { generator.print(); return; }
  const blob = await new Promise<Blob>(resolve => generator.getBlob(resolve));
  const url = URL.createObjectURL(blob), link = window.document.createElement("a");
  link.href = url; link.download = `${document.title}-${document.code}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-") + ".pdf"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
