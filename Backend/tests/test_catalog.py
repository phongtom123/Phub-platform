import importlib.util
import json
import re
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace
from urllib.parse import quote

import httpx
import pytest
from fastapi.testclient import TestClient
from postgrest.exceptions import APIError

from phub_api.services.catalog import specifications_from_text
from phub_api.services.catalog import CatalogService


def last_product_request(requests):
    return [request for request in requests if request.url.path.endswith("/SAN_PHAM")][-1]


def test_public_list_contract_and_database_visibility_filters(catalog_client):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products")
    assert response.status_code == 200
    body = response.json()
    assert body["pagination"] == {"page": 1, "page_size": 20, "total": 1, "total_pages": 1}
    product = body["items"][0]
    assert product["price"] == "15990000.00"
    assert product["currency"] == "VND"
    assert product["category"] == {"id": "LAPTOP", "name": "Laptop"}
    assert product["subcategory"] == {"id": "LAPTOP_GENERAL", "name": "Laptop phổ thông"}
    assert product["images"] == [{"url": "https://example.test/msi.jpg", "alt": "Laptop MSI Modern"}]
    assert product["specifications"] == [{"label": "CPU", "value": "Core i5"}, {"label": "RAM", "value": "16 GB"}]
    assert "gia_nhap" not in product and "trang_thai" not in product
    params = requests[0].url.params
    assert params["trang_thai"] == "eq.1"
    assert params["category.trang_thai"] == "eq.1"
    assert params["subcategory.trang_thai"] == "eq.1"
    assert "LOAI_SP!inner" in params["select"]
    assert "MEDIA!MEDIA_product_fkey" in params["select"]
    assert "SAN_PHAM_MEDIA" not in params["select"]
    assert "gia_ban_hien_tai::text" in params["select"]
    assert "gia_nhap" not in params["select"] and "*" not in params["select"]
    assert params["order"] == "ma_sp.asc"
    assert requests[0].headers["prefer"] == "count=exact"


def test_product_gallery_uses_direct_media_primary_then_position(catalog_client):
    client, state, _, _ = catalog_client
    state["rows"][0]["product_media"] = [
        {"thu_tu": 2, "la_anh_chinh": False,
         "ma_media": "00000000-0000-0000-0000-000000000002", "url": " https://example.test/back.jpg ", "alt_text": "Mặt sau"},
        {"thu_tu": 1, "la_anh_chinh": False,
         "ma_media": "00000000-0000-0000-0000-000000000001", "url": "https://example.test/side.jpg", "alt_text": None},
        {"thu_tu": 0, "la_anh_chinh": True,
         "ma_media": "00000000-0000-0000-0000-000000000000", "url": "https://example.test/front.jpg", "alt_text": "Mặt trước"},
    ]
    images = client.get("/api/catalog/products/SP001").json()["images"]
    assert images == [
        {"url": "https://example.test/front.jpg", "alt": "Mặt trước"},
        {"url": "https://example.test/side.jpg", "alt": "Laptop MSI Modern"},
        {"url": "https://example.test/back.jpg", "alt": "Mặt sau"},
    ]


@pytest.mark.parametrize("search", ["mSi", "MSI-001", 'a,b).or(trang_thai.eq.0)', '100%_* (a) "b" \\ c', "Máy tính"])
def test_search_is_a_quoted_literal_on_name_or_sku(catalog_client, search):
    client, _, requests, _ = catalog_client
    assert client.get("/api/catalog/products", params={"q": search}).status_code == 200
    product_req = last_product_request(requests)
    value = product_req.url.params["or"]
    decoder = json.JSONDecoder()
    prefix = "(ten_sp.imatch."
    assert value.startswith(prefix)
    name_pattern, end = decoder.raw_decode(value[len(prefix):])
    suffix = value[len(prefix) + end:]
    assert suffix.startswith(",sku.imatch.")
    sku_pattern, end = decoder.raw_decode(suffix[len(",sku.imatch."):])
    assert suffix[len(",sku.imatch.") + end:] == ")"
    assert name_pattern == sku_pattern == re.escape(search)
    assert re.search(name_pattern, search.swapcase(), re.IGNORECASE)
    assert product_req.url.params["trang_thai"] == "eq.1"


