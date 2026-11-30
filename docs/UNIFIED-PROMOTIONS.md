# Chương trình khuyến mãi thống nhất

Cập nhật 23/11/2026. Thay phần giới hạn phạm vi trong tài liệu voucher ngày 17/11.

## Cách sử dụng

Cổng nhân viên → Khuyến mãi → chọn chương trình → Voucher của chương trình →
Thêm voucher hoặc Chỉnh sửa. Một form cho phép kết hợp:

- Toàn hóa đơn: tiền hàng của toàn đơn, trước VAT.
- Theo mức tiền: số tiền hàng phù hợp tối thiểu; giảm phần trăm hoặc số tiền,
  có trần giảm cho phần trăm.
- Theo hàng: toàn bộ, loại linh kiện/PC, hoặc nhiều sản phẩm cụ thể.
- Theo khách: tất cả, một/nhiều hạng khách, hoặc một/nhiều khách được chỉ định.

Một chương trình có nhiều quy tắc có mã. Mỗi đơn vẫn chọn một mã; chưa tự động
chọn ưu đãi hoặc cộng dồn nhiều mã. Các điều kiện trên cùng quy tắc phải cùng
thỏa mãn. Đây không phải bốn loại loại trừ nhau.

Khi chọn riêng sản phẩm, mức tối thiểu và tiền giảm chỉ tính trên các SKU đó;
không lấy tiền của sản phẩm khác bù mức tối thiểu. Các dòng vẫn tách kho khi
lưu đơn, phân bổ giảm bằng numeric và làm tròn lũy kế. Hóa đơn đã lập giữ số cũ.

## Hạng khách theo chi tiêu

Trong chương trình, mở **Hạng khách và ngưỡng chi tiêu** để tạo/sửa các ngưỡng.
Migration tạo cấu hình ban đầu: THUONG từ 0đ; THAN_THIET từ 5 triệu; VIP từ
20 triệu. Đây là cấu hình mới, không ghi hạng cố định lên hồ sơ khách cũ.
Không cho hai hạng đang hoạt động có cùng ngưỡng. Hệ thống chọn hạng hoạt động
có ngưỡng cao nhất mà khách đạt được; chọn hạng Thường không bao gồm VIP.

Mỗi quy tắc chọn một trong các kỳ sau, theo thời điểm hoàn thành đơn và giờ Việt Nam:

- Toàn thời gian hoặc 1–120 tháng gần nhất (giữ các quy tắc cũ).
- Theo quý: chọn quý 1–4 và năm; ví dụ quý 2/2026 từ 01/04 đến hết 30/06.
- Một tháng cụ thể: chọn tháng và năm, bao gồm cả ngày nhuận nếu có.
- Một ngày hoặc khoảng ngày: chọn cùng ngày để xét riêng ngày đó; ngày cuối được tính đến hết ngày.
- Khung giờ trong ngày: chọn khoảng ngày và giờ bắt đầu/kết thúc lặp mỗi ngày,
  ví dụ 08:00–12:00 trong tháng 11. Giờ kết thúc phải sau giờ bắt đầu trong cùng
  ngày; đúng 08:00 được tính, đúng 12:00 không được tính.

Đây là kỳ tính chi tiêu để xác định hạng được hưởng ưu đãi, độc lập với thời
gian chạy chương trình. API lưu mốc thời gian có múi giờ dưới dạng khoảng
`[bắt đầu, kết thúc)`, và không nhận mốc thiếu múi giờ hoặc quý/tháng sai lịch.
Chỉ xét đơn HOAN_THANH có hóa đơn và khoản thu thành công thực tế;
thanh toán bypass/mô phỏng không góp vào hạng. Chi tiêu trước VAT, sau các
khoản giảm. Khoản hoàn thành công giảm chi tiêu theo tỷ lệ trên tổng hóa đơn:

```text
chi tiêu của đơn = tiền hàng sau giảm, trước VAT
                  × clamp((thu thực − hoàn thực) / tổng hóa đơn sau VAT, 0, 1)
```

Đơn chưa hoàn thành, chưa thu tiền, đơn hủy và đơn hiện tại chưa giúp tăng hạng.
Khoản thu một phần của đơn đã hoàn thành chỉ góp phần chi tiêu tương ứng.
Hoàn tiền có thể làm giảm hạng; hệ thống xét lại khi báo giá và tạo đơn.
Phân nhóm trong báo cáo CRM vẫn theo bộ lọc báo cáo, không dùng làm quyền hưởng
khuyến mãi và không nên coi là một hạng thành viên cố định.

Khách được chỉ định được kiểm tra bằng danh tính backend xác thực. Người khác
biết mã vẫn không dùng được. Danh sách khách nhận mã chỉ có API nhân viên đọc;
API khách không trả mã riêng của người khác hoặc mã khách nhận ưu đãi.

## Bảng và API

Giữ VOUCHER làm quy tắc có mã để không di chuyển liên kết lượt dùng/đơn cũ:

- CHUONG_TRINH_KHUYEN_MAI 1–n VOUCHER.
- VOUCHER thêm pham_vi_san_pham, doi_tuong_ap_dung, so_thang_xet_hang.
- KHUYEN_MAI_SAN_PHAM liên kết quy tắc với SKU.
- HANG_KHACH_HANG cấu hình tên hạng và ngưỡng.
- KHUYEN_MAI_HANG_KHACH và KHUYEN_MAI_KHACH_HANG liên kết đối tượng hưởng.

