from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, localcontext
import json
import re

from fastapi import HTTPException
from pydantic import ValidationError

from phub_api.models.resources import (
    CUSTOMER_CHILDREN,
    CUSTOMER_READ,
    EMPLOYEE_LOOKUP_FIELDS,
    ENUMS,
    RESOURCES,
    SYSTEM_FIELDS,
    public_columns,
)
from phub_api.models.user import User
from phub_api.repositories.tables import TablesRepository, clean, wants_order_summary
from phub_api.schemas.resources import payload_model
from phub_api.schemas.crm import vietnam_today
from phub_api.schemas.warehouse_drafts import DRAFT_FIELDS
from phub_api.services.warehouse_scope import require_warehouse_id
from phub_api.services.promotion_periods import validate_spending_period


def can_write(name: str, user: User) -> bool:
    required_role = "ADMIN" if name == "employees" else "NHAN_VIEN"
    return RESOURCES[name].writable and user.role == required_role and bool(user.employee_id)


def access(name: str, user: User, write: bool = False) -> None:
    readable = ((user.role == "ADMIN" and name in {"accounts", "warehouses", "employees"})
                or (user.role == "NHAN_VIEN" and bool(user.employee_id) and name != "accounts")
                or (user.role == "KHACH_HANG" and name in CUSTOMER_READ))
    if not readable or (write and not can_write(name, user)):
        raise HTTPException(403, "Bạn không có quyền thực hiện thao tác này.")


def key_values(name: str, key: str) -> list:
    try:
        values = json.loads(key)
        if not isinstance(values, list) or len(values) != len(RESOURCES[name].keys):
            raise ValueError
        for field, value in zip(RESOURCES[name].keys, values):
            kind = next(c["type"] for c in public_columns(name) if c["name"] == field)
            if kind == "int":
                if type(value) is not int or not -(2**31) <= value <= 2**31 - 1:
                    raise ValueError
            elif not isinstance(value, str) or not 1 <= len(value) <= 2000:
                raise ValueError
        return values
    except (ValueError, TypeError):
        raise HTTPException(422, "key phải là mảng JSON các khóa chính theo đúng thứ tự và kiểu dữ liệu.") from None


def read_payload(body, name: str, patch: bool) -> dict:
    try:
        model = payload_model(name, patch).model_validate(body)
    except (ValueError, ValidationError) as exc:
        if isinstance(exc, ValidationError):
            detail = [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]
        else:
            detail = "Body phải là JSON hợp lệ."
        raise HTTPException(422, detail) from None
    data = model.model_dump(mode="json", exclude_unset=patch)
    if not data:
        raise HTTPException(422, "Không có trường cần cập nhật.")
    for field, value in data.items():
        choices = ENUMS.get((name, field))
        if choices and value is not None and value not in choices:
            raise HTTPException(422, f"{field}: chọn một trong {', '.join(choices)}.")
        if field == "trang_thai" and isinstance(value, int) and value not in {0, 1, 2}:
            raise HTTPException(422, "trang_thai chỉ nhận 0, 1 hoặc 2.")
        if isinstance(value, str) and not value.strip():
            raise HTTPException(422, f"{field} không được để trống.")
    if name == "vouchers" and "ma_code" in data:
        data["ma_code"] = data["ma_code"].strip().upper()
        if len(data["ma_code"]) > 100 or re.search(r"[\x00-\x1f\x7f]", data["ma_code"]):
            raise HTTPException(422, "Mã khuyến mãi tối đa 100 ký tự và không chứa ký tự điều khiển.")
    if name == "customers" and data.get("ngay_sinh") and data["ngay_sinh"] > vietnam_today().isoformat():
        raise HTTPException(422, "Ngày sinh không được ở tương lai.")
    return data


