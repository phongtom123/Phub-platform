from copy import deepcopy
from datetime import datetime, timedelta

import pytest


def promo_row(
    *,
    voucher_id=1,
    promotion_id=10,
    name="Khuyến mãi tháng 12",
    code="SALE10",
    discount_type="PHAN_TRAM",
    value="10.00",
    maximum=None,
    minimum="0.00",
    total_limit=None,
    scope="THEO_LOAI",
    category_id=None,
    skus=None,
    audience="TAT_CA",
    voucher_status="HOAT_DONG",
    promo_status="HOAT_DONG",
    start_offset_days=-1,
    end_offset_days=5,
):
    now = datetime.now().replace(microsecond=0)
    return {
        "ma_voucher": voucher_id,
        "ma_ctkm": promotion_id,
        "ma_code": code,
        "loai_giam": discount_type,
        "gia_tri_giam": value,
        "giam_toi_da": maximum,
        "gia_tri_don_toi_thieu": minimum,
        "gioi_han_tong_luot": total_limit,
        "ma_loai_sp_ap_dung": category_id,
        "pham_vi_san_pham": scope,
        "trang_thai": voucher_status,
        "doi_tuong_ap_dung": audience,
        "promotion": {
            "ma_ctkm": promotion_id,
            "ten_chuong_trinh": name,
            "ngay_bat_dau": (now + timedelta(days=start_offset_days)).isoformat(),
            "ngay_ket_thuc": (now + timedelta(days=end_offset_days)).isoformat(),
            "trang_thai": promo_status,
        },
        "products": [{"sku": sku} for sku in (skus or [])],
    }


def test_public_catalog_attaches_best_discount_across_scopes_without_stacking(catalog_client, product_row):
    client, state, requests, _ = catalog_client
    pc = {
        **deepcopy(product_row),
        "ma_sp": "SP_PC", "sku": "SKU_PC", "gia_ban_hien_tai": "10990000.00",
        "category": {"ma_loai_sp": "L_DESKTOP", "ten_loai_sp": "PC", "trang_thai": 1},
    }
    part = {
        **deepcopy(product_row),
        "ma_sp": "SP_PART", "sku": "SKU_PART", "gia_ban_hien_tai": "500000.00",
        "category": {"ma_loai_sp": "L_LINHKIEN", "ten_loai_sp": "Linh kiện", "trang_thai": 1},
    }
    state["rows"] = [pc, part]
    state["total"] = 2
    state["promotions"] = [
        # Whole-order 2% = 219,800 on PC; below minimum on part
        promo_row(voucher_id=1, code="ORDER2", value="2.00", minimum="1000000.00"),
        # Fixed 300,000 on PC SKU -> beats ORDER2 on PC (10,990,000 -> 10,690,000, ~3%)
        promo_row(voucher_id=2, code="PC300K", discount_type="SO_TIEN", value="300000.00", scope="SAN_PHAM", skus=["SKU_PC"]),
        # Category 10% capped at 40,000 on L_LINHKIEN -> 500,000 -> 460,000 (8%)
        promo_row(voucher_id=3, code="PART10", discount_type="PHAN_TRAM", value="10.00", maximum="40000.00", category_id="L_LINHKIEN"),
    ]

    response = client.get("/api/catalog/products")
    assert response.status_code == 200
    items = {item["id"]: item for item in response.json()["items"]}

    assert items["SP_PC"]["price"] == "10990000.00"
    assert items["SP_PC"]["promotion"] == {
        "discounted_price": "10690000.00",
        "discount_amount": "300000.00",
        "discount_percent": 3,
        "voucher_code": "PC300K",
        "promotion_id": 10,
        "promotion_name": "Khuyến mãi tháng 12",
        "discount_type": "SO_TIEN",
        "scope": "PRODUCT",
    }

    assert items["SP_PART"]["price"] == "500000.00"
    assert items["SP_PART"]["promotion"] == {
        "discounted_price": "460000.00",
        "discount_amount": "40000.00",
        "discount_percent": 8,
        "voucher_code": "PART10",
        "promotion_id": 10,
        "promotion_name": "Khuyến mãi tháng 12",
        "discount_type": "PHAN_TRAM",
        "scope": "CATEGORY",
    }

    voucher_reqs = [req for req in requests if req.url.path.endswith("/VOUCHER")]
    assert voucher_reqs
    params = voucher_reqs[-1].url.params
    assert params["trang_thai"] == "eq.HOAT_DONG"
    assert params["doi_tuong_ap_dung"] == "eq.TAT_CA"
    assert params["promotion.trang_thai"] == "eq.HOAT_DONG"


