from copy import deepcopy
import json

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi

from phub_api.config.settings import COOKIE_NAME
from phub_api.models.resources import CUSTOMER_READ, EMPLOYEE_LOOKUP_FIELDS, ENUMS, RESOURCES, SYSTEM_FIELDS, public_columns
from phub_api.schemas.api_contracts import ORIGIN_DOCUMENTATION
from phub_api.schemas.examples import SESSION_EXAMPLE, key_example, payload_example, row_example
from phub_api.schemas.resources import payload_model

DESCRIPTION = """
## Nơi quản lý đặc tả PHUB API

UI Next.js gọi gateway `/api/backend/*`, gateway chuyển đến API Python trên trang này.
Catalog có prefix `/api/catalog`, các bảng nội bộ có prefix `/api/data`, tài khoản admin ở `/api/admin`.
Tất cả ví dụ là dữ liệu giả minh họa, **không phải tài khoản có sẵn hoặc seed**.

### Đăng nhập và thử API

1. Cấu hình `Backend/.env` và database theo `Backend/README.md`.
2. Mở **http://localhost:8000/docs**, gọi `POST /api/auth/token` với username/email và password thật.
3. Sao chép `access_token`, bấm **Authorize → BearerAuth** và dán riêng token (không thêm `Bearer`).
4. Thử `GET /api/auth/me`, sau đó các API theo role. Swagger tự gửi `Authorization: Bearer <token>`.

UI vẫn dùng `POST /api/auth/login` để lưu JWT trong cookie HttpOnly `phub_session`; login không trả token JSON.
Cookie có sẵn trên cùng host được trình duyệt gửi tự động; dùng cùng hostname, không trộn localhost với 127.0.0.1.
**Không nhập Supabase key vào Authorize.** Ô SessionCookie không tự đặt được cookie HttpOnly.
Bearer được ưu tiên khi có Authorization; token sai không chuyển sang cookie. JWT có hạn 8 giờ.
Logout chỉ xóa cookie; khi thử Bearer hãy xóa token ở Authorize. Chưa có thu hồi từng token phía server.
Các API ghi đang yêu cầu Origin vẫn kiểm tra Origin kể cả khi dùng Bearer. Origin của trang docs phải có trong `FRONTEND_ORIGINS`.
Mẫu cấu hình local đã có localhost:8000 và 127.0.0.1:8000; khi triển khai phải cấu hình origin thực tế.

### Quy ước dữ liệu

- Tiền ở response là **chuỗi decimal**, ví dụ `2500000.00`; không tính tiền bằng float JavaScript.
- Chi tiết bảng vẫn trả `{data: [...], total, page, page_size}`; không tìm thấy GET trả data rỗng.
- `key` là **chuỗi JSON của mảng khóa chính**, theo đúng thứ tự và kiểu ghi ở từng endpoint.
- PATCH chỉ gửi trường thay đổi. Không được sửa PK/SKU/người tạo; null chỉ dùng cho trường nullable.
- ADMIN quản lý nhân viên, tài khoản và xem thống kê; NHAN_VIEN xử lý nghiệp vụ trên tất cả kho; KHACH_HANG chỉ xem dữ liệu của mình.
- Lỗi auth/table có `{detail: ...}`; catalog giữ contract `{error: {code, message, details}}`.

### Phạm vi hiện tại

Đã viết API đọc 19 bảng và tạo/sửa 8 bảng dữ liệu nền; tài khoản có 11 thao tác riêng ở `/api/admin`.
**Chưa xác nhận kết nối live Supabase.** Không có DELETE.
Các bảng chứng từ/tồn kho/tài chính chỉ có GET qua API bảng. NHAN_VIEN thực hiện nghiệp vụ
qua `/api/admin/operations`: đơn tại quầy, nhập/xuất/nhận kho, hóa đơn, ghi nhận thu/hoàn
và kiểm kê bằng transaction. Cần migration admin_operations; chưa tự deploy database.
Ghi nhận thu/hoàn thủ công không thay thế tích hợp cổng thanh toán hoặc webhook.
Tài khoản admin đã có tạo/sửa/khóa/ẩn/đổi quyền/cấp lại mật khẩu và đổi mật khẩu của mình.
Đăng ký khách hàng tự phục vụ đã có; quên mật khẩu qua email, xác minh email và refresh token chưa có.
Các module mua hàng có đặc tả riêng; không coi CRUD bảng là checkout/ghi chứng từ có transaction.
"""

