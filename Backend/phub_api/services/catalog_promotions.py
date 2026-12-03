"""Public catalog promotion evaluation, aligned with checkout voucher rules."""
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import os
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from phub_api.models.errors import CatalogError
from phub_api.models.text import clean_text
from phub_api.schemas.catalog import ProductPromotion

CENT = Decimal("0.01")
WHOLE = Decimal("1")
HUNDRED = Decimal("100")
SCOPE_RANK = {"PRODUCT": 0, "CATEGORY": 1, "ALL": 2}


@dataclass(frozen=True)
class PublicPromotionRule:
    voucher_id: int
    promotion_id: int
    promotion_name: str
    voucher_code: str
    discount_type: Literal["PHAN_TRAM", "SO_TIEN"]
    discount_value: Decimal
    maximum_discount: Decimal | None
    minimum_order: Decimal
    scope: Literal["ALL", "CATEGORY", "PRODUCT"]
    category_id: str | None
    product_skus: frozenset[str]
    ends_at: str


def promotion_local_now(zone_factory=ZoneInfo) -> datetime:
    """Return naive wall-clock time in CHECKOUT_PROMOTION_TIMEZONE (matches DB timestamps)."""
    zone_name = os.getenv("CHECKOUT_PROMOTION_TIMEZONE", "Asia/Ho_Chi_Minh")
    try:
        zone = zone_factory(zone_name)
    except ZoneInfoNotFoundError:
        if zone_name not in {"Asia/Ho_Chi_Minh", "Asia/Saigon", "Asia/Bangkok"}:
            raise CatalogError(503, "DATA_SERVICE_UNAVAILABLE", "Chưa cấu hình múi giờ khuyến mãi hợp lệ.") from None
        zone = timezone(timedelta(hours=7))
    return datetime.now(zone).replace(tzinfo=None)


def effective_price(product) -> Decimal:
    promotion = getattr(product, "promotion", None)
    return promotion.discounted_price if promotion is not None else product.price


def _parse_decimal(value) -> Decimal | None:
    if value is None:
        return None
    try:
        parsed = Decimal(str(value))
    except (InvalidOperation, ValueError, TypeError):
        return None
    return parsed if parsed.is_finite() else None


def _parse_local_datetime(value) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed.replace(tzinfo=None)


def load_active_public_promotions(repository, local_now: datetime | None = None) -> list[PublicPromotionRule]:
    if not hasattr(repository, "active_public_promotions"):
        return []
    now = local_now if local_now is not None else promotion_local_now()
    rows = repository.active_public_promotions(now.isoformat())
    if not rows:
        return []

    candidates: list[tuple[dict, dict, int | None]] = []
    limited_ids: list[int] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        if row.get("trang_thai", "HOAT_DONG") != "HOAT_DONG":
            continue
        if row.get("doi_tuong_ap_dung", "TAT_CA") != "TAT_CA":
            continue
        promo = row.get("promotion")
        if not isinstance(promo, dict) or promo.get("trang_thai", "HOAT_DONG") != "HOAT_DONG":
            continue
        starts_at = _parse_local_datetime(promo.get("ngay_bat_dau"))
        ends_at = _parse_local_datetime(promo.get("ngay_ket_thuc"))
        if starts_at is not None and now < starts_at:
            continue
        if ends_at is not None and now > ends_at:
            continue

        total_limit = row.get("gioi_han_tong_luot")
        if total_limit is not None:
            if not isinstance(total_limit, int) or isinstance(total_limit, bool) or total_limit <= 0:
                continue
            voucher_id = row.get("ma_voucher")
            if isinstance(voucher_id, int) and not isinstance(voucher_id, bool):
                limited_ids.append(voucher_id)
        candidates.append((row, promo, total_limit))

    usage_counts: Counter[int] = Counter()
    if limited_ids and hasattr(repository, "voucher_usage_rows"):
        for usage in repository.voucher_usage_rows(limited_ids):
            if isinstance(usage, dict) and isinstance(usage.get("ma_voucher"), int):
                usage_counts[usage["ma_voucher"]] += 1

    rules: list[PublicPromotionRule] = []
    for row, promo, total_limit in candidates:
        voucher_id = row.get("ma_voucher")
        promotion_id = promo.get("ma_ctkm", row.get("ma_ctkm"))
        if not isinstance(voucher_id, int) or isinstance(voucher_id, bool):
            continue
        if not isinstance(promotion_id, int) or isinstance(promotion_id, bool):
            continue
        if total_limit is not None and usage_counts.get(voucher_id, 0) >= total_limit:
            continue

        discount_type = row.get("loai_giam")
        if discount_type not in {"PHAN_TRAM", "SO_TIEN"}:
            continue
        discount_value = _parse_decimal(row.get("gia_tri_giam"))
        if discount_value is None or discount_value <= 0:
            continue
        if discount_type == "PHAN_TRAM" and discount_value > HUNDRED:
            continue
        maximum_discount = _parse_decimal(row.get("giam_toi_da")) if discount_type == "PHAN_TRAM" else None
        if maximum_discount is not None and maximum_discount <= 0:
            continue
        minimum_order = _parse_decimal(row.get("gia_tri_don_toi_thieu"))
        if minimum_order is None or minimum_order < 0:
            minimum_order = Decimal("0.00")

        raw_code = row.get("ma_code")
        raw_name = promo.get("ten_chuong_trinh")
        if not isinstance(raw_code, str) or not isinstance(raw_name, str):
            continue
        try:
            voucher_code = clean_text(raw_code).upper()
            promotion_name = clean_text(raw_name)
        except ValueError:
            continue
        if not voucher_code or not promotion_name:
            continue

        product_scope = row.get("pham_vi_san_pham", "THEO_LOAI")
        category_id = row.get("ma_loai_sp_ap_dung")
        if product_scope == "SAN_PHAM":
            raw_products = row.get("products")
            skus = frozenset(
                item["sku"] for item in raw_products
                if isinstance(item, dict) and isinstance(item.get("sku"), str) and item["sku"].strip()
            ) if isinstance(raw_products, list) else frozenset()
            if not skus:
                continue
            scope: Literal["ALL", "CATEGORY", "PRODUCT"] = "PRODUCT"
            category_id = None
        elif isinstance(category_id, str) and category_id.strip():
            scope = "CATEGORY"
            skus = frozenset()
        else:
            scope = "ALL"
            category_id = None
            skus = frozenset()

        ends_at_text = str(promo.get("ngay_ket_thuc") or "")
        rules.append(PublicPromotionRule(
            voucher_id=voucher_id,
            promotion_id=promotion_id,
            promotion_name=promotion_name,
            voucher_code=voucher_code,
            discount_type=discount_type,
            discount_value=discount_value,
            maximum_discount=maximum_discount,
            minimum_order=minimum_order,
            scope=scope,
            category_id=category_id,
            product_skus=skus,
            ends_at=ends_at_text,
        ))
    return rules


