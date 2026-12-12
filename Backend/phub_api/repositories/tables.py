import re
from postgrest.exceptions import APIError

from phub_api.models.resources import CUSTOMER_CHILDREN, EMPLOYEE_LOOKUP_FIELDS, RESOURCES, public_columns
from phub_api.models.user import User
from phub_api.repositories.search import search as basic_search


# Staff order list: product lines and people names in the same read, so the table needs no
# per-order or name lookups. Embedded through the existing foreign keys.
ORDER_SUMMARY_EMBEDS = ("summary_lines:CT_DON_HANG(sku,ten_sp_luc_ban,so_luong,thanh_tien::text)",
                        "summary_customer:ma_kh(ten_kh)", "summary_employee:ma_nhan_vien(ho_ten)")
ORDER_SUMMARY_FALLBACK_CODES = {"PGRST100", "PGRST200", "PGRST201", "42703", "42883"}


def wants_order_summary(name: str, user: User, keys) -> bool:
    return name == "orders" and keys is None and user.role in {"ADMIN", "NHAN_VIEN"}


def selected_columns(name: str, user: User, include_buyer_email: bool = True, order_summary: bool = False) -> str:
    if user.role == "NHAN_VIEN" and name == "employees":
        return ",".join(EMPLOYEE_LOOKUP_FIELDS)
    if user.role == "ADMIN" and name == "warehouses":
        return "ma_kho,ten_kho,trang_thai"
    parts = [c["name"] + ("::text" if c["type"].startswith("decimal") else "") for c in public_columns(name)
             if include_buyer_email or name not in {"orders", "invoices"} or c["name"] != "email_nguoi_mua"]
    if name == "customers" and user.role == "NHAN_VIEN":
        parts.append("linked_account:TAI_KHOAN(ma_tk,trang_thai)")
    if name == "voucher-uses" and user.role == "NHAN_VIEN":
        parts.append("voucher_ref:VOUCHER(ma_code)")
    if order_summary:
        parts.extend(ORDER_SUMMARY_EMBEDS)
    if user.role == "KHACH_HANG" and name in CUSTOMER_CHILDREN:
        parts.append("scope:DON_HANG!inner(ma_kh)")
    if user.role == "NHAN_VIEN" and name == "receipt-lines":
        parts.append("scope:PHIEU_NHAP!inner(ma_kho)")
    if user.role == "NHAN_VIEN" and name == "transfer-lines":
        parts.append("scope:PHIEU_CHUYEN_KHO!inner(ma_kho_xuat,ma_kho_nhan)")
    return ",".join(parts)


def scoped_query(name: str, user: User, db, search: str | None = None, include_buyer_email: bool = True, order_summary: bool = False):
    query = db.table(RESOURCES[name].table).select(selected_columns(name, user, include_buyer_email, order_summary), count="exact")
    if user.role == "KHACH_HANG":
        query = query.eq("scope.ma_kh" if name in CUSTOMER_CHILDREN else "ma_kh", user.customer_id)
    # Staff reads span all warehouses; account/role administration stays separate.
    if search:
        query = query.or_(search)
    return query


def apply_keys(query, name: str, values: list):
    for field, value in zip(RESOURCES[name].keys, values):
        query = query.eq(field, value)
    return query


def clean(rows: list[dict]) -> list[dict]:
    return [{key: value for key, value in row.items() if key not in {"scope", "mat_khau", "mat_khau_hash", "phien_ban_mat_khau"}} for row in rows]