def validate_combined(name: str, data: dict, user: User) -> None:
    if name == "customer-tiers" and not re.fullmatch(r"[A-Z0-9_]{1,30}", data["ma_hang"]):
        raise HTTPException(422, "Mã hạng gồm 1–30 chữ in hoa, số hoặc dấu gạch dưới.")
    if name == "accounts" and bool(data.get("ma_kh")) == bool(data.get("ma_nhan_vien")):
        raise HTTPException(422, "Tài khoản phải thuộc đúng một khách hàng hoặc một nhân viên.")
    if name == "employees":
        if user.role == "NHAN_VIEN" and data["loai_nhan_vien"] != "NHAN_VIEN":
            raise HTTPException(403, "Nhân viên không được cấp hoặc thay đổi quyền quản trị viên.")
        if (data["loai_nhan_vien"] == "ADMIN") != (data.get("ma_kho") is None):
            raise HTTPException(422, "ADMIN không gán kho; NHAN_VIEN phải gán một kho.")
        if data['loai_nhan_vien'] == 'NHAN_VIEN':
            require_warehouse_id(data.get('ma_kho'))
    if name == "promotions":
        try:
            valid = datetime.fromisoformat(data["ngay_ket_thuc"]) > datetime.fromisoformat(data["ngay_bat_dau"])
        except (ValueError, TypeError):
            valid = False
        if not valid:
            raise HTTPException(422, "Ngày kết thúc phải sau ngày bắt đầu và cùng kiểu múi giờ.")
    if name == "vouchers":
        percentage = data["loai_giam"] == "PHAN_TRAM"
        if float(data["gia_tri_giam"]) <= 0 or (percentage and float(data["gia_tri_giam"]) > 100):
            raise HTTPException(422, "Giá trị giảm phải dương; phần trăm không quá 100.")
        maximum = data.get("giam_toi_da")
        if maximum is not None and (not percentage or float(maximum) <= 0):
            raise HTTPException(422, "Trần giảm chỉ dùng cho voucher phần trăm và phải dương.")
        months = data.get("so_thang_xet_hang")
        if months is not None and (type(months) is not int or not 1 <= months <= 120):
            raise HTTPException(422, "Kỳ xét hạng phải từ 1 đến 120 tháng; để trống để xét toàn thời gian.")
        validate_spending_period(data)
        if data.get("pham_vi_san_pham") == "SAN_PHAM" and data.get("ma_loai_sp_ap_dung") is not None:
            raise HTTPException(422, "Chọn sản phẩm cụ thể thì không đồng thời chọn loại sản phẩm.")


def private_payload(data: dict) -> dict:
    if "password" in data:
        data["mat_khau"] = data.pop("password")
    return data


def resource_metadata(user: User):
    result = []
    for name, resource in RESOURCES.items():
        try:
            access(name, user)
        except HTTPException:
            continue
        columns = public_columns(name)
        if name == "employees" and user.role == "NHAN_VIEN":
            columns = [column for column in columns if column["name"] in EMPLOYEE_LOOKUP_FIELDS]
        result.append({"name": name, "table": resource.table, "title": resource.title, "keys": resource.keys,
                       "columns": [{**column, "choices": ENUMS.get((name, column["name"])),
                                    "immutable": column["name"] in resource.keys or (name == "products" and column["name"] == "sku") or (name == "employees" and column["name"] == "loai_nhan_vien")}
                                   | {"system": column["name"] in SYSTEM_FIELDS.get(name, set())} for column in columns],
                       "writable": can_write(name, user),
                       "draft_update_path": f"/api/admin/warehouse-drafts/{name}" if name in DRAFT_FIELDS and user.role == "NHAN_VIEN" and user.employee_id else None,
                       "draft_update_fields": DRAFT_FIELDS[name] if name in DRAFT_FIELDS and user.role == "NHAN_VIEN" and user.employee_id else None,
                       "create_schema": payload_model(name, False).model_json_schema() if can_write(name, user) else None})
    return result