def test_detail_endpoint_attaches_promotion_and_minimum_order_guard(catalog_client, product_row):
    client, state, _, _ = catalog_client
    state["rows"] = [{**deepcopy(product_row), "ma_sp": "SP001", "sku": "SKU1", "gia_ban_hien_tai": "900000.00"}]
    state["promotions"] = [
        promo_row(voucher_id=1, code="MIN1M", discount_type="SO_TIEN", value="100000.00", minimum="1000000.00"),
    ]
    assert client.get("/api/catalog/products/SP001").json()["promotion"] is None

    state["rows"][0]["gia_ban_hien_tai"] = "1000000.00"
    detail = client.get("/api/catalog/products/SP001").json()
    assert detail["price"] == "1000000.00"
    assert detail["promotion"]["discounted_price"] == "900000.00"
    assert detail["promotion"]["discount_percent"] == 10
    assert detail["promotion"]["voucher_code"] == "MIN1M"


def test_exhausted_quota_private_audience_and_expired_rules_are_excluded(catalog_client, product_row):
    client, state, _, _ = catalog_client
    state["rows"] = [{**deepcopy(product_row), "gia_ban_hien_tai": "10000000.00"}]
    state["promotions"] = [
        # Exhausted total quota (2 uses: 1 DA_AP_DUNG + 1 DA_HUY still counts per policy)
        promo_row(voucher_id=1, code="LIMITED50", value="50.00", total_limit=2),
        # Private & tier rules must never leak into public catalog
        promo_row(voucher_id=2, code="VIP40", value="40.00", audience="HANG_KHACH"),
        promo_row(voucher_id=3, code="PERSONAL30", value="30.00", audience="CA_NHAN"),
        # Expired or draft campaigns ignored
        promo_row(voucher_id=4, code="OLD25", value="25.00", start_offset_days=-10, end_offset_days=-1),
        promo_row(voucher_id=5, code="FUTURE25", value="25.00", start_offset_days=2, end_offset_days=5),
        promo_row(voucher_id=6, code="DRAFT25", value="25.00", promo_status="NHAP"),
        # Valid fallback rule
        promo_row(voucher_id=7, code="PUBLIC5", value="5.00"),
    ]
    state["voucher_uses"] = [
        {"ma_voucher": 1, "trang_thai": "DA_AP_DUNG"},
        {"ma_voucher": 1, "trang_thai": "DA_HUY"},
    ]

    product = client.get("/api/catalog/products/SP001").json()
    assert product["promotion"]["voucher_code"] == "PUBLIC5"
    assert product["promotion"]["discounted_price"] == "9500000.00"
    assert product["promotion"]["discount_percent"] == 5


