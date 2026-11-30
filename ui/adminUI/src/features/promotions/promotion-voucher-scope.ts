import type { DataRow } from "@internal/lib/inline-table-data";

export type PromotionScope = "HOA_DON" | "SAN_PHAM" | "KHACH_HANG";
export const promotionScopes: { id: PromotionScope; label: string; description: string; defaults: DataRow }[] = [
  { id: "HOA_DON", label: "Hóa đơn", description: "Các mã giảm trên toàn bộ hóa đơn.", defaults: { pham_vi_san_pham: "THEO_LOAI", ma_loai_sp_ap_dung: null } },
  { id: "SAN_PHAM", label: "Sản phẩm", description: "Các mã dành cho loại sản phẩm hoặc sản phẩm được chọn.", defaults: { pham_vi_san_pham: "SAN_PHAM", ma_loai_sp_ap_dung: null } },
  { id: "KHACH_HANG", label: "Khách hàng", description: "Các mã dành cho hạng khách theo chi tiêu hoặc khách được chỉ định.", defaults: { doi_tuong_ap_dung: "HANG_KHACH" } },
];

export function matchesPromotionScope(row: DataRow, scope?: PromotionScope) {
  if (scope === "HOA_DON") return row.pham_vi_san_pham === "THEO_LOAI" && row.ma_loai_sp_ap_dung == null;
  if (scope === "SAN_PHAM") return row.pham_vi_san_pham === "SAN_PHAM" || row.ma_loai_sp_ap_dung != null;
  if (scope === "KHACH_HANG") return row.doi_tuong_ap_dung === "HANG_KHACH" || row.doi_tuong_ap_dung === "CA_NHAN";
  return true;
}