def table_filters(name: str, raw: str | None):
    if not raw:
        return []
    try:
        values = json.loads(raw)
        if not isinstance(values, dict) or len(values) > 12:
            raise ValueError
        columns = {column['name']: column for column in public_columns(name)}
        result = []
        for key, value in values.items():
            if name == "vouchers" and key == "pham_vi_khuyen_mai":
                if not isinstance(value, str) or value not in {"HOA_DON", "SAN_PHAM", "KHACH_HANG"}:
                    raise ValueError
                result.append((key, "promotion_scope", value))
                continue
            if name == "customers" and key == "luu_tru_luc":
                if value not in {"ACTIVE", "ARCHIVED", "ALL"}:
                    raise ValueError
                result.append((key, "archive", value))
                continue
            if value in ('', None):
                continue
            field, _, suffix = key.partition('__')
            if field not in columns or isinstance(value, (dict, bool)):
                raise ValueError
            kind = columns[field]['type']
            if suffix == 'in' and name == 'customers' and field == 'tinh_thanh_md':
                if not isinstance(value, list) or not 1 <= len(value) <= 63 or any(
                    not isinstance(city, str) or not city.strip() or len(city) > 200 for city in value
                ):
                    raise ValueError
                aliases = {
                    'Hồ Chí Minh': ['Hồ Chí Minh', 'TP.HCM', 'TP HCM', 'TP. Hồ Chí Minh', 'Thành phố Hồ Chí Minh'],
                    'Hà Nội': ['Hà Nội', 'TP. Hà Nội', 'Thành phố Hà Nội'],
                }
                cities = [alias for city in value for alias in aliases.get(city.strip(), [city.strip()])]
                result.append((field, 'in_', list(dict.fromkeys(cities))))
                continue
            if isinstance(value, list):
                raise ValueError
            if suffix in {'gt', 'gte', 'lt', 'lte', 'eq'}:
                if not kind.startswith('decimal') and kind != 'int':
                    raise ValueError
                if not re.fullmatch(r'\d{1,16}(?:\.\d{1,2})?', str(value)):
                    raise ValueError
                number = Decimal(str(value))
                if kind == 'int' and (number != number.to_integral_value() or number > 2**31 - 1):
                    raise ValueError
                result.append((field, suffix, str(value)))
                continue
            if suffix not in {'', 'from', 'to'}:
                raise ValueError
            if suffix:
                if kind not in {'date', 'datetime', 'timestamptz'}:
                    raise ValueError
                day = date.fromisoformat(str(value))
                if suffix == 'to':
                    day += timedelta(days=1)
                value = day.isoformat() if kind == 'date' else datetime.combine(day, datetime.min.time(), timezone(timedelta(hours=7))).astimezone(timezone.utc).isoformat()
                result.append((field, 'gte' if suffix == 'from' else 'lt', value))
            else:
                if kind == 'int':
                    if not (type(value) is int or isinstance(value, str) and re.fullmatch(r'-?\d+', value)):
                        raise ValueError
                    value = int(value)
                    if not -(2**31) <= value < 2**31:
                        raise ValueError
                elif not isinstance(value, str) or len(value) > 200:
                    raise ValueError
                result.append((field, 'eq', value))
        return result
    except (ValueError, TypeError, OverflowError):
        raise HTTPException(422, 'Bộ lọc không hợp lệ. Chỉ lọc theo cột và kiểu dữ liệu được công bố.') from None


def _embedded_name(value, field):
    # Many-to-one embeds arrive as an object; tolerate a one-item list as well.
    if isinstance(value, list):
        value = value[0] if len(value) == 1 else None
    name = value.get(field) if isinstance(value, dict) else None
    return name.strip() if isinstance(name, str) and name.strip() else None


def voucher_code(row: dict) -> str | None:
    return _embedded_name(row.get("voucher_ref"), "ma_code")


def customer_accounts(rows: list[dict]) -> dict:
    accounts = {}
    for row in rows:
        linked = row.pop("linked_account", None)
        if isinstance(linked, list):
            if len(linked) > 1:
                raise HTTPException(409, "Khách hàng có nhiều tài khoản liên kết; cần đối chiếu dữ liệu.")
            linked = linked[0] if linked else None
        if linked is not None:
            if (not isinstance(linked, dict) or not isinstance(linked.get("ma_tk"), str)
                    or type(linked.get("trang_thai")) is not int or linked["trang_thai"] not in {0, 1, 2}):
                raise HTTPException(409, "Trạng thái tài khoản khách hàng không hợp lệ.")
            linked = {"ma_tk": linked["ma_tk"], "trang_thai": linked["trang_thai"]}
        accounts[row["ma_kh"]] = linked
    return accounts