def test_advanced_search_supports_boolean_terms_and_inclusive_price_ranges(catalog_client):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products", params={
        "advanced": "true", "q": "MSI AND giá>=15990000 AND giá<=15990000",
    })
    assert response.status_code == 200
    assert [product["id"] for product in response.json()["items"]] == ["SP001"]
    assert "or" not in requests[-1].url.params

    response = client.get("/api/catalog/products", params={
        "advanced": "true", "q": "MSI AND giá>=15990000.01",
    })
    assert response.status_code == 200
    assert response.json()["items"] == []


def test_space_separated_search_terms_match_independently(catalog_client, product_row):
    client, state, _, _ = catalog_client
    state["rows"] = [
        {**product_row, "ma_sp": "SP4070", "sku": "PC-GAMING", "ten_sp": "Gaming desktop RTX 4070"},
        {**product_row, "ma_sp": "SP4080", "sku": "DESKTOP", "ten_sp": "Gaming desktop RTX 4080"},
    ]
    state["total"] = 2
    response = client.get("/api/catalog/products", params={"advanced": "true", "q": "PC 4070"})
    assert response.status_code == 200
    assert [product["id"] for product in response.json()["items"]] == ["SP4070"]


def test_invalid_advanced_search_is_rejected_before_database(catalog_client):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products", params={"advanced": "true", "q": "MSI AND"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert requests == []


def test_advanced_search_also_scopes_catalog_facets(catalog_client):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/facets", params={
        "advanced": "true", "q": "MSI AND giá>=15990000",
    })
    assert response.status_code == 200
    assert response.json()["total"] == 1
    assert "or" not in requests[-1].url.params


def test_combined_filters_and_price_sort_before_pagination(catalog_client):
    client, state, requests, _ = catalog_client
    state["total"] = 21
    response = client.get("/api/catalog/products", params=[
        ("q", " MSI "), ("category_id", " LAPTOP "), ("category_id", "PC"),
        ("brand", "MSI"), ("sort", "price-desc"), ("page", "2"), ("page_size", "10"),
    ])
    assert response.status_code == 200
    assert response.json()["pagination"] == {"page": 2, "page_size": 10, "total": 21, "total_pages": 3}
    params = requests[-1].url.params
    assert params["ma_loai_sp"] == 'in.("LAPTOP","PC")'
    assert params["thuong_hieu"] == "eq.MSI"
    assert params["order"] == "gia_ban_hien_tai.desc,ma_sp.asc"
    assert params["offset"] == "10" and params["limit"] == "10"


def test_price_ascending_has_stable_tie_breaker(catalog_client):
    client, _, requests, _ = catalog_client
    assert client.get("/api/catalog/products", params={"sort": "price-asc"}).status_code == 200
    assert requests[-1].url.params["order"] == "gia_ban_hien_tai.asc,ma_sp.asc"


def test_category_ids_with_reserved_characters_cannot_add_filters(catalog_client):
    client, _, requests, _ = catalog_client
    category = 'A,B).or(x.eq.1)"\\'
    assert client.get("/api/catalog/products", params={"category_id": category}).status_code == 200
    raw = last_product_request(requests).url.params["ma_loai_sp"]
    assert json.loads(raw[len("in.("):-1]) == category


@pytest.mark.parametrize("params", [
    {"page": "0"}, {"page": "-1"}, {"page": "1.5"}, {"page": "abc"},
    {"page_size": "0"}, {"page_size": "101"}, {"page_size": "x"},
    {"sort": "gia_nhap"}, {"q": "x" * 101}, {"brand": "x" * 101},
    {"q": "a\x00b"}, {"category_id": ""}, {"category_id": "x" * 101},
    {"category_id": [str(i) for i in range(21)]}, {"internal_flag": "true"},
    {"subcategory_id": ""}, {"subcategory_id": "x" * 101},
    {"subcategory_id": [str(i) for i in range(51)]},
])
def test_validation_returns_consistent_errors_without_database_query(catalog_client, params):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products", params=params)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert error["details"] and set(error["details"][0]) == {"field", "message"}
    assert "detail" not in response.json()
    assert requests == []