TAGS = [
    {"name": "Shared · Nhập Excel", "description": "NHAN_VIEN nhập mới danh mục đã kiểm tra từ Excel; ghi toàn bộ danh sách trong một transaction, không ghi đè hoặc nhập chứng từ trực tiếp."},
    {"name": "Admin · Định giá nhập hàng", "description": "Tên nhóm API giữ tương thích; NHAN_VIEN sửa giá, preview Decimal và snapshot phiếu."},
    {"name": "Kho · Nghiệp vụ", "description": "NHAN_VIEN xử lý phiếu nhập và tra cứu lịch sử trên tất cả kho. Ghi dữ liệu nguyên tử, chống lặp và kiểm tra phiên bản phiếu."},
    {"name": "Admin · Vận hành", "description": "Đơn hàng, kho, tài chính, thống kê và tiện ích quản trị; ghi qua transaction, yêu cầu Idempotency-Key."},
    {"name": "Admin · Tài khoản", "description": "Quản lý tài khoản và thông tin đăng nhập admin; không xóa dữ liệu."},
    {"name": "Shared · Xác thực", "description": "Login/token/register/me/logout. JWT qua Bearer hoặc cookie HttpOnly, role lấy từ database."},
    {"name": "Shared · Hệ thống", "description": "Health chỉ kiểm tra API đang chạy; không kiểm tra database."},
    {"name": "Shared · Metadata", "description": "Danh mục bảng/trường/model tạo theo quyền của phiên hiện tại."},
    {"name": "Admin · Tổ chức", "description": "Kho, nhân viên, tài khoản. Mật khẩu chỉ có trong request, không có trong response."},
    {"name": "Admin · Khách hàng", "description": "NHAN_VIEN tạo/sửa; khách hàng chỉ đọc hồ sơ của mình."},
    {"name": "Admin · Sản phẩm", "description": "Loại sản phẩm và sản phẩm PC/linh kiện. SKU không đổi sau khi tạo."},
    {"name": "Admin · Hình ảnh", "description": "NHAN_VIEN upload và quản lý gallery tối đa 20 ảnh/sản phẩm. JPG/PNG/WebP tĩnh, 5 MB/ảnh. Lưu ảnh chính/thứ tự bằng transaction và kiểm tra snapshot; gỡ liên kết không xóa file Storage."},
    {"name": "Admin · Khuyến mãi", "description": "Chương trình, voucher và lịch sử sử dụng. Voucher của đơn tại quầy được chốt qua nghiệp vụ tạo đơn."},
    {"name": "Kho · Tồn kho", "description": "Chỉ đọc tồn thực; không mở CRUD số lượng tồn."},
    {"name": "Kho · Nhà cung cấp", "description": "NHAN_VIEN tạo/sửa nhà cung cấp."},
    {"name": "Kho · Phiếu nhập", "description": "CRUD bảng chỉ đọc. NHAN_VIEN dùng /api/admin/operations/receipts hoặc /api/warehouse/receipts; giữ đường dẫn API cũ để tương thích."},
    {"name": "Kho · Chuyển kho", "description": "Chỉ tra cứu dữ liệu lịch sử. Chức năng tạo, sửa hoặc xử lý chuyển kho đã ngừng sử dụng."},
    {"name": "Bán hàng · Đơn hàng", "description": "Đơn và dòng hàng chỉ đọc; khách chỉ đọc đơn của mình."},
    {"name": "Bán hàng · Tài chính", "description": "Hóa đơn, thanh toán chỉ đọc. Không ghi tiền qua CRUD tổng quát."},
    {"name": "Customer · Catalog", "description": "API công khai, không cần đăng nhập. Chỉ trả sản phẩm/loại đang hoạt động."},
]
RESOURCE_TAGS = {
    "warehouses": "Admin · Tổ chức", "employees": "Admin · Tổ chức", "accounts": "Admin · Tổ chức",
    "customers": "Admin · Khách hàng", "categories": "Admin · Sản phẩm", "subcategories": "Admin · Sản phẩm", "products": "Admin · Sản phẩm",
    "promotions": "Admin · Khuyến mãi", "vouchers": "Admin · Khuyến mãi", "voucher-uses": "Admin · Khuyến mãi",
    "customer-tiers": "Admin · Khuyến mãi",
    "inventory": "Kho · Tồn kho", "suppliers": "Kho · Nhà cung cấp",
    "receipts": "Kho · Phiếu nhập", "receipt-lines": "Kho · Phiếu nhập",
    "transfers": "Kho · Chuyển kho", "transfer-lines": "Kho · Chuyển kho",
    "orders": "Bán hàng · Đơn hàng", "order-lines": "Bán hàng · Đơn hàng",
    "invoices": "Bán hàng · Tài chính", "payments": "Bán hàng · Tài chính",
}
NOTES = {
    "categories": "Danh mục cha. Catalog trả thêm children là các danh mục con đang hoạt động.",
    "subcategories": "Danh mục con. ma_loai_sp xác định danh mục cha; tên danh mục con là duy nhất trong từng danh mục cha.",
    "accounts": "GET bảng này chỉ đọc. Quản lý tài khoản qua /api/admin/accounts và /api/admin/me; không dùng POST/PATCH generic. Không gửi mat_khau.",
    "employees": "ADMIN quản lý hồ sơ nhân viên. NHAN_VIEN chỉ tra cứu mã, họ tên và trạng thái để hiển thị/phân công trên chứng từ; không xem lương, CCCD hoặc sửa hồ sơ.",
    "products": "Ảnh lưu URL duong_dan_anh; upload file qua POST /api/admin/media/images, sau đó lưu URL trả về. Giá/bảo hành không âm; ma_loai_sp phải tồn tại. Không sửa SKU.",
    "promotions": "Ngày kết thúc sau ngày bắt đầu. nguoi_tao và ngay_tao do server gán. Mỗi chương trình có một banner tùy chọn qua ma_media_banner. Upload bằng POST /api/admin/media/images?purpose=promotion_banner rồi lưu media_id; gửi null để gỡ banner.",
    "vouchers": "ma_code được trim/uppercase. ma_loai_sp_ap_dung: null cho tất cả sản phẩm, L_LINHKIEN cho linh kiện, L_DESKTOP cho PC. Mức tối thiểu và giảm giá chỉ tính trên sản phẩm thuộc phạm vi, trước VAT. PHAN_TRAM có giá trị (0,100]; giam_toi_da chỉ dùng cho phần trăm. Giới hạn lượt phải dương. ngay_tao do server gán.",
}


