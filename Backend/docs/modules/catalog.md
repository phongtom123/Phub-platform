# API catalog công khai

> Tài liệu module theo kiến trúc Controller → Service → Repository.

API dùng chung cho UI khách hàng desktop/mobile. Phần này chỉ bổ sung code trong
các file `phub_api/controllers/catalog.py`, `phub_api/services/catalog.py`,
`phub_api/repositories/catalog.py` và `phub_api/schemas/catalog.py`,
đăng ký router ở `phub_api/main.py`, kiểm thử và tài liệu. Không đổi
`/api/products`, Supabase client dùng chung, CORS, UI admin/kho hoặc cấu trúc DB.
Catalog không cần migration SQL; dùng các bảng Supabase sẵn có của nhóm.
Tổng quan cả catalog và đặt đơn ở [Backend/README.md](../../README.md).

## Chạy và Swagger

Từ thư mục `Backend`, dùng môi trường ảo và `.env` sẵn có của nhóm:

```powershell
.venv/Scripts/python.exe -m uvicorn phub_api.main:app --reload --port 8000
```

- Swagger: `http://localhost:8000/docs`, nhóm **Public Catalog**.
- OpenAPI: `http://localhost:8000/openapi.json`.
- Public endpoints không yêu cầu đăng nhập; secret key chỉ được dùng ở backend.

## Endpoint và tham số

| GET | Kết quả |
| --- | --- |
| `/api/catalog/products` | `{items, pagination}` |
| `/api/catalog/products/{product_id}` | Một sản phẩm; `product_id` là `ma_sp`, không phải SKU |
| `/api/catalog/categories` | `{items: [{id, name}]}` từ các `LOAI_SP` hoạt động |
| `/api/catalog/brands` | `{items: [{name}]}` từ sản phẩm và loại sản phẩm hoạt động |
| `/api/catalog/colors` | `{items: [{value, label}]}` từ thông số màu đã khai báo; có nhóm thiếu màu |
| `/api/catalog/facets` | Thương hiệu và dropdown thông số có thật trong loại đang xem; xem [quy tắc facets](../CATALOG_FACETS.md) |

Tham số danh sách:

| Tham số | Quy tắc |
| --- | --- |
| `q` | Tối đa 100 ký tự sau khi trim; tìm chuỗi chứa trong tên **hoặc** SKU, không phân biệt hoa/thường |
| `include_inactive` | Mặc định false; true cho phép xem sản phẩm tạm ngừng (2), luôn loại sản phẩm đã ẩn (0). Áp dụng cả chi tiết; không mở quyền mua |
| `category_id` | Mã loại, tối đa 100 ký tự/mã và 20 mã duy nhất; lặp tham số để chọn nhiều loại |
| `subcategory_id` | Mã loại con; lặp tham số để chọn nhiều loại con, kết hợp AND với nhóm cha |
| `spec` | Lặp mảng JSON `[key,value]` từ facets; OR trong cùng key, AND giữa các key; lọc trước phân trang |
| `brand` | Chuỗi thương hiệu từ endpoint brands, tối đa 100 ký tự; so khớp chính xác |
| `min_price`, `max_price` | Giá trước thuế, bao gồm hai đầu khoảng; không âm, tối đa 18 chữ số và 2 số thập phân; giá từ không vượt giá đến |
| `color` | Giá trị từ endpoint colors, tối đa 100 ký tự; `__unspecified__` chọn sản phẩm thiếu màu |
| `stock_status` | `in-stock` hoặc `out-of-stock`; bỏ tham số để lấy cả hai |
| `page` | Số nguyên 1–2147483647; mặc định 1 |
| `page_size` | Số nguyên 1–100; mặc định 20 |
| `sort` | `default`, `price-asc`, `price-desc`; mặc định `default` |

```http
GET /api/catalog/products?q=MSI&category_id=LAPTOP&category_id=PC&brand=MSI&page=1&page_size=12&sort=price-asc
```

Các mã trong cùng `category_id` hoặc `subcategory_id` kết hợp bằng OR. Nhóm cha,
loại con, tìm kiếm, thương hiệu, giá, màu, tồn kho và từng thông số kết hợp bằng AND.
`q` và `brand` rỗng sau trim được bỏ qua; mã loại rỗng bị từ chối. Tham số không
được khai báo trả 422. Ký tự điều khiển bị từ chối. Ký tự tìm kiếm đặc biệt
`%`, `_`, `*`, dấu ngoặc, dấu phẩy, dấu nháy và backslash được tìm nguyên văn,
không được hiểu thành wildcard hoặc biểu thức lọc. Chưa hỗ trợ tìm không dấu.