def test_blank_optional_filters_are_ignored(catalog_client):
    client, _, requests, _ = catalog_client
    assert client.get("/api/catalog/products", params={"q": "  ", "brand": "  "}).status_code == 200
    assert "or" not in requests[-1].url.params and "thuong_hieu" not in requests[-1].url.params


@pytest.mark.parametrize("total", [0, 12])
def test_empty_page_is_success_and_preserves_filtered_total(catalog_client, total):
    client, state, _, _ = catalog_client
    state.update(rows=[], total=total)
    response = client.get("/api/catalog/products", params={"page": 50, "page_size": 10})
    assert response.status_code == 200
    assert response.json()["items"] == []
    assert response.json()["pagination"]["total"] == total
    assert response.json()["pagination"]["total_pages"] == (total + 9) // 10


def test_postgrest_out_of_range_recovers_with_filtered_head_count(catalog_client):
    client, state, requests, _ = catalog_client

    def handle(request):
        if request.method == "GET":
            return httpx.Response(416, json={"code": "PGRST103", "message": "out of range", "details": None, "hint": None})
        assert request.method == "HEAD"
        assert request.url.params["thuong_hieu"] == "eq.MSI"
        assert request.url.params["trang_thai"] == "eq.1"
        return httpx.Response(200, json=[], headers={"content-range": "*/12"})

    state["handler"] = handle
    response = client.get("/api/catalog/products", params={"page": 50, "brand": "MSI"})
    assert response.status_code == 200
    assert response.json()["pagination"]["total"] == 12
    assert response.json()["items"] == []
    assert len(requests) == 2


def test_detail_uses_same_visibility_filter_and_returns_public_product(catalog_client):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products/SP001")
    assert response.status_code == 200
    assert response.json()["id"] == "SP001"
    params = last_product_request(requests).url.params
    assert params["ma_sp"] == "eq.SP001" and params["limit"] == "1"
    assert params["trang_thai"] == "eq.1" and params["category.trang_thai"] == "eq.1"
    assert params["subcategory.trang_thai"] == "eq.1"


def test_paused_products_can_be_displayed_without_widening_default_visibility(catalog_client):
    client, state, requests, _ = catalog_client
    state["rows"][0]["trang_thai"] = 2
    response = client.get("/api/catalog/products?include_inactive=true")
    assert response.status_code == 200
    assert response.json()["items"][0]["is_active"] is False
    product_req = last_product_request(requests)
    assert product_req.url.params["trang_thai"] == "in.(1,2)"
    assert product_req.url.params["category.trang_thai"] == "eq.1"
    assert product_req.url.params["subcategory.trang_thai"] == "eq.1"
    detail = client.get("/api/catalog/products/SP001?include_inactive=true")
    assert detail.json()["is_active"] is False
    client.get("/api/catalog/products")
    assert last_product_request(requests).url.params["trang_thai"] == "eq.1"


@pytest.mark.parametrize("path,is_list", [
    ("/api/catalog/products?include_inactive=true", True),
    ("/api/catalog/products/SP001?include_inactive=true", False),
    ("/api/catalog/products/SP001/availability?quantity=1", False),
])
def test_hidden_products_stay_private_when_paused_products_are_requested(catalog_client, product_row, path, is_list):
    client, state, requests, _ = catalog_client
    product_row["trang_thai"] = 0

    def handle(request):
        assert request.method == "GET" and request.url.path.endswith("/SAN_PHAM")
        visibility = request.url.params["trang_thai"]
        # Simulate PostgREST filtering a real hidden record, rather than always
        # returning an empty fixture that would conceal a widened public query.
        allowed = [int(value) for value in re.findall(r"\d+", visibility)]
        rows = [product_row] if product_row["trang_thai"] in allowed else []
        return httpx.Response(200, json=rows, headers={"content-range": f"*/{len(rows)}"})

    state["handler"] = handle
    response = client.get(path)
    if is_list:
        assert response.status_code == 200
        assert response.json()["items"] == []
        assert response.json()["pagination"]["total"] == 0
    else:
        assert response.status_code == 404
    assert requests and all(request.url.params["trang_thai"] == "in.(1,2)" for request in requests)


