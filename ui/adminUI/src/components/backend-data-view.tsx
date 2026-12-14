"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { adminFetch, invalidateAdminCache, sameAdminData } from "@internal/lib/admin-fetch";
import { useAdminPolling } from "@internal/lib/use-admin-polling";
import { dataHref, orderChildren } from "@internal/lib/data-navigation";
import { ProductGalleryEditor, type GalleryEditorHandle } from "@internal/features/forms/product-gallery-editor";
import { ProductGalleryPreview } from "@internal/features/forms/product-gallery-preview";
import { PromotionBannerEditor, PromotionBannerPreview, type BannerEditorHandle } from "@internal/features/forms/promotion-banner";
import { PromotionVouchers } from "@internal/features/promotions/promotion-vouchers";
import { PromotionWorkspace } from "@internal/features/promotions/promotion-workspace";
import { PromotionRuleDetails, PromotionRuleForm } from "@internal/features/promotions/promotion-rule-form";
import { InlineDataTable } from "@internal/features/tables/inline-data-table";
import { ScrollableTable } from "@internal/features/tables/scrollable-table";
import { ExcelDataTools } from "@internal/features/tables/excel-data-tools";
import { dataRowKey, inlineStatusLabels, inlineChoiceLabel, type DataRow, type DataColumn } from "@internal/lib/inline-table-data";
import { listDataColumns } from "@internal/lib/table-presentation";
import { CustomerDetail } from "@internal/features/customers/customer-detail";
import { CustomerStatusCell, type CustomerLinkedAccount } from "@internal/features/customers/customer-status-cell";
import { CustomerArchiveButton } from "@internal/features/customers/customer-archive-button";
import { customerAge, type CustomerDetail as CustomerDetailData } from "@internal/lib/customer-profile";
import { OrderData } from "@internal/features/orders/order-data";
import { ReceiptData } from "@internal/features/receipts/receipt-data";
import type { OrderSummary } from "@internal/features/orders/order-presentation";
import { InvoiceDetail } from "@internal/features/billing/invoice-detail";
import { BillingWorkspace } from "@internal/features/billing/billing-workspace";
import { ProductStock } from "@internal/features/products/product-stock";
import { ProductSuppliers } from "@internal/features/products/product-suppliers";
import { CategoryDetail } from "@internal/features/categories/category-detail";
import { OperationPanel } from "@internal/features/operations/operation-panel";
import { DocumentActions } from "@internal/features/operations/document-actions";
import { ListFilters } from "@internal/features/operations/list-filters";
import type { ListFilterValues } from "@internal/features/operations/advanced-list-filters";
import { ReferenceInput, references } from "@internal/features/operations/reference-input";
import { StockHistory } from "@internal/features/operations/stock-history";
import { ManualInvoiceCreator } from "@internal/features/operations/manual-invoice-creator";
import { useAdminAuth } from "@internal/components/admin/auth-provider";
import "@internal/features/operations/operations.css";

type Row = DataRow;
type Column = DataColumn;
type Resource = { name: string; title: string; keys: string[]; columns: Column[]; writable: boolean;
  draft_update_path?: string | null; draft_update_fields?: string[] | null };
type Page = { data: Row[]; total: number; page: number; page_size: number; order_id?: string;
  customer_accounts?: Record<string, CustomerLinkedAccount | null>; order_summaries?: Record<string, OrderSummary>; receipt_totals?: Record<string, string> };
type View = { key: string | null; edit: boolean; create: boolean; orderId: string | null };