def order_summary(row: dict) -> dict:
    """Pop the embedded list helpers from an order row and summarise them.

    Lines stay split by warehouse in CT_DON_HANG; only the display groups the
    same SKU and name. The total is exact decimal arithmetic over thanh_tien.
    """
    lines = row.pop("summary_lines", None)
    customer = row.pop("summary_customer", None)
    employee = row.pop("summary_employee", None)
    items: dict[tuple, dict] = {}
    total, exact = Decimal(0), True
    for line in lines if isinstance(lines, list) else []:
        if not isinstance(line, dict):
            exact = False
            continue
        key = (line.get("sku"), line.get("ten_sp_luc_ban"))
        item = items.setdefault(key, {"sku": key[0], "name": key[1], "quantity": 0})
        quantity = line.get("so_luong")
        if type(quantity) is int:
            item["quantity"] += quantity
        try:
            total += Decimal(str(line.get("thanh_tien")))
        except InvalidOperation:
            exact = False
    # The ids let the UI tell when a later edit (e.g. reassignment) made a name stale.
    return {"total": f"{total:.2f}" if items and exact else None, "items": list(items.values()),
            "customer_id": row.get("ma_kh"), "customer_name": _embedded_name(customer, "ten_kh"),
            "employee_id": row.get("ma_nhan_vien"), "employee_name": _embedded_name(employee, "ho_ten")}


def receipt_totals(repository, headers):
    totals = {row["ma_phieu_nhap"]: Decimal(0) for row in headers}
    if not totals:
        return {}
    offset, expected, seen = 0, None, set()
    with localcontext() as context:
        context.prec = 50
        while expected is None or offset < expected:
            result = repository.receipt_lines_page(list(totals), offset, 500)
            count, lines = result.count, result.data
            if (type(count) is not int or not 0 <= count <= 100_000 or
                    expected is not None and count != expected or len(lines) != min(500, count - offset)):
                raise HTTPException(409, "Dòng phiếu nhập vừa thay đổi hoặc chưa tải đủ để tính tổng tiền. Hãy tải lại.")
            expected = count
            for line in lines:
                if not isinstance(line, dict):
                    raise HTTPException(409, "Dữ liệu dòng phiếu nhập không hợp lệ; chưa xác định được tổng tiền.")
                receipt_id, sku = line.get("ma_phieu_nhap"), line.get("sku")
                quantity, price = line.get("so_luong_nhap"), line.get("gia_nhap")
                key = (receipt_id, sku)
                if (type(receipt_id) is not int or receipt_id not in totals or not isinstance(sku, str) or not sku or
                        key in seen or type(quantity) is not int or quantity < 1 or
                        not isinstance(price, str) or not re.fullmatch(r"\d{1,16}(?:\.\d{1,2})?", price)):
                    raise HTTPException(409, "Dữ liệu dòng phiếu nhập không hợp lệ; chưa xác định được tổng tiền.")
                seen.add(key)
                totals[receipt_id] += Decimal(price) * quantity
            offset += len(lines)
    return {str(receipt_id): format(total, ".2f") for receipt_id, total in totals.items()}