def roles_for(name: str, write: bool = False) -> list[str]:
    if write:
        return (["ADMIN"] if name == "employees" else ["NHAN_VIEN"]) if RESOURCES[name].writable else []
    roles = ["ADMIN"] if name == "accounts" else ["NHAN_VIEN"]
    if name in {"warehouses", "employees"}:
        roles.insert(0, "ADMIN")  # Minimal lookup for reports and account assignment.
    if name in CUSTOMER_READ:
        roles.append("KHACH_HANG")
    return roles


def row_schema(name: str) -> dict:
    properties = {}
    for column in public_columns(name):
        field, kind = column["name"], column["type"]
        prop = {"type": "integer"} if kind == "int" else {"type": "boolean"} if kind == "boolean" else {"type": "string"}
        description = field
        if kind in {"datetime", "timestamptz"}:
            prop["format"] = "date-time"
        if kind == "date":
            prop["format"] = "date"
        if kind == "uuid":
            prop["format"] = "uuid"
        if kind.startswith("decimal"):
            scale = int(kind.rstrip(")").split(",")[1])
            prop["pattern"] = rf"^-?\d+(\.\d{{1,{scale}}})?$"
            description += " · chuỗi decimal, không phải JSON number"
        if column["generated"]:
            description += " · database tự sinh"
        if field in SYSTEM_FIELDS.get(name, set()):
            description += " · server tự gán"
        if not column["required"]:
            prop = {"anyOf": [prop, {"type": "null"}]}
        prop["description"] = description
        properties[field] = prop
    required = list(EMPLOYEE_LOOKUP_FIELDS) if name == "employees" else list(properties)
    if name == "voucher-uses":
        properties["ma_code"] = {"type": ["string", "null"], "description": "Mã giảm giá tra cứu theo ma_voucher; chỉ trả cho nhân viên. Null nếu không còn tìm được mã."}
    return {"type": "object", "title": f"{RESOURCES[name].table}Read", "properties": properties,
            "required": required, "additionalProperties": False, "example": row_example(name)}