const labels: Record<string, string> = {
  ma_hang: "Mã hạng", ten_hang: "Tên hạng khách", chi_tieu_toi_thieu: "Chi tiêu tối thiểu (trước VAT)",
  pham_vi_san_pham: "Phạm vi sản phẩm", doi_tuong_ap_dung: "Đối tượng khách", so_thang_xet_hang: "Kỳ xét hạng (tháng)",
  kieu_ky_xet_hang: "Kiểu kỳ xét chi tiêu", xet_hang_tu_luc: "Bắt đầu xét chi tiêu", xet_hang_den_luc: "Mốc kết thúc xét chi tiêu (không bao gồm)",
  gio_xet_hang_tu: "Giờ bắt đầu xét chi tiêu", gio_xet_hang_den: "Giờ kết thúc xét chi tiêu",
  ma_media_banner: "Banner khuyến mãi",
  ma_kho: "Mã kho", ten_kho: "Tên kho", dia_chi: "Địa chỉ", trang_thai: "Trạng thái",
  ma_sp: "Mã sản phẩm", sku: "SKU", ten_sp: "Tên sản phẩm", ma_loai_sp: "Mã loại sản phẩm", ma_loai_sp_con: "Mã loại sản phẩm con", ten_loai_sp: "Tên loại sản phẩm",
  thuong_hieu: "Thương hiệu", gia_ban_hien_tai: "Giá bán", mo_ta: "Mô tả", thong_so_ky_thuat: "Thông số kỹ thuật",
  don_vi: "Đơn vị", bao_hanh_thang: "Bảo hành (tháng)", duong_dan_anh: "URL hình ảnh", ma_tk: "Mã tài khoản",
  ten_tai_khoan: "Tên tài khoản", password: "Mật khẩu", ma_kh: "Mã khách hàng", ten_kh: "Tên khách hàng",
  ma_nhan_vien: "Mã nhân viên", ho_ten: "Họ tên", loai_nhan_vien: "Vai trò", luong: "Lương", sdt: "Số điện thoại",
  ma_ncc: "Mã nhà cung cấp", ten_ncc: "Tên nhà cung cấp", ma_donhang: "Mã đơn hàng", kenh_ban: "Kênh bán",
  so_luong_ton: "Số lượng tồn", ma_phieu_nhap: "Mã phiếu nhập", ma_phieu_code: "Mã phiếu", ma_phieu_chuyen: "Mã chuyển kho",
  ma_ctkm: "Mã chương trình", ten_chuong_trinh: "Tên chương trình", ngay_bat_dau: "Ngày bắt đầu", ngay_ket_thuc: "Ngày kết thúc",
  ma_voucher: "Mã voucher", ma_code: "Mã giảm giá", loai_giam: "Loại giảm", gia_tri_giam: "Giá trị giảm",
  ma_loai_sp_ap_dung: "Phạm vi áp dụng",
  giam_toi_da: "Giảm tối đa", gia_tri_don_toi_thieu: "Giá trị đơn tối thiểu", gioi_han_tong_luot: "Tổng lượt tối đa", gioi_han_moi_khach: "Lượt mỗi khách",
  tong_tien_giam: "Tổng tiền giảm", tong_tien_sau_thue: "Tổng sau thuế", so_tien: "Số tiền",
  dia_chi_chi_tiet_md: "Địa chỉ mặc định", tinh_thanh_md: "Tỉnh / thành phố", xa_phuong_md: "Xã / phường",
  ngay_sinh: "Ngày sinh", ngay_tao: "Ngày tạo", cap_nhat_luc: "Cập nhật lần cuối", luu_tru_luc: "Thời điểm lưu trữ",
  thoi_gian_dat: "Thời gian đặt", thoi_gian_xuat_kho: "Thời gian xuất kho", thoi_gian_hoan_thanh: "Thời gian hoàn thành",
  ten_nguoi_nhan: "Tên người nhận", sdt_nguoi_nhan: "Số điện thoại người nhận", dia_chi_giao_hang: "Địa chỉ giao hàng",
  email_nguoi_mua: "Email khách hàng",
  phuong_thuc_nhan: "Phương thức nhận hàng",
  ma_hoadon: "Mã hóa đơn", nguoi_lap: "Người lập", thoi_gian_lap: "Thời gian lập",
  han_thanh_toan: "Hạn thanh toán (đơn online)", huy_qua_han_luc: "Hệ thống hủy quá hạn lúc",
  ma_thanh_toan: "Mã thanh toán", ma_giao_dich: "Mã giao dịch", loai_giao_dich: "Loại giao dịch",
  phuong_thuc: "Phương thức", thoi_gian: "Thời gian",
  nguon_lap: "Nguồn lập", ma_tk_lap: "Tài khoản kích hoạt hóa đơn", la_bypass: "Ghi nhận trực tiếp", ma_tk_ghi_nhan: "Tài khoản yêu cầu ghi nhận",
  ten_nguoi_mua: "Tên người mua", ma_so_thue: "Mã số thuế", dia_chi_nguoi_mua: "Địa chỉ người mua",
  tong_tien_truoc_thue: "Tổng trước thuế", tong_tien_thue: "Tiền thuế",
  ngay_nhap: "Ngày nhập", ngay_xuat: "Ngày xuất", ngay_nhan: "Ngày nhận", ma_kho_xuat: "Kho xuất", ma_kho_nhan: "Kho nhận",
  nguoi_tao: "Người tạo", nguoi_cap_nhat: "Người cập nhật", nguoi_xac_nhan: "Người xác nhận", nguoi_xuat: "Người xuất", nguoi_nhan: "Người nhận", ghi_chu: "Ghi chú", cccd: "CCCD",
};
const label = (name: string) => labels[name] ?? name.replaceAll("_", " ");
function displayValue(row: Row, column: Column) {
  const value = row[column.name];
  if (column.name === "ma_loai_sp_ap_dung") return inlineChoiceLabel(column.name, value);
  if (value === null || value === undefined) return "—";
  return inlineChoiceLabel(column.name, value);
}

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await adminFetch("/api/backend/" + path, { cache: "no-store", ...options });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const detail = body?.detail;
    throw new Error(Array.isArray(detail) ? detail.map((e: { loc?: string[]; msg: string }) => [e.loc?.join("."), e.msg].filter(Boolean).join(": ")).join("; ") : typeof detail === "string" ? detail : "Không thể tải dữ liệu.");
  }
  const filter = new URL(path, "http://local/").searchParams.get("filters");
  if (filter && Object.keys(JSON.parse(filter)).length && JSON.stringify(body?.filters) !== JSON.stringify(JSON.parse(filter))) throw new Error("Backend chưa xác nhận đúng bộ lọc. Cần cập nhật API để tránh hiển thị bản ghi không liên quan.");
  return body as T;
}

async function readDataPage(resource: string, params: URLSearchParams, options: RequestInit): Promise<Page> {
  return api<Page>("data/" + resource + "?" + params, options);
}

function orderIdFromKey(key: string | null): string | null {
  if (!key) return null;
  try {
    const values = JSON.parse(key);
    return Array.isArray(values) && values.length === 1 && typeof values[0] === "string" && values[0] ? values[0] : null;
  } catch { return null; }
}

function receiptIdFromKey(key: string | null): number | null {
  if (!key) return null;
  try {
    const values = JSON.parse(key);
    return Array.isArray(values) && values.length === 1 && typeof values[0] === "number" &&
      Number.isInteger(values[0]) && values[0] >= -(2 ** 31) && values[0] < 2 ** 31 ? values[0] : null;
  } catch { return null; }
}

export default function BackendDataView(props: { resource: string; embedded?: boolean }) {
  const params = useSearchParams();
  const key = params.get("key");
  if (props.resource === "promotions") return <PromotionWorkspace />;
  if (props.resource === "customers" && !props.embedded && key && params.get("new") !== "1") {
    return <CustomerDetail key={key} recordKey={key} editMode={params.get("edit") === "1"} />;
  }
  return <GenericBackendDataView {...props} />;
}