def best_promotion_for_product(product, rules: list[PublicPromotionRule]) -> ProductPromotion | None:
    price = product.price
    if not rules or price <= 0:
        return None
    best_key: tuple[Decimal, int, str, str] | None = None
    best_result: ProductPromotion | None = None

    for rule in rules:
        if price < rule.minimum_order:
            continue
        if rule.scope == "PRODUCT" and product.sku not in rule.product_skus:
            continue
        if rule.scope == "CATEGORY" and product.category.id != rule.category_id:
            continue

        capped = False
        if rule.discount_type == "PHAN_TRAM":
            raw_discount = (price * rule.discount_value / HUNDRED).quantize(CENT, rounding=ROUND_HALF_UP)
            if rule.maximum_discount is not None and raw_discount > rule.maximum_discount:
                discount = rule.maximum_discount.quantize(CENT, rounding=ROUND_HALF_UP)
                capped = True
            else:
                discount = raw_discount
        else:
            discount = rule.discount_value.quantize(CENT, rounding=ROUND_HALF_UP)

        clamped_to_price = discount >= price
        if clamped_to_price:
            discount = price.quantize(CENT, rounding=ROUND_HALF_UP)
        if discount <= 0:
            continue

        discounted_price = (price - discount).quantize(CENT, rounding=ROUND_HALF_UP)
        if rule.discount_type == "PHAN_TRAM" and not capped and not clamped_to_price:
            percent = int(rule.discount_value.quantize(WHOLE, rounding=ROUND_HALF_UP))
        else:
            percent = int(((discount * HUNDRED) / price).quantize(WHOLE, rounding=ROUND_HALF_UP))
        percent = min(100, max(1, percent))

        key = (-discount, SCOPE_RANK[rule.scope], rule.ends_at, rule.voucher_code)
        if best_key is None or key < best_key:
            best_key = key
            best_result = ProductPromotion(
                discounted_price=discounted_price,
                discount_amount=discount,
                discount_percent=percent,
                voucher_code=rule.voucher_code,
                promotion_id=rule.promotion_id,
                promotion_name=rule.promotion_name,
                discount_type=rule.discount_type,
                scope=rule.scope,
            )
    return best_result


def attach_promotions(products, rules: list[PublicPromotionRule]):
    if not rules:
        return products
    for product in products:
        product.promotion = best_promotion_for_product(product, rules)
    return products
