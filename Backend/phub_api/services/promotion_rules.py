from datetime import datetime, timezone

from fastapi import HTTPException

from phub_api.services.tables import access, read_payload, validate_combined


class PromotionRulesService:
    def __init__(self, repository, user):
        self.repository, self.user = repository, user

    def checked(self, result):
        if not isinstance(result, dict):
            raise RuntimeError("Invalid promotion rule result")
        if "error" in result:
            code = result["error"].get("code")
            errors = {
                "FORBIDDEN": (403, "Bạn không có quyền quản lý khuyến mãi."),
                "NOT_FOUND": (404, "Không tìm thấy quy tắc khuyến mãi."),
                "VALIDATION_ERROR": (422, "Kiểm tra phạm vi, danh sách sản phẩm/khách và các điều kiện khuyến mãi."),
                "DUPLICATE_CODE": (409, "Mã khuyến mãi đã tồn tại."),
            }
            if code not in errors:
                raise RuntimeError("Unknown promotion rule error")
            raise HTTPException(*errors[code])
        return result

    def read(self, voucher_id):
        access("vouchers", self.user)
        return self.checked(self.repository.read(self.user.account_id, voucher_id))

    def save(self, request, voucher_id=None):
        access("vouchers", self.user, write=True)
        # Full replacement, so scope and recipient lists change atomically.
        values = read_payload(request.voucher, "vouchers", False)
        validate_combined("vouchers", values, self.user)
        product_scope = values.get("pham_vi_san_pham", "THEO_LOAI")
        audience = values.get("doi_tuong_ap_dung", "TAT_CA")
        if ((product_scope == "SAN_PHAM") != bool(request.product_skus)
                or (audience == "CA_NHAN") != bool(request.customer_ids)
                or (audience == "HANG_KHACH") != bool(request.tier_ids)
                or (product_scope == "SAN_PHAM" and values.get("ma_loai_sp_ap_dung") is not None)):
            raise HTTPException(422, "Chọn đúng danh sách sản phẩm, hạng khách hoặc khách được chỉ định cho phạm vi đã chọn.")
        values["ngay_tao"] = datetime.now(timezone.utc).isoformat()
        payload = {**request.model_dump(mode="json"), "voucher": values}
        return self.checked(self.repository.save(self.user.account_id, voucher_id, payload))