class TablesService:
    def __init__(self, repository: TablesRepository, user: User):
        self.repository, self.user = repository, user

    def _read_selection(self, name, key, order_id, filters):
        if order_id is not None and (name not in {"orders", *CUSTOMER_CHILDREN} or not order_id.strip()):
            raise HTTPException(422, "order_id chỉ dùng để lọc đơn hàng và các bảng liên quan đến đơn hàng.")
        keys = key_values(name, key) if key is not None else None
        selection = table_filters(name, filters)
        if name == "employees" and self.user.role == "NHAN_VIEN" and any(field not in {*EMPLOYEE_LOOKUP_FIELDS, "loai_nhan_vien"} for field, _, _ in selection):
            raise HTTPException(403, "Nhân viên chỉ được tra cứu tên người phụ trách chứng từ.")
        return keys, selection

    def _prepare_staff_data(self, name, body):
        if self.user.role != "NHAN_VIEN":
            return
        if name == "voucher-uses":
            for row in body["data"]:
                if "voucher_ref" in row:
                    row["ma_code"] = voucher_code(row)
                    row.pop("voucher_ref", None)
        elif name == "employees":
            body["data"] = [{field: row[field] for field in EMPLOYEE_LOOKUP_FIELDS if field in row} for row in body["data"]]
        elif name == "customers":
            body["customer_accounts"] = customer_accounts(body["data"])

    def _add_read_summaries(self, name, keys, body):
        # Only when the database served the embeds; otherwise the UI keeps its own lookups.
        if wants_order_summary(name, self.user, keys) and any("summary_lines" in row for row in body["data"]):
            body["order_summaries"] = {row["ma_donhang"]: order_summary(row) for row in body["data"]}
        if name == "receipts" and keys is None:
            body["receipt_totals"] = receipt_totals(self.repository, body["data"])

    def read(self, name, page, page_size, q, key, order_id, filters=None):
        access(name, self.user)
        keys, selection = self._read_selection(name, key, order_id, filters)
        result = self.repository.search(
            name, self.user, keyword=q, page=page, page_size=page_size,
            keys=keys, order_id=order_id, filters=selection,
        )
        body = {"data": clean(result.data), "total": result.count or 0, "page": page, "page_size": page_size}
        self._prepare_staff_data(name, body)
        self._add_read_summaries(name, keys, body)
        if filters:
            body["filters"] = json.loads(filters)
        if order_id is not None:
            body["order_id"] = order_id
        return body
    
    def create(self, name, body):
        access(name, self.user, write=True)
        data = read_payload(body, name, False)
        if name == "promotions":
            data["nguoi_tao"] = self.user.employee_id
        if name in {"promotions", "vouchers"}:
            data["ngay_tao"] = datetime.now(timezone.utc).isoformat()
        validate_combined(name, data, self.user)
        return {"data": clean(self.repository.insert(name, private_payload(data)))}

    def update(self, name, key, body):
        access(name, self.user, write=True)
        keys = key_values(name, key)
        existing = self._record_for_update(name, keys)
        data = read_payload(body, name, True)
        self._validate_update(name, keys, existing, data)

        rows = self.repository.update(name, keys, private_payload(data))
        if not rows:
            raise HTTPException(404, "Không tìm thấy dữ liệu.")
        return {"data": clean(rows)}

    def _record_for_update(self, name, keys):
        rows = self.repository.detail(name, self.user, keys)
        if not rows:
            raise HTTPException(404, "Không tìm thấy dữ liệu.")
        record = rows[0]
        if name == "employees" and record.get("loai_nhan_vien") != "NHAN_VIEN":
            raise HTTPException(403, "Nhân viên không được thay đổi hồ sơ quản trị viên.")
        if name == "customers" and record.get("luu_tru_luc") is not None:
            raise HTTPException(409, "Khôi phục hồ sơ khách hàng trước khi chỉnh sửa.")
        return record

    def _validate_update(self, name, keys, existing, data):
        if name == "employees" and keys == [self.user.employee_id]:
            if data.get("loai_nhan_vien", self.user.role) != self.user.role or data.get("trang_thai", 1) != 1:
                raise HTTPException(409, "Không được vô hiệu hóa hoặc hạ quyền nhân viên đang đăng nhập.")
        if name == "promotions" and any(field in data for field in ["nguoi_tao", "ngay_tao"]):
            raise HTTPException(422, "Không được sửa người tạo hoặc ngày tạo.")
        validate_combined(name, {**existing, **data}, self.user)