def test_missing_or_hidden_product_returns_404(catalog_client):
    client, state, _, _ = catalog_client
    state["rows"] = []
    response = client.get("/api/catalog/products/HIDDEN")
    assert response.status_code == 404
    assert response.json()["error"] == {"code": "PRODUCT_NOT_FOUND", "message": "Không tìm thấy sản phẩm.", "details": []}


@pytest.mark.parametrize("product_id", ["x" * 101, " ", "a\x00b"])
def test_invalid_product_id_is_validated(catalog_client, product_id):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products/" + quote(product_id, safe=""))
    assert response.status_code == 422 and response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert requests == []


def test_missing_optional_fields_do_not_create_fake_data(catalog_client):
    client, state, _, _ = catalog_client
    state["rows"][0].update(thuong_hieu=None, mo_ta=None, thong_so_ky_thuat=None, duong_dan_anh=None)
    product = client.get("/api/catalog/products/SP001").json()
    assert product["images"] == product["specifications"] == []
    assert product["brand"] is None and product["description"] is None and product["specifications_text"] is None


def test_money_above_float_precision_is_preserved(catalog_client):
    client, state, _, _ = catalog_client
    state["rows"][0]["gia_ban_hien_tai"] = "9999999999999999.99"
    assert client.get("/api/catalog/products/SP001").json()["price"] == "9999999999999999.99"


@pytest.mark.parametrize("raw,expected", [
    (None, []), (" \n", []),
    ("[]", []), ("{}", []),
    ('{"CPU":"Core i5","RAM":"16 GB"}', [("CPU", "Core i5"), ("RAM", "16 GB")]),
    ('[{"label":"CPU","value":"Core i5"}]', [("CPU", "Core i5")]),
    ("CPU: Core i5\nCổng: USB: Type-C", [("CPU", "Core i5"), ("Cổng", "USB: Type-C")]),
    ("Thông số văn bản tự do", [("Thông số", "Thông số văn bản tự do")]),
    ('[{"label":"CPU"}]', [("Thông số", '[{"label":"CPU"}]')]),
])
def test_specification_formats_preserve_content(raw, expected):
    assert [(item.label, item.value) for item in specifications_from_text(raw)] == expected


def test_categories_are_active_and_ordered(catalog_client):
    client, state, requests, _ = catalog_client
    state["categories"] = [{"ma_loai_sp": "LAPTOP", "ten_loai_sp": "Laptop"}]
    state["subcategories"] = [
        {"ma_loai_sp_con": "LAPTOP_GENERAL", "ten_loai_sp_con": "Laptop phổ thông", "ma_loai_sp": "LAPTOP"},
    ]
    response = client.get("/api/catalog/categories")
    assert response.status_code == 200
    assert response.json() == {"items": [{
        "id": "LAPTOP", "name": "Laptop",
        "children": [{"id": "LAPTOP_GENERAL", "name": "Laptop phổ thông"}],
    }]}
    assert requests[-1].url.path.endswith("/LOAI_SP_CON")
    assert all(request.url.params["trang_thai"] == "eq.1" for request in requests[-2:])
    assert requests[-2].url.params["select"] == "ma_loai_sp,ten_loai_sp"
    assert requests[-1].url.params["select"] == "ma_loai_sp_con,ten_loai_sp_con,ma_loai_sp"


def test_parent_category_filter_does_not_query_category_hierarchy(catalog_client):
    client, state, requests, _ = catalog_client
    state["total"] = 21
    response = client.get("/api/catalog/products", params=[("category_id", "PC"), ("category_id", "CPU"),
        ("page", "2"), ("page_size", "10"), ("sort", "price-desc")])
    assert response.status_code == 200
    assert response.json()["pagination"]["total"] == 21
    params = requests[-1].url.params
    assert params["ma_loai_sp"] == 'in.("PC","CPU")'
    assert params["offset"] == "10" and params["limit"] == "10"
    assert params["order"] == "gia_ban_hien_tai.desc,ma_sp.asc"
    assert not any(request.url.path.endswith("/LOAI_SP") for request in requests)


