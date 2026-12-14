# Tìm kiếm nâng cao, Excel và PDF

## Bộ lọc nâng cao (cổng nhân viên)

- Hóa đơn → Bộ lọc → So sánh số tiền: chọn Tổng sau thuế, toán tử `>`, `>=`, `<`, `<=`, `=` và nhập số tiền không có dấu phân cách hàng nghìn. Có thể thêm hai điều kiện để lọc khoảng tiền. Bộ lọc số tiền kết hợp AND với từ khóa, ngày và các bộ lọc khác.
- Khách hàng → Bộ lọc → Tỉnh/thành phố: chọn Hồ Chí Minh và Hà Nội rồi Áp dụng thành phố. Các thành phố ghép OR; không yêu cầu một khách đồng thời ở hai nơi. Có thể thêm tỉnh/thành khác, cách nhau bằng dấu chấm phẩy.
- API giữ nguyên `GET /api/data/{resource}`. Ví dụ `filters={"tong_tien_sau_thue__gt":"5000000","tong_tien_sau_thue__lte":"10000000"}` hoặc `filters={"tinh_thanh_md__in":["Hồ Chí Minh","Hà Nội"]}` (URL encode khi gọi).
- Backend kiểm tra cột/toán tử/kiểu, giữ quyền xem và phạm vi khách hàng. Biến thể tên TP.HCM/Hồ Chí Minh và Hà Nội được quy về danh sách khớp tương ứng.

## Excel

- Danh sách có nút Xuất Excel theo bộ lọc: đọc đủ các trang, tối đa 5.000 dòng; không âm thầm chỉ xuất trang hiện tại. Muốn xuất nhiều hơn cần thu hẹp bộ lọc.
- Nhập Excel dành cho danh mục Khách hàng, Sản phẩm, Nhà cung cấp, Loại sản phẩm, Loại sản phẩm con và Hạng khách; chỉ nhân viên có quyền ghi được dùng.
- Chọn Nhập Excel → Tải mẫu Excel. Sheet `Du lieu` ghi tên cột; sheet `Huong dan` mô tả kiểu, trường bắt buộc và giá trị cho phép.
- Chỉ nhận `.xlsx` tối đa 2 MB, 200 dòng dữ liệu, 40 cột. Điện thoại/mã/số tiền lớn dùng ô Text; ngày dùng `YYYY-MM-DD`. Không dùng công thức.
- Chọn file để xem trước dữ liệu và lỗi từng dòng. Chỉ bấm Lưu khi không có lỗi. Chỉ thêm mới; không ghi đè bản ghi cũ.
- Backend kiểm tra lại toàn bộ dữ liệu trước một INSERT danh sách (một transaction của PostgREST). Trùng mã hoặc sai khóa ngoại: toàn bộ lô không được lưu. Không tự động thử lại yêu cầu nhập; nếu mất kết nối, kiểm tra danh sách trước khi nhập lại.
- Không nhập trực tiếp tài khoản, hóa đơn, thanh toán, chứng từ hoặc tồn kho bằng API này; các giao dịch đó vẫn đi qua workflow đã có.

## PDF và in

- Chi tiết hóa đơn: Tải PDF hóa đơn, bên cạnh chức năng In/lưu PDF hiện có.
- Chi tiết đơn hàng: Tải PDF hóa đơn và Tải PDF/In phiếu xuất hàng theo đơn. Đơn chưa xuất ghi BẢN DỰ KIẾN; thao tác in không xuất kho.
- Chi tiết phiếu nhập: Tải PDF phiếu nhập / In phiếu nhập. Phiếu nháp và phiếu đã hủy ghi rõ trạng thái.
- Chi tiết phiếu chuyển cũ: Tải PDF / In phiếu chuyển, không kích hoạt lại workflow chuyển kho.
- Bảng thống kê sản phẩm/hóa đơn: Tải PDF bên cạnh Xuất Excel và In bảng.
- PDF dùng phông Roboto nhúng để giữ tiếng Việt, bảng có tiêu đề lặp khi sang trang và số trang. Chứng từ được đọc lại khi xuất, tổng hóa đơn lấy từ hóa đơn đã lập; tiền nhập tính bằng số nguyên đơn vị xu.
- Dùng pdfmake trong bundle local, không gửi dữ liệu chứng từ đến dịch vụ tạo PDF bên ngoài. Không cần migration cơ sở dữ liệu cho các thay đổi này.

## Kiểm tra

- Backend: test quyền/Origin, bộ lọc số tiền/thành phố, kiểm tra toàn bộ lô trước khi ghi, trùng mã và xung đột DB qua MockTransport.
- Unit UI: Excel giữ số 0 điện thoại, ô công thức, header, ngày, giới hạn dòng và tiền; tổng chứng từ chính xác, trạng thái nháp/hủy.
- Chromium: dữ liệu API giả lập, không ghi Supabase thật; bộ lọc OR/số tiền, mẫu/preview/import/export Excel, tải PDF hóa đơn/phiếu nhập và PDF báo cáo, bố cục mobile.