function GenericBackendDataView({ resource, embedded = false }: { resource: string; embedded?: boolean }) {
  const [importNotice, setImportNotice] = useState("");
  const { user, portal } = useAdminAuth();
  const router = useRouter();
  const params = useSearchParams();
  const workflowCreate = params.get("workflow") === "new" && ["orders", "receipts", "invoices"].includes(resource);
  const canCreateManualInvoice = user?.role === "NHAN_VIEN" && user.warehouse_id !== null;
  const filterQuery = params.get("filters") ?? "{}";
  let filters: ListFilterValues = {};
  try { const value = JSON.parse(filterQuery); if (value && typeof value === "object" && !Array.isArray(value)) filters = value; } catch { /* The API reports malformed filters. */ }
  const [meta, setMeta] = useState<Resource | null>(null);
  const [available, setAvailable] = useState<Resource[]>([]);
  const [result, setResult] = useState<Page | null>(null);
  const initialOrderId = resource === "orders" ? orderIdFromKey(params.get("key")) : null;
  const initialReceiptId = resource === "receipts" ? receiptIdFromKey(params.get("key")) : null;
  const initialBillingId = resource === "invoices" ? orderIdFromKey(params.get("key"))
    : resource === "payments" && receiptIdFromKey(params.get("key")) !== null ? String(receiptIdFromKey(params.get("key"))) : null;
  const billingWorkspace = ["invoices", "payments"].includes(resource) && !embedded && !workflowCreate && params.get("new") !== "1" && params.get("edit") !== "1" &&
    (!params.get("key") || initialBillingId !== null);
  const receiptWorkspace = resource === "receipts" && !embedded && !workflowCreate && params.get("new") !== "1" && params.get("edit") !== "1" &&
    (!params.get("key") || initialReceiptId !== null);
  const view: View = embedded ? { key: null, edit: false, create: false, orderId: null } : {
    key: resource === "orders" || receiptWorkspace || billingWorkspace ? null : params.get("key"), edit: resource !== "orders" && params.get("edit") === "1",
    create: params.get("new") === "1", orderId: params.get("order_id"),
  };
  const [values, setValues] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const refresh = () => { invalidateAdminCache(); setVersion(value => value + 1); };
  const [orderDetailOpen, setOrderDetailOpen] = useState(false);
  const savedOrder = useCallback((saved: Row) => {
    setResult(current => {
      if (!current || !current.data.some(row => row.ma_donhang === saved.ma_donhang)) return current;
      const keep = !filters.trang_thai || saved.trang_thai === filters.trang_thai;
      return { ...current, data: keep
        ? current.data.map(row => row.ma_donhang === saved.ma_donhang ? { ...row, ...saved } : row)
        : current.data.filter(row => row.ma_donhang !== saved.ma_donhang), total: current.total - (keep ? 0 : 1) };
    });
  }, [filters.trang_thai]);
  const savedReceipt = useCallback((saved: Row, total?: string) => {
    setResult(current => {
      if (!current || !current.data.some(row => row.ma_phieu_nhap === saved.ma_phieu_nhap)) return current;
      const keep = !filters.trang_thai || saved.trang_thai === filters.trang_thai;
      const previous = current.data.find(row => row.ma_phieu_nhap === saved.ma_phieu_nhap)!;
      const merged = { ...previous, ...saved };
      const receiptTotals = total === undefined ? current.receipt_totals : { ...current.receipt_totals, [String(saved.ma_phieu_nhap)]: total };
      if (keep && sameAdminData(previous, merged) && sameAdminData(current.receipt_totals, receiptTotals)) return current;
      return { ...current, data: keep ? current.data.map(row => row.ma_phieu_nhap === saved.ma_phieu_nhap ? merged : row)
        : current.data.filter(row => row.ma_phieu_nhap !== saved.ma_phieu_nhap), total: current.total - (keep ? 0 : 1), receipt_totals: receiptTotals };
    });
  }, [filters.trang_thai]);
  const savedBilling = useCallback((saved: Row) => {
    const field = resource === "invoices" ? "ma_hoadon" : "ma_thanh_toan";
    setResult(current => {
      if (!current) return current;
      const previous = current.data.find(row => row[field] === saved[field]);
      if (!previous) return current;
      const merged = { ...previous, ...saved };
      const keep = !filters.trang_thai || String(saved.trang_thai) === filters.trang_thai;
      if (keep && sameAdminData(previous, merged)) return current;
      return { ...current, data: keep ? current.data.map(row => row[field] === saved[field] ? merged : row)
        : current.data.filter(row => row[field] !== saved[field]), total: current.total - (keep ? 0 : 1) };
    });
  }, [resource, filters.trang_thai]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [inlineRowEditing, setInlineEditing] = useState(false);
  const [customerStatusSaving, setCustomerStatusSaving] = useState(false);
  const customerMutationSaving = useCallback((value: boolean) => {
    setCustomerStatusSaving(value);
    if (value) setNotice("");
  }, []);
  const inlineEditing = inlineRowEditing || customerStatusSaving;
  const savedCustomerStatus = useCallback((customerId: string, account: CustomerLinkedAccount) => {
    setResult(current => current && ({ ...current, customer_accounts: { ...current.customer_accounts, [customerId]: account } }));
  }, []);
  const draftPath = resource === "receipts" && meta?.draft_update_path === `/api/admin/warehouse-drafts/${resource}` ? meta.draft_update_path : null;
  const canEditRow = (row: Row) => (!draftPath || row.trang_thai === "NHAP") && (resource !== "customers" || !row.luu_tru_luc) && (resource !== "employees" || row.loai_nhan_vien === "NHAN_VIEN");
  const canUpdate = Boolean(meta?.writable || draftPath);
  const inlineEnabled = ["customers", "warehouses", "products", "categories", "suppliers", "employees", "promotions", "vouchers", "receipts"].includes(resource) && canUpdate;
  const savedInline = useCallback((row: Row) => {
    setResult(current => current && ({ ...current, data: current.data.map(item =>
      dataRowKey(item, meta?.keys ?? []) === dataRowKey(row, meta?.keys ?? []) ? row : item) }));
  }, [meta?.keys]);
  const savedCustomerArchive = useCallback((saved: CustomerDetailData) => {
    setResult(current => {
      if (!current) return current;
      const archived = Boolean(saved.profile.luu_tru_luc), mode = filters.luu_tru_luc ?? "ACTIVE";
      const keep = mode === "ALL" || archived === (mode === "ARCHIVED");
      const present = current.data.some(row => row.ma_kh === saved.profile.ma_kh);
      return { ...current, data: keep ? current.data.map(row => row.ma_kh === saved.profile.ma_kh ? { ...saved.profile } : row)
        : current.data.filter(row => row.ma_kh !== saved.profile.ma_kh), total: current.total - (!keep && present ? 1 : 0),
        customer_accounts: { ...current.customer_accounts, [saved.profile.ma_kh]: saved.account ? { ma_tk: saved.account.ma_tk, trang_thai: saved.account.trang_thai as 0 | 1 | 2 } : null } };
    });
    setNotice(saved.profile.luu_tru_luc ? "Đã xóa khách hàng; đơn hàng và hóa đơn vẫn được giữ." : "Đã khôi phục hồ sơ. Tài khoản vẫn bị ẩn cho đến khi Admin bật lại.");
  }, [filters.luu_tru_luc]);
  const galleryEditor = useRef<GalleryEditorHandle | null>(null);
  const [galleryDirty, setGalleryDirty] = useState(false);
  const [galleryReady, setGalleryReady] = useState(false);
  const bannerEditor = useRef<BannerEditorHandle | null>(null);
  const [bannerDirty, setBannerDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const saveController = useRef<AbortController | null>(null);
  const reuseSavedRoute = useRef<string | null>(null);
  const persistedKey = useRef<string | null>(null);
  const routeIdentity = JSON.stringify([resource, embedded, view.key, view.edit, view.create, view.orderId, filterQuery]);
  const warehouseCustomerSearch = portal === "staff" && resource === "customers" && !view.key && !view.create;
  useEffect(() => () => { saveController.current?.abort(); }, []);

  useEffect(() => {
    if (!warehouseCustomerSearch || inlineEditing) return;
    const next = query.trim();
    if (next === search) return;
    const timer = setTimeout(() => { setSearch(next); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [warehouseCustomerSearch, inlineEditing, query, search]);

  const pollError = useAdminPolling(JSON.stringify([routeIdentity, page, search, version]),
    !loading && !error && Boolean(result) && !view.edit && !view.create && !inlineEditing && !saving && !uploading && !dirty.length && !galleryDirty && !orderDetailOpen,
    async (signal, canApply) => {
      const params = new URLSearchParams({ page: String(view.key ? 1 : page), page_size: "20", q: view.key ? "" : search });
      params.set("filters", filterQuery);
      if (view.key) params.set("key", view.key);
      if (view.orderId) params.set("order_id", view.orderId);
      const data = await readDataPage(resource, params, { signal, cache: "no-cache" });
      if (view.orderId && (data.order_id !== view.orderId || data.data.some(row => row.ma_donhang !== view.orderId))) {
        throw new Error("API chưa lọc đúng đơn hàng.");
      }
      if (view.key && !data.data.length) throw new Error("Bản ghi không còn tồn tại. Hãy làm mới.");
      if (canApply()) setResult(current => sameAdminData(current, data) ? current : data);
    });

  useEffect(() => {
    if (reuseSavedRoute.current === routeIdentity) return;
    persistedKey.current = null;
    saveController.current?.abort(); saveController.current = null;
    setSaving(false); setUploading(false);
    setPage(1); setQuery(""); setSearch("");
    setGalleryDirty(false); setGalleryReady(false); setBannerDirty(false); setSaveError("");
  }, [routeIdentity]);

  useEffect(() => {
    // A newly created product already has its authoritative row. Changing only
    // its canonical edit URL must not refetch metadata or remount the form.
    if (reuseSavedRoute.current === routeIdentity) { reuseSavedRoute.current = null; return; }
    reuseSavedRoute.current = null;
    const controller = new AbortController();
    setLoading(true); setError(""); setDirty([]); setNotice("");
    // Keep warehouse customer results mounted during a debounced search so
    // the input retains focus and staff can continue typing.
    if (!warehouseCustomerSearch) { setMeta(null); setResult(null); }
    // The list query depends only on the URL, so start it together with the metadata read
    // instead of after it. Its result is used only once metadata confirms access.
    const listParams = new URLSearchParams({ page: String(view.key ? 1 : page), page_size: "20", q: view.key ? "" : search });
    if (view.key) listParams.set("key", view.key);
    if (view.orderId) listParams.set("order_id", view.orderId);
    listParams.set("filters", filterQuery);
    const listRead = view.create ? null : readDataPage(resource, listParams, { signal: controller.signal,
      cache: resource === "invoices" && !view.key ? "reload" : "no-store" });
    listRead?.catch(() => { /* Reported below once metadata allows the list. */ });
    (async () => {
      const resources = await api<Resource[]>("data/resources", { signal: controller.signal });
      if (controller.signal.aborted) return;
      setAvailable(resources);
      const metadata = resources.find(item => item.name === resource);
      if (!metadata) throw new Error("Bạn không có quyền xem bảng này.");
      setMeta(metadata);
      if (view.create) {
        if (!metadata.writable) throw new Error("Bảng này chưa hỗ trợ tạo trực tiếp.");
        const defaults = Object.fromEntries(metadata.columns.filter(c => !c.generated).map(c => [c.name, String(c.default ?? "")]));
        // A voucher created from a promotion's related card starts in that promotion.
        const promotion = filters.ma_ctkm;
        if (resource === "vouchers" && promotion != null && /^-?\d+$/.test(String(promotion)) && Number.isSafeInteger(Number(promotion))) defaults.ma_ctkm = String(promotion);
        setValues(defaults);
        return;
      }
      const data = await listRead!;
      // Old deployments ignore unknown query params. Do not display unrelated
      // records as if the backend had filtered them to the selected order.
      if (view.orderId && (data.order_id !== view.orderId || data.data.some(row => row.ma_donhang !== view.orderId))) {
        throw new Error("API chưa lọc đúng đơn hàng. Cần cập nhật backend hỗ trợ order_id.");
      }
      if (view.key && !data.data.length) throw new Error("Không tìm thấy bản ghi.");
      if (controller.signal.aborted) return;
      setResult(data);
      setValues(Object.fromEntries(Object.entries(data.data[0] ?? {}).map(([key, value]) => [key, value === null ? "" : String(value)])));
    })().catch((err: Error) => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [routeIdentity, page, search, version, warehouseCustomerSearch]);

  const href = (row?: Row, edit = false) => dataHref(resource, { orderId: view.orderId,
    key: row && meta ? JSON.stringify(meta.keys.map(key => row[key])) : null, edit });
  const change = (name: string, value: string) => { setNotice(""); setValues(current => ({ ...current, [name]: value })); setDirty(current => current.includes(name) ? current : [...current, name]); };
  const formColumns = meta?.columns.filter(c => !c.generated && !c.system && (view.create || !c.immutable) && (!draftPath || meta.draft_update_fields?.includes(c.name)) && !(resource === "products" && c.name === "duong_dan_anh")) ?? [];
  const detailMode = Boolean(view.key && !view.edit && !view.create);
  const listColumns = listDataColumns(resource, meta?.columns ?? []);
  const relatedHref = (target: string) => {
    const parent = ({ receipts: "ma_phieu_nhap", transfers: "ma_phieu_chuyen", promotions: "ma_ctkm", vouchers: "ma_voucher", subcategories: target === "categories" ? "ma_loai_sp" : "ma_loai_sp_con" } as Record<string, string>)[resource];
    return dataHref(target, { filters: parent && result?.data[0] ? { [parent]: result.data[0][parent] } : undefined });
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!meta || saving) return;
    const controller = new AbortController();
    saveController.current = controller;
    setSaving(true); setSaveError(""); setNotice("");
    let productSaved = false;
    try {
      if (resource === "products" && (!galleryReady || !galleryEditor.current)) throw new Error("Gallery chưa sẵn sàng. Hãy tải lại ảnh trước khi lưu.");
      const recordKey = resource === "products" ? persistedKey.current ?? view.key : view.key;
      const creating = view.create && !recordKey;
      const data: Record<string, string | number | null> = {};
      for (const column of formColumns) {
        if (!creating && (!dirty.includes(column.name) || column.immutable)) continue;
        const value = values[column.name] ?? "";
        if (value === "") { if (!column.required) data[column.name] = null; continue; }
        data[column.name] = column.type === "int" ? Number(value) : column.type === "datetime" ? new Date(value).toISOString() : value;
      }
      if (resource === "accounts" && values.password) data.password = values.password;
      if (resource === "promotions" && bannerDirty) {
        if (!bannerEditor.current) throw new Error("Banner chưa sẵn sàng. Hãy thử lại.");
        setUploading(true);
        data.ma_media_banner = await bannerEditor.current.prepare(controller.signal);
        if (controller.signal.aborted) return;
      }
      if (!Object.keys(data).length && !galleryDirty) throw new Error("Chưa có thay đổi.");
      const saved = Object.keys(data).length ? await api<{ data: Row[] }>((draftPath ? draftPath.slice(5) : "data/" + resource) + (recordKey ? "?key=" + encodeURIComponent(recordKey) : ""), {
        method: creating ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal: controller.signal,
      }) : { data: result?.data ?? [] };
      if (!saved.data.length) throw new Error("Backend chưa trả về dữ liệu đã lưu.");
      if (controller.signal.aborted) return;
      if (resource === "products") {
        const row = saved.data[0];
        const key = JSON.stringify(meta.keys.map(name => row[name]));
        persistedKey.current = key;
        productSaved = true;
        setResult({ data: [row], total: 1, page: 1, page_size: 20 });
        setValues(Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value === null ? "" : String(value)])));
        setDirty([]);
        // The product may already be committed if gallery upload fails. Retain
        // its key above so retry updates this product rather than creating two.
        if (galleryDirty) {
          setUploading(true);
          const gallery = await galleryEditor.current!.save(String(row.ma_sp), controller.signal);
          if (controller.signal.aborted) return;
          const updated = { ...row, duong_dan_anh: gallery.legacy_url };
          setResult({ data: [updated], total: 1, page: 1, page_size: 20 });
          setValues(current => ({ ...current, duong_dan_anh: gallery.legacy_url ?? "" }));
        }
        setNotice(creating ? "Đã tạo sản phẩm. Bạn có thể tiếp tục chỉnh sửa." : "Đã lưu thay đổi.");
        if (view.create) {
          reuseSavedRoute.current = JSON.stringify([resource, embedded, key, true, false, view.orderId, filterQuery]);
          window.history.replaceState(null, "", dataHref(resource, { key, edit: true, orderId: view.orderId }));
        }
      } else router.push(href(saved.data[0]));
    } catch (err) { if (!controller.signal.aborted) setSaveError((productSaved && galleryDirty ? "Thông tin sản phẩm đã lưu; gallery chưa được xác nhận. " : "") + (err instanceof Error ? err.message : "Không lưu được dữ liệu.")); }
    finally { if (!controller.signal.aborted) { setSaving(false); setUploading(false); } }
  }

  return <section className="live-data">
    {pollError && <p className="live-error" role="alert">Tự cập nhật tạm lỗi; đang hiển thị dữ liệu lần tải trước. {pollError}</p>}
    {(view.key || view.create || view.orderId || workflowCreate) && <div className="live-page-actions">
      <button type="button" disabled={inlineEditing || saving} onClick={() => window.history.length > 1 ? router.back() : router.push(href())}>← Quay lại</button>
      {detailMode && !loading && !error && canUpdate && result?.data[0] && canEditRow(result.data[0]) && <Link className="live-primary" href={href(result.data[0], true)}>Chỉnh sửa</Link>}
    </div>}
    {!detailMode && <div className={embedded ? "live-section-heading" : "admin-sr-only"}><h2>{embedded ? "Danh sách đơn hàng" : meta?.title ?? "Đang tải…"}</h2>{embedded && <Link href={dataHref("orders")}>Xem tất cả đơn hàng →</Link>}</div>}
    {error && <p className="live-error" role="alert">{error} <button onClick={refresh}>Thử lại</button></p>}
    {loading && !(warehouseCustomerSearch && meta && result) ? <p role="status">Đang tải dữ liệu…</p> : meta && !error && <>
      {resource === "vouchers" && meta.columns.some(column => column.name === "doi_tuong_ap_dung") &&
        ((view.create && meta.writable) || (view.edit && canUpdate)) ? <PromotionRuleForm key={routeIdentity}
          voucherId={view.key && result?.data[0] ? Number(result.data[0].ma_voucher) : undefined}
          promotionId={filters.ma_ctkm ? Number(filters.ma_ctkm) : undefined} onSaved={row => router.push(href(row))} />
      : workflowCreate ? resource === "invoices"
        ? canCreateManualInvoice ? <ManualInvoiceCreator onCreated={refresh} />
          : <p className="live-error" role="alert">Chỉ nhân viên kho được phân công mới lập hóa đơn thủ công.</p>
        : <OperationPanel resource={resource} create onChanged={refresh} onEditingChange={setInlineEditing} /> : ((view.create && meta.writable || view.edit && canUpdate && result?.data[0] && canEditRow(result.data[0]))) ? <form className="live-form" onSubmit={save}>
        {saveError && <p className="live-error image-save-error" role="alert">{saveError}</p>}
        <fieldset disabled={saving} className="live-form-fields">
        {resource === "products" && <ProductGalleryEditor ref={galleryEditor} productId={result?.data[0]?.ma_sp ? String(result.data[0].ma_sp) : undefined}
          disabled={saving} onDirty={setGalleryDirty} onReady={setGalleryReady} />}
        {resource === "promotions" && !formColumns.some(column => column.name === "ma_media_banner") && <p className="live-note image-save-error">Cần deploy backend mới để hỗ trợ banner khuyến mãi.</p>}
        {formColumns.map(column => resource === "promotions" && column.name === "ma_media_banner" ? <PromotionBannerEditor key={`${routeIdentity}:banner`} ref={bannerEditor}
          value={values.ma_media_banner ?? ""} disabled={saving} onChange={id => change("ma_media_banner", id)} onDirty={setBannerDirty} /> : <label key={column.name}>{label(column.name)}{column.required && " *"}
          {column.name === "trang_thai" && column.type === "int" ? <select value={values[column.name] ?? ""} required={column.required} onChange={e => change(column.name, e.target.value)}>
            <option value="">Chọn trạng thái</option>{[1, 2, 0].map(value => <option key={value} value={value}>{inlineStatusLabels[value]}</option>)}
          </select> : column.choices ? <select value={values[column.name] ?? ""} required={column.required} onChange={e => change(column.name, e.target.value)}><option value="">{column.name === "ma_loai_sp_ap_dung" ? "Tất cả sản phẩm" : "Chọn…"}</option>{column.choices.map(choice => <option key={choice} value={choice}>{inlineChoiceLabel(column.name, choice)}</option>)}</select>
          : references[column.name] && !meta.keys.includes(column.name) && !(resource === "products" && column.name === "sku") ? <ReferenceInput field={column.name} label={`Chọn ${label(column.name).toLowerCase()}`} required={column.required} value={values[column.name] ?? ""} onChange={value => change(column.name, value)} filters={column.name === "ma_loai_sp_con" && values.ma_loai_sp ? { ma_loai_sp: values.ma_loai_sp } : undefined} />
          : column.type === "text" ? <textarea rows={4} required={column.required} value={values[column.name] ?? ""} onChange={e => change(column.name, e.target.value)} />
          : <input required={column.required} type={column.type === "int" ? "number" : column.type === "date" ? "date" : column.type === "datetime" ? "datetime-local" : column.name === "duong_dan_anh" ? "url" : "text"} step={column.type === "int" ? "1" : undefined} value={column.type === "datetime" && values[column.name] ? new Date(values[column.name]).toLocaleString("sv-SE").replace(" ", "T").slice(0, 16) : values[column.name] ?? ""} onChange={e => change(column.name, e.target.value)} />}
        </label>)}
        {resource === "accounts" && <label>{view.create ? "Mật khẩu *" : "Mật khẩu mới (để trống nếu giữ nguyên)"}<input type="password" autoComplete="new-password" minLength={10} maxLength={128} required={view.create} value={values.password ?? ""} onChange={e => change("password", e.target.value)} /></label>}
        </fieldset>
        {notice && <p className="live-note image-save-error" role="status">{notice} {result?.data[0] && <Link prefetch={false} href={href(result.data[0])}>Xem chi tiết</Link>}</p>}
        <div className="live-form-actions"><button className="live-primary" disabled={saving || (resource === "products" && (!galleryReady || ((!view.create || persistedKey.current !== null) && !galleryDirty && !dirty.length)))}>{uploading ? "Đang lưu ảnh…" : saving ? "Đang lưu…" : "Lưu dữ liệu"}</button>{!saving && <Link href={dataHref(resource, { key: persistedKey.current ?? view.key, orderId: view.orderId })}>Hủy</Link>}</div>
      </form> : view.key && result?.data[0] ? <>
        {["receipts", "inventory"].includes(resource) && <OperationPanel key={`${resource}:${view.key}`} resource={resource} row={result.data[0]}
          onChanged={refresh} onEditingChange={setInlineEditing} />}
        {resource === "promotions" && <PromotionBannerPreview mediaId={String(result.data[0].ma_media_banner ?? "")} name={String(result.data[0].ten_chuong_trinh ?? "")} />}
        {resource === "vouchers" && meta.columns.some(column => column.name === "doi_tuong_ap_dung") && <PromotionRuleDetails voucherId={Number(result.data[0].ma_voucher)} />}
        <div className={resource === "products" ? "product-detail-layout" : undefined}>
        {resource === "products" && <ProductGalleryPreview key={String(result.data[0].ma_sp)} productId={String(result.data[0].ma_sp)}
          legacyUrl={String(result.data[0].duong_dan_anh ?? "")} name={String(result.data[0].ten_sp ?? "")} />}
        {resource === "invoices" ? <InvoiceDetail row={result.data[0]} columns={meta.columns} label={label} />
        : resource === "categories" ? <CategoryDetail row={result.data[0]} columns={meta.columns} label={label}
          related={available.filter(item => ["subcategories", "products"].includes(item.name))} />
        : <div className="live-form">{meta.columns.filter(column => !(resource === "promotions" && column.name === "ma_media_banner")).map(column => <div className="live-field" key={column.name}><strong>{label(column.name)}</strong>{displayValue(result.data[0], column)}</div>)}</div>}
        </div>
        {resource === "products" && available.some(item => item.name === "inventory") && <ProductStock
          key={`stock:${String(result.data[0].sku ?? "")}`} sku={String(result.data[0].sku ?? "")} unit={String(result.data[0].don_vi ?? "")} />}
        {resource === "products" && ["receipt-lines", "receipts", "suppliers"].every(name => available.some(item => item.name === name)) &&
          <ProductSuppliers key={`suppliers:${String(result.data[0].sku ?? "")}`} sku={String(result.data[0].sku ?? "")} />}
        {resource === "inventory" && <StockHistory sku={String(result.data[0].sku)} />}
        {resource === "receipts" && <DocumentActions kind="receipt" id={String(result.data[0].ma_phieu_nhap)} />}
        {resource === "transfers" && <DocumentActions kind="transfer" id={String(result.data[0].ma_phieu_chuyen)} />}
        {resource === "promotions" && available.some(item => item.name === "vouchers") && <PromotionVouchers key={`vouchers:${result.data[0].ma_ctkm}`} promotionId={Number(result.data[0].ma_ctkm)} writable={Boolean(available.find(item => item.name === "vouchers")?.writable)} />}
        {!["orders", "invoices", "categories", "promotions"].includes(resource) && <nav className="live-tools" aria-label="Bảng liên quan">{available.filter(item => ({ receipts: ["receipt-lines"], transfers: ["transfer-lines"], vouchers: ["voucher-uses"], subcategories: ["categories", "products"] } as Record<string, string[]>)[resource]?.includes(item.name)).map(item => <Link key={item.name} href={relatedHref(item.name)}>{item.title}</Link>)}</nav>}
      </> : <>
        {resource === "customers" && notice && <p className="live-note" role="status">{notice}</p>}
        {["invoices", "payments"].includes(resource) && <nav className="live-tools" aria-label="Hóa đơn và thanh toán"><Link href={dataHref("invoices")}>Hóa đơn</Link><Link href={dataHref("payments")}>Giao dịch thanh toán</Link></nav>}
        <form className="live-tools" onSubmit={e => { e.preventDefault(); if (!inlineEditing) { setSearch(query.trim()); setPage(1); } }}><fieldset className="live-form-fields" disabled={inlineEditing}><input type="search" autoComplete="off" className="live-search" aria-label="Tìm kiếm" value={query} onChange={e => setQuery(e.target.value)} placeholder={resource === "customers" ? "Tìm mã, tên, số điện thoại hoặc địa chỉ…" : "Tìm mã, tên hoặc SKU…"} /><button>Tìm kiếm</button><button type="button" onClick={refresh}>Làm mới</button></fieldset>{["orders", "receipts"].includes(resource) || resource === "invoices" && canCreateManualInvoice ? <Link className="live-primary" href={`/data/${resource}?workflow=new`}>{resource === "orders" ? "+ Tạo đơn tại quầy" : resource === "receipts" ? "+ Lập phiếu nhập" : "+ Lập hóa đơn thủ công"}</Link> : meta.writable && <Link className="live-primary" href={dataHref(resource, { orderId: view.orderId, create: true })}>+ Thêm {meta.title.toLowerCase()}</Link>}</form>
        <ListFilters columns={meta.columns} values={filters} label={label} disabled={inlineEditing} onChange={next => { setPage(1); router.replace(dataHref(resource, { orderId: view.orderId, filters: next })); }} />
        <ExcelDataTools key={`excel:${resource}`} resource={resource} title={meta.title} columns={meta.columns} keys={meta.keys} writable={meta.writable}
          query={search} filters={filters} orderId={view.orderId} disabled={inlineEditing} onSaved={count => { setImportNotice(`Đã nhập ${count} dòng từ Excel.`); refresh(); }} onEditingChange={setInlineEditing} />
        {importNotice && <p className="live-note" role="status">{importNotice}</p>}
        {resource === "customers" && <div className="live-tools"><label>Hồ sơ khách hàng <select aria-label="Lọc hồ sơ khách hàng"
          value={filters.luu_tru_luc ?? "ACTIVE"} disabled={inlineEditing} onChange={event => {
            setPage(1); router.replace(dataHref(resource, { filters: { ...filters, luu_tru_luc: event.target.value } }));
          }}><option value="ACTIVE">Đang sử dụng</option><option value="ARCHIVED">Đã xóa</option><option value="ALL">Tất cả</option></select></label></div>}
        {resource === "inventory" && <StockHistory />}
        {draftPath && <p className="inline-data-help">Nhấp đúp để sửa phiếu nháp. Phiếu đã xử lý chỉ xem thông tin; trạng thái được cập nhật qua nghiệp vụ kho.</p>}
        {resource === "orders" ? <OrderData rows={result?.data ?? []} columns={meta.columns} keys={meta.keys} version={version} label={label}
          related={available.filter(item => orderChildren.includes(item.name))} onRowChanged={savedOrder} onDetailOpenChange={setOrderDetailOpen} initialOrderId={initialOrderId}
          onDismissInitial={() => router.replace(dataHref("orders", { filters }))} summaries={result?.order_summaries} />
        : receiptWorkspace ? <ReceiptData rows={result?.data ?? []} version={version} initialReceiptId={initialReceiptId}
          totals={result?.receipt_totals}
          onRowChanged={savedReceipt} onEditingChange={setInlineEditing}
          onDismissInitial={() => router.replace(dataHref("receipts", { filters }))} />
        : billingWorkspace ? <BillingWorkspace key={resource} resource={resource as "invoices" | "payments"} rows={result?.data ?? []}
          invoiceColumns={available.find(item => item.name === "invoices")?.columns ?? []} version={version} initialId={initialBillingId}
          label={label} onRowChanged={savedBilling} onDismissInitial={() => router.replace(dataHref(resource, { orderId: view.orderId, filters }))} />
        : inlineEnabled ? <InlineDataTable resource={resource} rows={result?.data ?? []} columns={listColumns} keys={meta.keys}
          quickEditFields={resource === "products" ? ["ten_sp", "thuong_hieu", "gia_ban_hien_tai", "don_vi", "bao_hanh_thang", "trang_thai"] : undefined}
          editableFields={draftPath ? meta.draft_update_fields ?? [] : undefined}
          writePath={draftPath ? "/api/backend/" + draftPath.slice(5) : undefined} canEditRow={canEditRow}
          externalBusy={customerStatusSaving}
          extraColumns={resource === "customers" ? [{ key: "customer-age", title: "Tuổi", render: row => customerAge(row.ngay_sinh as string | null) ?? "Chưa có thông tin" },
            { key: "customer-profile-status", title: "Hồ sơ", render: row => row.luu_tru_luc ? "Đã xóa" : "Đang sử dụng" },
            { key: "customer-account-status", title: "Trạng thái tài khoản", render: (row, blocked) =>
            <CustomerStatusCell customerId={String(row.ma_kh)} customerName={String(row.ten_kh ?? row.ma_kh)}
              account={result?.customer_accounts?.[String(row.ma_kh)]} disabled={blocked}
              onSaved={savedCustomerStatus} onSavingChange={customerMutationSaving} /> }] : undefined}
          rowActions={resource === "customers" ? (row, blocked) => <CustomerArchiveButton customerId={String(row.ma_kh)} archived={Boolean(row.luu_tru_luc)}
            disabled={blocked} onSaved={savedCustomerArchive} onSavingChange={customerMutationSaving} /> : undefined}
          label={label} href={href} onSaved={savedInline} onEditingChange={setInlineEditing} />
        : <ScrollableTable topRail={resource !== "invoices"}><table><thead><tr>{listColumns.map(column => <th key={column.name}>{label(column.name)}</th>)}<th>Thao tác</th></tr></thead><tbody>{result?.data.map(row => <tr key={JSON.stringify(meta.keys.map(key => row[key]))}>{listColumns.map(column => {
          const value = displayValue(row, column);
          const content = meta.keys.includes(column.name) ? <Link href={href(row)}>{value}</Link> : value;
          const compact = resource === "invoices" && ["ma_hoadon", "ma_donhang", "nguoi_lap"].includes(column.name);
          return <td key={column.name}>{compact ? <span className="live-compact-id" title={String(row[column.name] ?? "—")}>{content}</span> : content}</td>;
        })}<td><Link href={href(row)}>Chi tiết</Link>{meta.writable && <> · <Link href={href(row, true)}>Sửa</Link></>}</td></tr>)}</tbody></table>{!result?.data.length && <p className="live-note">Chưa có dữ liệu phù hợp.</p>}</ScrollableTable>}
        <div className="live-tools"><span>{result?.total ?? 0} kết quả · Trang {page}</span><button disabled={inlineEditing || page <= 1} onClick={() => setPage(p => p - 1)}>Trước</button><button disabled={inlineEditing || page * 20 >= (result?.total ?? 0)} onClick={() => setPage(p => p + 1)}>Sau</button></div>
      </>}
    </>}
  </section>;
}