def request_schema(name: str, patch: bool) -> dict:
    result = payload_model(name, patch).model_json_schema(ref_template="#/components/schemas/{model}")
    for field, prop in result["properties"].items():
        prop.setdefault("description", field)
        column = next((c for c in public_columns(name) if c["name"] == field), None)
        choices = ENUMS.get((name, field))
        if choices:
            prop["enum"] = [*choices, None] if column and not column["required"] else choices
        if field == "trang_thai" and column and column["type"] == "int":
            prop["enum"] = [0, 1, 2]
        if column and column["type"].startswith("decimal"):
            prop["description"] += " · nhận chuỗi decimal hoặc JSON number; response trả chuỗi"
        if patch:
            prop.pop("default", None)
    if patch:
        result["minProperties"] = 1
        result["description"] = "Chỉ gửi trường cần đổi; bỏ password nếu giữ nguyên. Không nhận PK/SKU/trường server tự gán."
    result["example"] = payload_example(name, patch)
    return result


def response_object(schema: dict, example: dict, description: str) -> dict:
    return {"description": description, "headers": {"Cache-Control": {"schema": {"type": "string"}, "example": "no-store"}},
            "content": {"application/json": {"schema": schema, "example": example}}}


def add_table_paths(spec: dict) -> None:
    templates = spec["paths"].pop("/api/data/{resource}")
    schemas = spec.setdefault("components", {}).setdefault("schemas", {})
    for name, resource in RESOURCES.items():
        base = resource.table
        read_ref = {"$ref": f"#/components/schemas/{base}Read"}
        schemas[f"{base}Read"] = row_schema(name)
        schemas[f"{base}Page"] = {
            "type": "object", "additionalProperties": False, "required": ["data", "total", "page", "page_size"],
            "properties": {"data": {"type": "array", "items": read_ref}, "total": {"type": "integer", "minimum": 0},
                           "page": {"type": "integer", "minimum": 1}, "page_size": {"type": "integer", "minimum": 1, "maximum": 100}},
        }
        if name in {"orders", "order-lines", "invoices", "payments", "voucher-uses"}:
            schemas[f"{base}Page"]["properties"]["order_id"] = {
                "type": "string", "description": "Mã đơn đã lọc chính xác; chỉ trả khi request có order_id.",
            }
        if name == "receipts":
            schemas[f"{base}Page"]["properties"]["receipt_totals"] = {
                "type": "object", "description": "Tổng số lượng × giá nhập theo mã phiếu trên trang; tiền decimal dạng chuỗi.",
                "additionalProperties": {"type": "string", "pattern": r"^\d+\.\d{2}$"},
            }
        if name == "orders":
            item = {"type": "object", "additionalProperties": False, "required": ["sku", "name", "quantity"], "properties": {
                "sku": {"type": ["string", "null"]}, "name": {"type": ["string", "null"]}, "quantity": {"type": "integer", "minimum": 0}}}
            summary = {"type": "object", "additionalProperties": False,
                       "required": ["total", "items", "customer_id", "customer_name", "employee_id", "employee_name"], "properties": {
                "total": {"type": ["string", "null"], "description": "Tổng thành tiền các dòng (decimal dạng chuỗi); null khi chưa có dòng."},
                "items": {"type": "array", "items": item, "description": "Sản phẩm gộp theo SKU và tên; dòng gốc vẫn tách theo kho."},
                "customer_id": {"type": ["string", "null"]}, "customer_name": {"type": ["string", "null"]},
                "employee_id": {"type": ["string", "null"]}, "employee_name": {"type": ["string", "null"]}}}
            schemas[f"{base}Page"]["properties"]["order_summaries"] = {
                "type": "object", "additionalProperties": summary,
                "description": "Chỉ trả cho ADMIN/NHAN_VIEN khi đọc danh sách (không có key): tóm tắt theo ma_donhang.",
            }
        if resource.writable:
            schemas[f"{base}Saved"] = {"type": "object", "additionalProperties": False, "required": ["data"],
                                       "properties": {"data": {"type": "array", "items": read_ref}}}
        ops = {}
        for method in ["get"] + (["post", "patch"] if resource.writable else []):
            operation = deepcopy(templates[method])
            operation["operationId"] = f"{method}_{name.replace('-', '_')}"
            operation["tags"] = [RESOURCE_TAGS[name]]
            operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
            operation["x-roles"] = roles_for(name, method != "get")
            operation["x-table"] = resource.table
            operation["x-primary-key"] = list(resource.keys)
            operation["x-read-only"] = not resource.writable
            operation["x-implementation-status"] = "implemented-live-unverified"
            key = json.dumps(key_example(name), ensure_ascii=False, separators=(",", ":"))
            description = f"Bảng `{resource.table}`. Role: **{', '.join(operation['x-roles'])}**. "
            if method == "get":
                description += "Scope được lọc ở backend theo người đăng nhập, không tin role/ma_kh/ma_kho từ UI. "
                if resource.warehouse:
                    description += "NHAN_VIEN đọc dữ liệu trên tất cả kho. "
                if name in CUSTOMER_READ:
                    description += "KHACH_HANG chỉ xem bản ghi của mình (cả khi truyền key của người khác). "
                description += "GET theo key vẫn trả mảng trong data; không có bản ghi trả 200 với data rỗng. "
                if name == "accounts":
                    description += "**Quản lý tài khoản dùng `/api/admin/accounts`, không dùng API ghi bảng chung.** "
                elif not resource.writable:
                    description += (f"Chỉnh sửa phiếu nháp dùng `PATCH /api/admin/warehouse-drafts/{name}`; không thay đổi trạng thái/tồn kho. "
                                    if name == "receipts" else "**Chỉ đọc; không có API ghi nghiệp vụ cho bảng này.** ")
            else:
                description += "Ghi database thật; không bấm Execute với dữ liệu mẫu trên database đang sử dụng. "
                description += "Không mở thao tác xóa. "
            description += f"\n\nKhóa chính: `{', '.join(resource.keys)}`. Ví dụ query `key={key}` (URL-encode khi gửi)."
            description += "\n\n" + NOTES.get(name, "Khóa ngoại phải tham chiếu dữ liệu tồn tại; kiểm tra constraint tại database.")
            operation["description"] = description
            operation["summary"] = {"get": "Danh sách / chi tiết", "post": "Thêm", "patch": "Chỉnh sửa"}[method] + " · " + resource.title
            parameters = [p for p in operation.get("parameters", []) if p["name"] != "resource"
                          and (p["name"] != "order_id" or name in {"orders", "order-lines", "invoices", "payments", "voucher-uses"})]
            for parameter in parameters:
                if parameter["name"] == "key":
                    parameter["description"] = f"Chuỗi JSON mảng khóa theo thứ tự {resource.keys}; int gửi JSON number, varchar gửi JSON string."
                    parameter["examples"] = {"primary_key": {"summary": "Dữ liệu giả minh họa; thay bằng khóa thật", "value": key}}
                if parameter["name"] == "q":
                    parameter["description"] = "Tìm chuỗi literal trong các trường varchar, không phân biệt hoa/thường; không tìm theo giá/số lượng."
                if parameter["name"] == "order_id":
                    parameter["description"] = "Lọc chính xác ma_donhang; kết hợp với key, tìm kiếm và phạm vi quyền của phiên. Không phải tìm kiếm gần đúng."
                if parameter["name"] == "page":
                    parameter["description"] = "Trang tính từ 1; sắp xếp ổn định theo khóa chính."
                if parameter["name"] == "page_size":
                    parameter["description"] = "Số bản ghi/trang, tối đa 100."
            if method != "get":
                parameters.append(deepcopy(ORIGIN_DOCUMENTATION))
            operation["parameters"] = parameters
            if method == "get":
                operation["responses"]["200"] = response_object({"$ref": f"#/components/schemas/{base}Page"},
                    {"data": [row_example(name)], "total": 1, "page": 1, "page_size": 20}, "Danh sách trong phạm vi quyền; data có thể rỗng.")
            else:
                model_name = f"{base}{'Update' if method == 'patch' else 'Create'}"
                schemas[model_name] = request_schema(name, method == "patch")
                operation["requestBody"] = {"required": True, "content": {"application/json": {
                    "schema": {"$ref": f"#/components/schemas/{model_name}"},
                    "examples": {"illustration": {"summary": "Chỉ là mẫu; không phải dữ liệu đã tạo", "value": payload_example(name, method == "patch")}},
                }}}
                status = "201" if method == "post" else "200"
                operation["responses"][status] = response_object({"$ref": f"#/components/schemas/{base}Saved"},
                    {"data": [row_example(name)]}, "Bản ghi đã lưu, không trả mật khẩu/hash.")
            ops[method] = operation
        spec["paths"][f"/api/data/{name}"] = ops