Schema hiện có `SAN_PHAM.thuong_hieu` kiểu chuỗi, không có bảng/mã thương hiệu;
vì thế tham số chính thức là **brand**, thay cho brand_id trong đề xuất ban đầu.
Endpoint brands bỏ giá trị null/rỗng, loại trùng và đọc theo nhiều lô để không
chỉ lấy thương hiệu của trang sản phẩm đầu tiên. Endpoint này không tạo bảng/RPC.

## Trạng thái, giá và dữ liệu chi tiết

- Mặc định chỉ đọc sản phẩm đang bán. Danh sách/chi tiết có `include_inactive=true`
  trả thêm sản phẩm tạm ngừng (2), kèm `is_active=false`; sản phẩm đã ẩn (0)
  không được trả về, kể cả khi biết mã và mở URL chi tiết. Loại cha và con vẫn
  phải hoạt động. UI khách dùng tùy chọn này để hiển thị nhãn “Tạm ngừng bán”.
  Endpoint brands/colors và API cũ vẫn giữ điều kiện đang hoạt động.
- Availability theo sản phẩm trả thêm `is_active`; sản phẩm tạm ngừng luôn có
  `available=false`, không đọc/giữ/trừ tồn. API tồn theo SKU vẫn chỉ nhận SKU đang
  hoạt động. Bật hiển thị không thay đổi điều kiện checkout hoặc phân bổ kho.
- Đây là quy ước mặc định theo schema có `default: 1`; file DBML chưa mô tả enum.
  Nếu nhóm dùng giá trị khác, đặt **CATALOG_ACTIVE_STATUS** trong môi trường backend.
- Đang bán độc lập với tồn kho. Khi có `stock_status`, catalog đọc `TON_KHO`,
  `KHO` và chi tiết các đơn `MOI`, `XAC_NHAN`, `DANG_CHUAN_BI` để trừ hàng giữ.
  Còn hàng khi có ít nhất một kho hoạt động có tồn thực trừ hàng giữ lớn hơn 0.
  Chỉ trả trạng thái, không công khai số lượng kho, đơn giữ hàng hoặc khách hàng.
  Không ghi dữ liệu; việc xuất kho vẫn thuộc module kho.
- `color` lấy từ nhãn `Màu`, `Màu sắc`, `Color` hoặc `Colour` trong
  `thong_so_ky_thuat`, không cần thêm cột. Thiếu thông tin thì trả `null`.
  `stock_status` của sản phẩm là `null` nếu yêu cầu chưa kiểm tra tồn kho.
- Giá lấy từ `gia_ban_hien_tai`, cast text ở database trước khi nhận JSON và trả
  chuỗi có hai chữ số thập phân, ví dụ `"15990000.00"`. Sắp xếp dùng cột số gốc.
- Mặc định tiền tệ **VND**; có thể đặt **CATALOG_CURRENCY** bằng mã ba chữ cái viết hoa.
  Không quy đổi giá. DBML không có cột tiền tệ, nên đây là cấu hình chung của catalog.
- Mặc định sắp xếp theo `ma_sp`; sắp xếp giá dùng thêm `ma_sp` để xử lý giá trùng.
- Tổng kết quả được tính sau khi lọc, trước khi phân trang. Trang không có dữ liệu
  hoặc vượt phạm vi trả 200, `items: []`, giữ nguyên tổng phù hợp bộ lọc.
- Các dòng `MEDIA` có cùng `ma_sp` ánh xạ thành `images: [{url, alt}]`, ưu tiên
  `la_anh_chinh` rồi `thu_tu`. `duong_dan_anh` chỉ là trường tương thích cho ảnh
  cũ; thiếu media thì catalog dùng trường này, thiếu cả hai trả `[]`.
- `thong_so_ky_thuat` hỗ trợ JSON object đơn giản, JSON array `{label, value}`,
  hoặc từng dòng `nhãn: giá trị`. Văn bản không tách được được giữ thành một mục
  `Thông số`; nội dung gốc luôn có trong `specifications_text`. Thiếu thông số
  trả `[]`. Không tự sinh cấu hình kỹ thuật cho sản phẩm.

Ví dụ phản hồi sản phẩm:

