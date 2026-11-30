"""Calendar periods are stored as half-open instants in Vietnam time."""
from datetime import datetime, timedelta, timezone
import re

from fastapi import HTTPException


VIETNAM = timezone(timedelta(hours=7))
PERIOD_FIELDS = ("xet_hang_tu_luc", "xet_hang_den_luc", "gio_xet_hang_tu", "gio_xet_hang_den")


def validate_spending_period(data):
    mode = data.get("kieu_ky_xet_hang", "GAN_NHAT")
    if mode == "GAN_NHAT":
        if any(data.get(field) is not None for field in PERIOD_FIELDS):
            raise HTTPException(422, "Kỳ toàn thời gian/tháng gần nhất không dùng ngày hoặc khung giờ cụ thể.")
        return
    if mode not in {"QUY", "THANG", "NGAY", "KHUNG_GIO"} or data.get("so_thang_xet_hang") is not None:
        raise HTTPException(422, "Chọn một kiểu kỳ xét chi tiêu; không kết hợp với số tháng gần nhất.")
    try:
        start, end = (datetime.fromisoformat(data[field]) for field in PERIOD_FIELDS[:2])
        if start.tzinfo is None or end.tzinfo is None:
            raise ValueError
        start, end = start.astimezone(VIETNAM), end.astimezone(VIETNAM)
        if start >= end or any((value.hour, value.minute, value.second, value.microsecond) != (0, 0, 0, 0) for value in (start, end)):
            raise ValueError
        if mode in {"QUY", "THANG"}:
            months = 3 if mode == "QUY" else 1
            if start.day != 1 or (mode == "QUY" and start.month not in {1, 4, 7, 10}):
                raise ValueError
            index = start.year * 12 + start.month - 1 + months
            if end != start.replace(year=index // 12, month=index % 12 + 1):
                raise ValueError
    except (ValueError, TypeError, KeyError):
        raise HTTPException(422, "Khoảng xét chi tiêu không hợp lệ. Quý/tháng phải đúng lịch; ngày bắt đầu phải trước mốc kết thúc, theo giờ Việt Nam.") from None
    hours = [data.get(field) for field in PERIOD_FIELDS[2:]]
    if mode == "KHUNG_GIO":
        if (not all(isinstance(value, str) and re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value) for value in hours)
                or hours[0] >= hours[1]):
            raise HTTPException(422, "Chọn giờ bắt đầu và kết thúc trong ngày; giờ kết thúc phải sau giờ bắt đầu.")
    elif any(value is not None for value in hours):
        raise HTTPException(422, "Chỉ kiểu khung giờ mới dùng giới hạn giờ trong ngày.")