def describe_auth_and_public(spec: dict) -> None:
    paths = spec["paths"]
    for path, operations in paths.items():
        for method, operation in operations.items():
            if method not in {"get", "post", "patch", "put"}:
                continue
            if path.startswith("/api/warehouse/"):
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
                operation["x-roles"] = ["NHAN_VIEN"]
                operation["x-implementation-status"] = "implemented-live-unverified"
                if method != "get":
                    operation.setdefault("parameters", []).append(deepcopy(ORIGIN_DOCUMENTATION))
            elif path.startswith("/api/admin/"):
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
                operational = path.startswith(("/api/admin/operations/", "/api/admin/media/", "/api/admin/products/", "/api/admin/warehouse-drafts/", "/api/admin/orders/"))
                operation["x-roles"] = ["NHAN_VIEN"] if operational else ["ADMIN"]
                if path == "/api/admin/operations/business-report":
                    operation["x-roles"] = ["ADMIN"]
                elif path == "/api/admin/operations/read/{kind}":
                    operation["x-roles"] = ["ADMIN", "NHAN_VIEN"]
                    operation["description"] = "ADMIN chỉ dùng kind=summary; NHAN_VIEN dùng search, notifications, settings, history và messages."
                operation["x-implementation-status"] = "implemented-live-unverified"
                if method != "get":
                    operation.setdefault("parameters", []).append(deepcopy(ORIGIN_DOCUMENTATION))
            elif path.startswith("/api/auth/"):
                operation["tags"] = ["Shared · Xác thực"]
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}] if path.endswith("/me") or path == "/api/auth/handoff" else []
                operation["x-implementation-status"] = "implemented-live-unverified"
            elif path == "/api/data/resources":
                operation["tags"] = ["Shared · Metadata"]
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
                operation["description"] = "Chỉ trả các bảng được phép theo phiên hiện tại. writable phản ánh quyền ghi chung của role. draft_update_path và draft_update_fields chỉ cấp cho NHAN_VIEN sửa thông tin phiếu nháp qua API riêng. create_schema là JSON Schema cho body tạo; không có mật khẩu."
            elif path == "/api/data/{resource}/import":
                operation["tags"] = ["Shared · Nhập Excel"]
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
                operation["x-roles"] = ["NHAN_VIEN"]
                operation["x-implementation-status"] = "implemented-live-unverified"
                operation.setdefault("parameters", []).append(deepcopy(ORIGIN_DOCUMENTATION))
                operation["description"] = "Nhập 1–200 dòng đã đọc từ Excel cho customers, products, suppliers, categories, subcategories hoặc customer-tiers. Chỉ thêm mới; tất cả dòng được kiểm tra trước một INSERT nguyên tử. Trùng mã/khóa ngoại sai thì không lưu dòng nào. Không dùng cho tài khoản, tồn kho hoặc chứng từ."
            elif path.startswith("/api/crm/"):
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
                report = path in {"/api/crm/report", "/api/crm/review-insights"}
                survey_reference = method == "get" and (path in {"/api/crm/surveys", "/api/crm/surveys/{survey_id}", "/api/crm/interests"} or path.endswith(("/statistics", "/results")))
                operation["x-roles"] = ["ADMIN"] if report else ["ADMIN", "NHAN_VIEN"] if survey_reference else ["NHAN_VIEN"]
            elif path.startswith(("/api/pricing/", "/api/staff/")):
                operation["security"] = [{"BearerAuth": []}, {"SessionCookie": []}]
                operation["x-roles"] = ["NHAN_VIEN"]
            elif path.startswith("/api/catalog/") or path == "/api/products":
                operation["tags"] = ["Customer · Catalog"]
                operation["security"] = []
            elif path == "/api/health":
                operation["tags"] = ["Shared · Hệ thống"]
                operation["summary"] = "Kiểm tra API đang chạy (không kiểm tra Supabase)"
                operation["security"] = []
                operation["responses"]["200"]["content"]["application/json"]["example"] = {"status": "ok"}
    for name in ["login", "register", "logout"]:
        operation = paths[f"/api/auth/{name}"]["post"]
        operation.setdefault("parameters", []).append(deepcopy(ORIGIN_DOCUMENTATION))
        code = {"login": "200", "register": "201", "logout": "204"}[name]
        operation["responses"][code].setdefault("headers", {})["Set-Cookie"] = {
            "description": "Cookie HttpOnly tự lưu ở trình duyệt." if name != "logout" else "Xóa cookie ở trình duyệt; không thu hồi token đã bị sao chép phía server.",
            "schema": {"type": "string"},
        }
    login = paths["/api/auth/login"]["post"]
    login["description"] = "Tài khoản thật trong TAI_KHOAN, mật khẩu lưu dạng chữ ở mat_khau theo cấu hình dự án; role và kho lấy từ NHAN_VIEN/KHACH_HANG. Tạo cookie HttpOnly 8 giờ; không trả mật khẩu/token trong JSON. Ví dụ password là placeholder, không có tài khoản demo."
    login["requestBody"]["content"]["application/json"]["example"] = {"username": "example.admin", "password": "Replace_with_your_password"}
    login["responses"]["200"]["content"]["application/json"]["example"] = SESSION_EXAMPLE
    token = paths["/api/auth/token"]["post"]
    token["description"] = "Dùng chung xác thực tài khoản, hàm tạo JWT và giới hạn 20 lần/IP/phút với /api/auth/login. Trả access_token, token_type=bearer, expires_in=28800; không đặt cookie. Trong Authorize → BearerAuth chỉ dán access_token, không thêm Bearer. Khi có Origin phải thuộc FRONTEND_ORIGINS; Postman/CLI có thể bỏ Origin ở endpoint này. Role/trạng thái được đọc lại từ database mỗi request; đổi mật khẩu làm token cũ mất hiệu lực. Logout chỉ xóa cookie, không thu hồi Bearer token."
    token["requestBody"]["content"]["application/json"]["example"] = deepcopy(login["requestBody"]["content"]["application/json"]["example"])
    token["responses"]["200"]["content"]["application/json"]["example"] = {
        "access_token": "JWT_PLACEHOLDER_REPLACE_WITH_REAL_ACCESS_TOKEN", "token_type": "bearer", "expires_in": 28800,
    }
    token["responses"]["200"]["headers"] = {
        "Cache-Control": {"schema": {"type": "string"}, "description": "no-store"},
        "Pragma": {"schema": {"type": "string"}, "description": "no-cache"},
    }
    token.setdefault("parameters", []).append({
        **deepcopy(ORIGIN_DOCUMENTATION), "required": False,
        "description": "Nếu gửi Origin thì phải thuộc FRONTEND_ORIGINS. Postman/CLI có thể bỏ; trình duyệt tự gửi Origin.",
    })
    registration = paths["/api/auth/register"]["post"]
    registration["description"] = "Tạo KHACH_HANG và TAI_KHOAN trong một transaction qua customer_register_v2, chỉ cho role KHACH_HANG. Mật khẩu lưu nguyên văn ở mat_khau; thành công tạo cookie HttpOnly 8 giờ và không trả mật khẩu/token. Bản demo tự gắn các đơn mua tại quầy chưa có chủ, không hủy, có email người mua (trên đơn hoặc hóa đơn) trùng email đăng ký vào tài khoản mới; email chưa được xác minh."
    registration["requestBody"]["content"]["application/json"]["example"] = {
        "name": "Nguyễn Văn A", "username": "nguyenvana", "email": "customer@example.com",
        "phone": "0901234567", "password": "Replace_with_10+_characters",
    }
    registration["responses"]["201"]["content"]["application/json"]["example"] = {
        **SESSION_EXAMPLE, "account_id": "KH000001", "username": "nguyenvana", "role": "KHACH_HANG",
        "name": "Nguyễn Văn A", "customer_id": "KH_generated", "employee_id": None, "warehouse_id": None,
    }
    paths["/api/auth/me"]["get"]["responses"]["200"]["content"]["application/json"]["example"] = SESSION_EXAMPLE
    paths["/api/auth/logout"]["post"]["description"] = "Xóa cookie phub_session. Không yêu cầu phiên còn hiệu lực; vẫn kiểm tra Origin. Thành công trả 204 không có body. Chưa có blacklist token/refresh token."
    for path in ["/api/auth/handoff", "/api/auth/handoff/exchange"]:
        operation = paths[path]["post"]
        operation.setdefault("parameters", []).append(deepcopy(ORIGIN_DOCUMENTATION))
    paths["/api/auth/handoff"]["post"]["description"] = "Chỉ ADMIN/NHAN_VIEN đã đăng nhập. Tạo mã ngẫu nhiên dùng một lần trong 60 giây, gắn với origin nguồn, origin đích và role; database chỉ lưu SHA-256 của mã. Cần migration staff_portal_handoff. Không trả JWT hoặc mật khẩu."
    exchange = paths["/api/auth/handoff/exchange"]["post"]
    exchange["description"] = "Callback server của cổng đích đổi mã qua POST, kiểm tra lại tài khoản/quyền/phiên bản mật khẩu rồi đặt cookie HttpOnly riêng cho domain đích. Cần Origin nguồn và target_origin khớp mã đã cấp. Mã hết hạn hoặc đã dùng trả 401. Không tự gửi lại yêu cầu này khi mất kết nối."
    exchange["responses"]["200"]["headers"] = {"Set-Cookie": {"schema": {"type": "string"}, "description": "Cookie phiên HttpOnly của cổng đích."}}


def install_openapi(app: FastAPI) -> None:
    def custom_openapi():
        if app.openapi_schema is not None:
            return app.openapi_schema
        spec = get_openapi(title=app.title, version=app.version, openapi_version=app.openapi_version,
                           description=app.description, routes=app.routes, tags=app.openapi_tags,
                           servers=[{"url": "/", "description": "Cùng origin với trang Swagger; tránh trộn hostname của cookie."}])
        spec.setdefault("components", {}).setdefault("securitySchemes", {})["SessionCookie"] = {
            "type": "apiKey", "in": "cookie", "name": COOKIE_NAME,
            "description": "Đăng nhập qua POST /api/auth/login trên cùng host để trình duyệt lưu cookie HttpOnly. Ô này không đặt được cookie HttpOnly; muốn dùng token hãy chọn BearerAuth.",
        }
        add_table_paths(spec)
        describe_auth_and_public(spec)
        spec["x-database-schema"] = "Backend/schema.dbml"
        spec["x-live-database-verified"] = False
        spec["x-not-implemented"] = ["Live deployment of customer checkout/payment RPCs", "Payment gateway/webhook/refund integration", "Email verification/password reset/token refresh"]
        app.openapi_schema = spec
        return spec
    app.openapi = custom_openapi