def test_parent_and_child_filters_must_both_match_the_product_type(catalog_client):
    client, _, requests, _ = catalog_client
    response = client.get("/api/catalog/products", params=[
        ("category_id", "PC"), ("subcategory_id", "LAPTOP_GAMING"),
    ])
    assert response.status_code == 200
    product_req = last_product_request(requests)
    assert product_req.url.params["ma_loai_sp"] == 'in.("PC")'
    assert product_req.url.params["ma_loai_sp_con"] == 'in.("LAPTOP_GAMING")'
    assert "or" not in product_req.url.params


def test_categories_and_children_read_all_database_pages(catalog_client):
    _, state, requests, repository = catalog_client
    def handle(request):
        assert request.url.params["trang_thai"] == "eq.1"
        offset = int(request.url.params["offset"])
        if request.url.path.endswith("/LOAI_SP_CON"):
            rows = []
        else:
            assert request.url.params["select"] == "ma_loai_sp,ten_loai_sp"
            rows = [{"ma_loai_sp": f"C{i}", "ten_loai_sp": str(i)} for i in range(500)] if offset == 0 else [
                {"ma_loai_sp": "LATE", "ten_loai_sp": "Late"},
            ]
        return httpx.Response(200, json=rows)
    state["handler"] = handle
    categories = CatalogService(repository).list_categories()
    assert len(categories) == 501
    assert categories[-1].id == "LATE" and len(requests) == 3


def test_flat_filter_is_reused_for_out_of_range_count(catalog_client):
    client, state, requests, _ = catalog_client
    def handle(request):
        assert request.url.path.endswith("/SAN_PHAM")
        assert request.url.params["ma_loai_sp"] == 'in.("PC")'
        if request.method == "GET":
            return httpx.Response(416, json={"code": "PGRST103", "message": "out of range", "details": None, "hint": None})
        return httpx.Response(200, json=[], headers={"content-range": "*/12"})
    state["handler"] = handle
    response = client.get("/api/catalog/products", params={"category_id": "PC", "page": 50})
    assert response.status_code == 200 and response.json()["pagination"]["total"] == 12
    assert len(requests) == 2


def test_brands_are_unique_sorted_and_include_later_database_pages(catalog_client):
    client, state, requests, _ = catalog_client

    def handle(request):
        offset = int(request.url.params["offset"])
        rows = [{"thuong_hieu": "MSI"}] * 500 if offset == 0 else [
            {"thuong_hieu": "ASUS"}, {"thuong_hieu": None}, {"thuong_hieu": " "}, {"thuong_hieu": "MSI"},
        ]
        return httpx.Response(200, json=rows)

    state["handler"] = handle
    response = client.get("/api/catalog/brands")
    assert response.status_code == 200
    assert response.json() == {"items": [{"name": "ASUS"}, {"name": "MSI"}]}
    assert len(requests) == 2
    assert requests[1].url.params["offset"] == "500"
    assert all(request.url.params["category.trang_thai"] == "eq.1" for request in requests)


@pytest.mark.parametrize("error,status,code", [
    (httpx.ConnectError("private network details"), 503, "DATA_SERVICE_UNAVAILABLE"),
    (httpx.ReadTimeout("private timeout details"), 503, "DATA_SERVICE_UNAVAILABLE"),
    (APIError({"code": "PGRST002", "message": "private backend details"}), 503, "DATA_SERVICE_UNAVAILABLE"),
    (APIError({"code": "08006", "message": "private backend details"}), 503, "DATA_SERVICE_UNAVAILABLE"),
    (APIError({"code": "42703", "message": "private column details"}), 500, "INTERNAL_ERROR"),
    (RuntimeError("private runtime details"), 500, "INTERNAL_ERROR"),
])
@pytest.mark.parametrize("path", ["/products", "/products/SP001", "/categories", "/brands"])
def test_data_failures_are_consistent_and_do_not_expose_internal_details(catalog_client, error, status, code, path):
    client, state, _, _ = catalog_client
    state["error"] = error
    response = client.get("/api/catalog" + path)
    assert response.status_code == status
    assert response.json()["error"]["code"] == code
    assert response.json()["error"]["details"] == []
    assert "private" not in response.text


