# Tìm kiếm cơ bản và nâng cao

Hàm tìm kiếm văn bản dùng chung là `search()` trong
`Backend/phub_api/repositories/search.py`. Các Repository nhập cùng hàm này
với tên `basic_search` để dễ phân biệt với phương thức tìm danh sách.

## Cơ bản

```python
from phub_api.repositories.search import search as basic_search

# Trong Repository, với client đã được cung cấp.
query = self.client.table("SAN_PHAM").select("sku,ten_sp")
query = basic_search(query, "Acer", ("ten_sp", "sku"))
rows = query.order("sku").range(0, 19).execute().data
```

`basic_search` tìm từ khóa nguyên văn, không phân biệt hoa thường, trên một
hoặc nhiều cột bằng `imatch` và `or_`. Tên cột do mã Repository cung cấp.
Từ khóa rỗng không thêm điều kiện văn bản. Các nơi gọi tiếp tục chuẩn hóa
khoảng trắng theo quy tắc sẵn có của chức năng.

Hàm trả đối tượng truy vấn để nơi gọi thêm điều kiện và phân trang trước khi
`execute()`. Mọi phạm vi dữ liệu, quyền truy cập và điều kiện trạng thái của
chức năng vẫn phải được giữ ở nơi gọi; ví dụ trên chỉ minh họa phần tìm kiếm.

## Nâng cao dùng lại hàm cơ bản

- `TablesRepository.search()`: chọn các cột được phép xem, gọi `basic_search`,
  áp dụng các bộ lọc và phân trang, rồi thực thi với đường dự phòng schema cũ.
  Mã nhà cung cấp được tìm chính xác qua `extra_conditions`; phạm vi voucher
  sản phẩm dùng `within` để kết hợp AND với từ khóa trong cùng nhóm lọc.
- `CatalogRepository.apply_filters()`: tìm tên/SKU bằng `basic_search`, rồi
  lọc loại sản phẩm, thương hiệu và giá như trước.
- `AccountsRepository.page()`: dùng `pattern_builder=smart_search_pattern`
  để giữ tìm tiếng Việt không phân biệt dấu; thêm điều kiện tên người sở hữu
  bằng `extra_conditions`. `owners()` cũng dùng `basic_search`.
- `SupportRepository.page()`: tìm tiêu đề/nội dung bằng `basic_search`, bổ
  sung tìm mã phiếu đầy đủ hoặc tiền tố bằng `extra_conditions`.

Tìm sản phẩm theo biểu thức AND/OR/NOT và giá hiệu lực vẫn được phân tích,
đánh giá trong `services/catalog_search.py`. Các tìm kiếm chạy trong SQL RPC
vẫn được thực thi ở database theo nghiệp vụ hiện tại. Những phần này không
được thay bằng một phép tìm văn bản vì sẽ làm thay đổi kết quả.