class TablesRepository:
    def __init__(self, client):
        self.client = client

    def receipt_lines_page(self, receipt_ids, offset, limit):
        # IDs come only from the authorized header page, never from an unscoped scan.
        return (self.client.table("CT_PHIEU_NHAP")
                .select("ma_phieu_nhap,sku,so_luong_nhap,gia_nhap::text", count="exact")
                .in_("ma_phieu_nhap", receipt_ids).order("ma_phieu_nhap").order("sku")
                .range(offset, offset + limit - 1).execute())

    def search(self, name, user, keyword="", page=1, page_size=20, keys=None, order_id=None, filters=None):
        """Tìm dữ liệu bảng theo từ khóa, bộ lọc và quyền của user; thực thi và trả kết quả phân trang."""
        keyword = keyword.strip()

        def build_query(include_email, summary):
            # 1. Chọn bảng/cột và giới hạn dữ liệu theo quyền của user.
            query = scoped_query(name, user, self.client, include_buyer_email=include_email, order_summary=summary)

            # 2. Tìm kiếm cơ bản + quy tắc riêng của nhà cung cấp/voucher.
            extra_conditions, within = self._advanced_search_options(name, keyword, filters)
            query = basic_search(
                query, keyword, self._searchable_fields(name, user, include_email),
                extra_conditions=extra_conditions, within=within,
            )

            # 3. Giữ bộ lọc, thứ tự và phân trang của danh sách hiện tại.
            query = self._apply_list_filters(query, name, keys, order_id, filters)
            query = self._sort_list_query(query, name)
            offset = (page - 1) * page_size
            return query.range(offset, offset + page_size - 1)

        def execute_search(summary):
            return self._read_compatible(name, lambda include_email: build_query(include_email, summary))

        # 4. Thực thi truy vấn; giữ đường dự phòng khi database thiếu cột hoặc liên kết tóm tắt.
        if not wants_order_summary(name, user, keys):
            return execute_search(False)
        try:
            return execute_search(True)
        except APIError as error:
            # The summary is a convenience: if the database cannot serve the embeds,
            # keep the order list working without them (the UI falls back to lookups).
            if error.code not in ORDER_SUMMARY_FALLBACK_CODES:
                raise
            return execute_search(False)

    def _read_compatible(self, name, query):
        try:
            return query(True).execute()
        except APIError as error:
            # Keep historical order/invoice reads available before their
            # additive buyer-email migrations. Writes never use this fallback.
            if name not in {"orders", "invoices"} or error.code != "42703" or "email_nguoi_mua" not in str(error.message):
                raise
            result = query(False).execute()
            for row in result.data:
                row.setdefault("email_nguoi_mua", None)
            return result

    def _advanced_search_options(self, name, keyword, filters):
        extra_conditions = []
        # Mã nhà cung cấp là số nguyên: bổ sung tìm chính xác theo mã.
        if name == "suppliers" and re.fullmatch(r"-?[0-9]{1,11}", keyword):
            supplier_id = int(keyword)
            if -(2**31) <= supplier_id < 2**31:
                extra_conditions.append(f"ma_ncc.eq.{supplier_id}")

        within = None
        promotion_scope = next((value for _, operator, value in filters or [] if operator == "promotion_scope"), None)
        if name == "vouchers" and promotion_scope == "SAN_PHAM":
            within = "pham_vi_san_pham.eq.SAN_PHAM,ma_loai_sp_ap_dung.not.is.null"
        return extra_conditions, within

    def _searchable_fields(self, name, user, include_email):
        """Chỉ chọn tên cột được phép tìm kiếm, không tạo hoặc thực thi truy vấn."""
        fields = []
        for column in public_columns(name):
            field = column["name"]
            if column["type"] != "varchar":
                continue
            if name == "employees" and user.role == "NHAN_VIEN" and field not in EMPLOYEE_LOOKUP_FIELDS:
                continue
            if not include_email and name in {"orders", "invoices"} and field == "email_nguoi_mua":
                continue
            fields.append(field)
        return fields

    def _apply_list_filters(self, query, name, keys, order_id, filters):
        if order_id is not None:
            query = query.eq("ma_donhang", order_id)
        if keys is not None:
            query = apply_keys(query, name, keys)
        if name == "customers" and keys is None and not any(operator == "archive" for _, operator, _ in filters or []):
            query = query.is_("luu_tru_luc", "null")
        for field, operator, value in filters or []:
            if operator == "promotion_scope":
                if value == "HOA_DON":
                    query = query.eq("pham_vi_san_pham", "THEO_LOAI").is_("ma_loai_sp_ap_dung", "null")
                elif value == "KHACH_HANG":
                    query = query.in_("doi_tuong_ap_dung", ["HANG_KHACH", "CA_NHAN"])
            elif operator == "archive":
                if value == "ACTIVE":
                    query = query.is_(field, "null")
                elif value == "ARCHIVED":
                    query = query.not_.is_(field, "null")
            else:
                query = getattr(query, operator)(field, value)
        return query

    def _sort_list_query(self, query, name):
        if name == "orders":
            # The operations screen is a live work queue: keep the newest
            # order visible on the first page instead of sorting by its ID.
            query = query.order("thoi_gian_dat", desc=True, nullsfirst=False)
            query = query.order("ma_donhang", desc=True)
        elif name == "invoices":
            query = query.order("thoi_gian_lap", desc=True, nullsfirst=False)
            query = query.order("ma_hoadon", desc=True)
        else:
            for field in RESOURCES[name].keys:
                query = query.order(field)
        return query

    def detail(self, name, user, keys):
        return self._read_compatible(name, lambda include_email: apply_keys(scoped_query(name, user, self.client, include_buyer_email=include_email), name, keys).limit(1)).data

    def insert(self, name, values):
        return self.client.table(RESOURCES[name].table).insert(values).execute().data

    def update(self, name, keys, values):
        query = apply_keys(self.client.table(RESOURCES[name].table).update(values), name, keys)
        if name == "customers":
            query = query.is_("luu_tru_luc", "null")
        if name == "employees":
            query = query.eq("loai_nhan_vien", "NHAN_VIEN")
        return query.execute().data

    def update_draft(self, name, keys, values):
        # The state guard is part of the UPDATE, closing the read/confirm/write race.
        query = self.client.table(RESOURCES[name].table).update(values).eq("trang_thai", "NHAP")
        return apply_keys(query, name, keys).execute().data