def test_invalid_database_response_is_a_sanitized_internal_error(catalog_client):
    client, state, _, _ = catalog_client
    state["rows"][0]["gia_ban_hien_tai"] = "invalid-private-price"
    response = client.get("/api/catalog/products")
    assert response.status_code == 500 and response.json()["error"]["code"] == "INTERNAL_ERROR"
    assert "private" not in response.text


def test_swagger_documents_all_endpoints_parameters_and_error_models(catalog_client):
    client, _, _, _ = catalog_client
    schema = client.get("/openapi.json").json()
    paths = schema["paths"]
    assert set(paths) == {"/api/catalog/products", "/api/catalog/products/{product_id}", "/api/catalog/categories", "/api/catalog/brands", "/api/catalog/colors", "/api/catalog/banners", "/api/catalog/availability", "/api/catalog/products/{product_id}/availability", "/api/catalog/facets", "/api/catalog/purchase-states"}
    operation = paths["/api/catalog/products"]["get"]
    assert operation["tags"] == ["Public Catalog"]
    assert {param["name"] for param in operation["parameters"]} == {"q", "advanced", "category_id", "subcategory_id", "brand", "page", "page_size", "sort", "min_price", "max_price", "color", "stock_status", "spec", "include_inactive"}
    for path in paths.values():
        for status in ("422", "500", "503"):
            assert path["get"]["responses"][status]["content"]["application/json"]["schema"]["$ref"].endswith("/ErrorResponse")
    assert "404" in paths["/api/catalog/products/{product_id}"]["get"]["responses"]
    assert client.get("/docs").status_code == 200


def test_configured_currency_and_status_are_scoped_to_catalog(catalog_client):
    client, _, requests, repository = catalog_client
    repository.currency, repository.active_status = "USD", 2
    response = client.get("/api/catalog/products")
    assert response.json()["items"][0]["currency"] == "USD"
    assert last_product_request(requests).url.params["trang_thai"] == "eq.2"


@pytest.mark.parametrize("fails", [False, True])
def test_existing_products_endpoint_keeps_original_contract(monkeypatch, fails):
    calls = []

    class LegacyClient:
        def table(self, value):
            calls.append(("table", value))
            return self

        def select(self, value):
            calls.append(("select", value))
            return self

        def limit(self, value):
            calls.append(("limit", value))
            return self

        def eq(self, field, value):
            calls.append(("eq", field, value))
            return self

        def order(self, value):
            calls.append(("order", value))
            return self

        def execute(self):
            if fails:
                raise RuntimeError("legacy failure")
            return SimpleNamespace(data=[{"ma_sp": "legacy-product"}])

    from phub_api.config.database import get_supabase
    spec = importlib.util.spec_from_file_location("phub_api._catalog_regression_main", Path(__file__).parents[1] / "phub_api/main.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.app.dependency_overrides[get_supabase] = lambda: LegacyClient()
    with TestClient(module.app) as client:
        response = client.get("/api/products")
        if fails:
            assert response.status_code == 503
            assert "legacy failure" not in response.text
        else:
            assert response.status_code == 200 and response.json() == [{"ma_sp": "legacy-product"}]
        assert "/api/catalog/products" in client.get("/openapi.json").json()["paths"]
        assert "/api/orders" in client.get("/openapi.json").json()["paths"]
    assert calls[0] == ("table", "SAN_PHAM")
    assert calls[1][0] == "select" and calls[1][1] != "*"
    assert calls[2:] == [("eq", "trang_thai", 1), ("eq", "category.trang_thai", 1), ("order", "ma_sp"), ("limit", 20)]