```json
{
  "id": "SP001",
  "sku": "MSI-001",
  "name": "Laptop MSI Modern",
  "category": {"id": "LAPTOP", "name": "Laptop"},
  "brand": "MSI",
  "price": "15990000.00",
  "currency": "VND",
  "description": "Laptop học tập",
  "unit": "Cai",
  "warranty_months": 24,
  "images": [{"url": "https://example.com/msi.jpg", "alt": "Laptop MSI Modern"}],
  "specifications": [{"label": "RAM", "value": "16 GB"}],
  "specifications_text": "RAM: 16 GB"
}
```

API trả thêm trường tùy chọn `promotion` (`discounted_price`, `discount_amount`, `discount_percent`, `voucher_code`, `promotion_id`, `promotion_name`, `discount_type`, `scope`) tính từ các chương trình và quy tắc `TAT_CA` đang `HOAT_DONG`, trong hạn và còn tổng lượt; `price` vẫn giữ giá niêm yết gốc. Không lộ mã `HANG_KHACH` hoặc `CA_NHAN` trên API công khai; khi có khuyến mãi công khai hoạt động, lọc/sắp xếp theo giá và facets dùng giá sau giảm. API chưa trả rating hoặc sản phẩm liên quan. UI khách hàng đã kết nối API; xem
[CATALOG-INTEGRATION.md](../../../ui/userUI/Frontend/CATALOG-INTEGRATION.md).
Các giá trị/mã trong ví dụ chỉ minh họa, cần lấy lựa chọn thật từ API metadata.

## Lỗi

Các lỗi của thao tác catalog đều trả cùng cấu trúc; không đổi handler toàn ứng
dụng hoặc lỗi của `/api/products` cũ:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Tham số không hợp lệ.",
    "details": [{"field": "page", "message": "Input should be greater than or equal to 1"}]
  }
}
```

| HTTP | Code | Khi nào |
| --- | --- | --- |
| 422 | `VALIDATION_ERROR` | Query hoặc mã sản phẩm không hợp lệ |
| 404 | `PRODUCT_NOT_FOUND` | Sản phẩm không tồn tại, ngừng hoạt động hoặc thuộc loại không hoạt động |
| 503 | `DATA_SERVICE_UNAVAILABLE` | Lỗi mạng, timeout hoặc dịch vụ dữ liệu không khả dụng |
| 500 | `INTERNAL_ERROR` | Sai schema/cấu hình, dữ liệu phản hồi không hợp lệ hoặc lỗi ngoài dự kiến |

Thông báo validation chi tiết của thư viện có thể là tiếng Anh. Exception nội
bộ được ghi log server và không được trả nguyên văn cho client. Quy tắc này áp
dụng các operation được khai báo, không thay đổi lỗi routing mặc định của app.

## Kiểm thử

Từ `Backend`:

```powershell
.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
.venv/Scripts/python.exe -m pytest -q
```

Kiểm thử dùng PostgREST client thật với HTTP transport giả lập, không cần `.env`
hay truy cập mạng. Có kiểm tra điều kiện công khai, tìm kiếm nguyên văn, bộ lọc
kết hợp, tổng/phân trang, sắp xếp, giá lớn, định dạng thông số, metadata nhiều
trang, các lỗi, Swagger và tương thích `/api/products` cũ.
`test_catalog_filters.py` bổ sung 19 kiểm thử về khoảng giá/validation, màu,
tồn sau giữ hàng, kho không hoạt động và lọc trước phân trang. Tổng suite backend
đã chạy đạt 332 tests ngày 06/10/2026. Hướng dẫn thao tác UI:
[CUSTOMER-UI-REVIEW.md](../../../CUSTOMER-UI-REVIEW.md).

Kiểm tra tích hợp **tùy chọn**, dùng `.env` hiện tại và chỉ đọc Supabase:

```powershell
.venv/Scripts/python.exe scripts/check_catalog.py
```

Script kiểm tra endpoint qua app thật, truy vấn bảng để đối chiếu sản phẩm công
khai, tìm tên/SKU, lọc, sắp xếp giá, trang vượt phạm vi, chi tiết, metadata và
Swagger. Không tạo/xóa/sửa dữ liệu và không in secret hoặc nội dung sản phẩm.
Đối chiếu toàn bộ danh sách chỉ thực hiện khi dữ liệu tham chiếu có tối đa 100
sản phẩm; dữ liệu lớn hơn vẫn kiểm tra mẫu và các tính chất của phản hồi.

Tài liệu kỹ thuật: [FastAPI custom routes](https://fastapi.tiangolo.com/how-to/custom-request-and-route/),
[PostgREST filtering](https://docs.postgrest.org/en/stable/references/api/tables_views.html).