def test_tie_breaking_prefers_narrower_scope_then_earlier_expiry_then_code(catalog_client, product_row):
    client, state, _, _ = catalog_client
    state["rows"] = [{
        **deepcopy(product_row), "ma_sp": "SP1", "sku": "SKU1", "gia_ban_hien_tai": "2000000.00",
        "category": {"ma_loai_sp": "L_DESKTOP", "ten_loai_sp": "PC", "trang_thai": 1},
    }]
    state["promotions"] = [
        promo_row(voucher_id=1, code="ALL200", discount_type="SO_TIEN", value="200000.00", end_offset_days=2),
        promo_row(voucher_id=2, code="CAT200", discount_type="SO_TIEN", value="200000.00", category_id="L_DESKTOP", end_offset_days=2),
        promo_row(voucher_id=3, code="SKU200_LATE", discount_type="SO_TIEN", value="200000.00", scope="SAN_PHAM", skus=["SKU1"], end_offset_days=10),
        promo_row(voucher_id=4, code="SKU200_SOON", discount_type="SO_TIEN", value="200000.00", scope="SAN_PHAM", skus=["SKU1"], end_offset_days=3),
    ]
    promo = client.get("/api/catalog/products/SP1").json()["promotion"]
    assert promo["voucher_code"] == "SKU200_SOON"
    assert promo["scope"] == "PRODUCT"


@pytest.mark.parametrize("price,discount,expected_price,expected_percent", [
    ("10000000.00", "10000.00", "9990000.00", 1),   # 0.1% clamps to 1%, never -0%
    ("500000.00", "700000.00", "0.00", 100),        # discount capped at product price
])
def test_discount_percent_clamping_and_full_discount_floor(catalog_client, product_row, price, discount, expected_price, expected_percent):
    client, state, _, _ = catalog_client
    state["rows"] = [{**deepcopy(product_row), "gia_ban_hien_tai": price}]
    state["promotions"] = [promo_row(voucher_id=1, code="FIX", discount_type="SO_TIEN", value=discount)]
    promo = client.get("/api/catalog/products/SP001").json()["promotion"]
    assert promo["discounted_price"] == expected_price
    assert promo["discount_percent"] == expected_percent


def test_price_filter_sort_advanced_search_and_facets_use_effective_discounted_price(catalog_client, product_row):
    client, state, _, _ = catalog_client
    # P1: listed 1,000,000 -> discounted 50% = 500,000
    # P2: listed 800,000 -> no discount = 800,000
    # P3: listed 600,000 -> no discount = 600,000
    state["rows"] = [
        {**deepcopy(product_row), "ma_sp": "P1", "sku": "SKU1", "ten_sp": "Card A", "thuong_hieu": "Alpha", "gia_ban_hien_tai": "1000000.00"},
        {**deepcopy(product_row), "ma_sp": "P2", "sku": "SKU2", "ten_sp": "Card B", "thuong_hieu": "Beta", "gia_ban_hien_tai": "800000.00"},
        {**deepcopy(product_row), "ma_sp": "P3", "sku": "SKU3", "ten_sp": "Card C", "thuong_hieu": "Gamma", "gia_ban_hien_tai": "600000.00"},
    ]
    state["total"] = 3
    state["promotions"] = [
        promo_row(voucher_id=1, code="HALF_P1", value="50.00", scope="SAN_PHAM", skus=["SKU1"]),
    ]

    asc = client.get("/api/catalog/products", params={"sort": "price-asc"}).json()
    assert [item["id"] for item in asc["items"]] == ["P1", "P3", "P2"]

    desc = client.get("/api/catalog/products", params={"sort": "price-desc"}).json()
    assert [item["id"] for item in desc["items"]] == ["P2", "P3", "P1"]

    filtered = client.get("/api/catalog/products", params={"max_price": "550000"}).json()
    assert [item["id"] for item in filtered["items"]] == ["P1"]
    assert filtered["pagination"]["total"] == 1

    advanced = client.get("/api/catalog/products", params={"advanced": "true", "q": "Card AND giá<=550000"}).json()
    assert [item["id"] for item in advanced["items"]] == ["P1"]

    facets = client.get("/api/catalog/facets", params={"max_price": "550000"}).json()
    assert facets["total"] == 1
    assert {brand["value"]: brand["count"] for brand in facets["brands"]} == {"Alpha": 1, "Beta": 0, "Gamma": 0}