API nhân viên (NHAN_VIEN), yêu cầu Origin cho ghi:

- GET /api/staff/promotions/rules/{id}: cấu hình và các danh sách đối tượng.
- POST /api/staff/promotions/rules: tạo toàn bộ trong một transaction.
- PUT /api/staff/promotions/rules/{id}: thay thế toàn bộ cấu hình/danh sách.
- /api/data/customer-tiers: tra cứu, tạo và sửa cấu hình hạng.

Body quy tắc gồm voucher (các trường scalar), product_skus, customer_ids và
tier_ids. Mỗi danh sách tối đa 100 mã khác nhau. Khi đổi phạm vi, các danh sách
không còn dùng được gửi rỗng và thay thế cùng transaction. Chỉ báo lưu thành
công khi backend trả đầy đủ cấu hình đã lưu; lỗi giữ bản nháp để thử lại.

customer_voucher_choices_v3 trả thêm product_skus và audience_label, không trả
danh sách khách. API/RPC v1/v2 giữ cấu trúc cũ và cũng lọc quyền hưởng mã.
Checkout online, nhận tại cửa hàng và bán tại quầy kiểm tra lại cùng điều kiện.

## Quota và lịch sử

Thống nhất theo chính sách đã ghi trong USER-COMMERCE-LOGIC: hủy đơn không
hoàn lượt mã đã dùng. Đếm cả bản ghi SU_DUNG_VOUCHER đã chuyển DA_HUY. Đây là
sửa phần checkout online trước đây chỉ đếm DA_AP_DUNG; bán tại quầy đã đếm
toàn bộ. Không sửa lại các bản ghi sử dụng cũ.

Giữ khóa voucher, idempotency, transaction tạo đơn/hóa đơn, phân bổ kho và
ownership. Báo giá/chọn mã không giữ hàng hoặc trừ lượt. Thay quy tắc không
tính lại đơn, hóa đơn hoặc số tiền lịch sử.

## Migration và kiểm thử

Migration: Backend/migrations/20261123095410_unified_promotion_rules.sql.
Mở rộng kỳ lịch: Backend/migrations/20261123105846_promotion_customer_calendar.sql,
đã áp trên Phub ngày 23/11/2026. Chỉ bổ sung trường/hàm; checksum đơn, dòng đơn,
hóa đơn, thanh toán, tồn kho và các trường voucher cũ không đổi sau migration.
Đã kiểm tra chạy hai lần trên PostgreSQL RAM biệt lập. RLS bật trên các bảng
mới; chỉ service_role có quyền bảng/RPC, không mở truy cập trực tiếp cho browser.

- Backend/tests/unified-promotion-rules-sql.test.cjs: SKU/loại/toàn đơn, mức tối
  thiểu, khách riêng, dữ liệu không lộ qua API cũ/mới, xét hạng/kỳ/thu/hoàn/demo,
  quote cũ bị từ chối khi đổi đối tượng, VAT, nhiều kho, tại quầy, quota, replay,
  rollback và lịch sử hóa đơn.
- Backend/tests/test_promotion_rules.py: quyền, Origin, validation, danh tính
  nhân viên và gọi RPC nguyên tử.
- ui/adminUI/tests/promotion-rules.e2e.cjs: form desktop/mobile, giữ nháp sau
  lỗi, chọn SKU/khách/hạng, đổi phạm vi và xem chi tiết (mock API).
- ui/userUI/Frontend/tests/checkout-voucher.e2e.cjs và voucher-category.test.cjs:
  phạm vi SKU, mã cá nhân, không khớp sản phẩm, báo giá và lựa chọn cũ.

Không dùng đơn, thanh toán hay voucher thật để thử ghi dữ liệu.

Đã áp migration lên Supabase **Phub** ngày 23/11/2026, cùng phiên bản migration
20261123095410 trong repo. Kiểm tra chỉ đọc sau áp dụng: RPC danh sách hoạt động,
ba hạng cấu hình có sẵn, RLS/ACL các bảng mới đúng. Đối chiếu checksum trước/sau
không đổi dữ liệu cũ: 74 đơn, 101 dòng đơn, 44 hóa đơn, 33 giao dịch thanh toán,
372 dòng tồn kho, 8 lượt sử dụng và các trường cũ của 8 voucher. Không tạo
voucher hoặc đơn thử trên database này. Backend và hai UI cần deploy mã mới
để sử dụng đầy đủ form và metadata; áp SQL không tự deploy ứng dụng Render.

Kết quả kiểm chứng phiên này: 1.597 test Python đạt; ba bộ SQL biệt lập đạt;
34 test gateway/phạm vi voucher đạt; form mới kiểm tra tại 1440×1000 và
390×844, checkout tại desktop/mobile bằng API fixtures, hai bài hồi quy giao
diện voucher cũ đạt. Typecheck ba UI, lint các tệp user UI sửa và build
production cả admin, nhân viên, khách hàng đều đạt. Không dùng các kết quả
này thay cho việc kiểm tra lại khi có thay đổi tiếp theo.

Kỳ lịch đã kiểm tra bằng PostgreSQL biệt lập: biên quý/tháng/ngày, ngày cuối
kỳ, giờ đầu/cuối, múi giờ Việt Nam, giữ kỳ cũ, chống lưu khoảng sai và áp dụng
ở quote/checkout/tại quầy. Kết quả cập nhật: 1.612 test Python đạt, 6 test chuyển
đổi ngày trên UI đạt, form desktop/mobile chọn và tải lại đủ các kiểu kỳ đạt.
