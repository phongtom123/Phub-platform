import json
import re
from datetime import datetime, timedelta, timezone

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from postgrest import SyncPostgrestClient

from phub_api.models.user import User
from phub_api.dependencies.auth import current_user
from phub_api.services.auth import login_attempts
from phub_api.main import app
from phub_api.models.resources import RESOURCES, public_columns, schema
from phub_api.schemas.resources import payload_model
from phub_api.config.database import get_supabase

ADMIN = User("TK1", "admin", "ADMIN", "Quản trị", employee_id="NV1")
WAREHOUSE = User("TK2", "kho", "NHAN_VIEN", "Thủ kho", employee_id="NV2", warehouse_id=7)
CUSTOMER = User("TK3", "khach", "KHACH_HANG", "Khách hàng", customer_id="KH3")
ORIGIN = {"Origin": "http://localhost:3000"}


@pytest.fixture
def platform_client(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", "test-only-" + "x" * 64)
    state = {"rows": [], "actor": WAREHOUSE, "error": None, "handler": None, "total": 0}
    requests = []
    def handle(request):
        requests.append(request)
        if state["handler"]:
            return state["handler"](request)
        if state["error"]:
            return httpx.Response(400, json=state["error"])
        if request.url.path.endswith('/CT_PHIEU_NHAP') and request.url.params.get('ma_phieu_nhap', '').startswith('in.'):
            lines = state.get('receipt_lines', [])
            start = int(request.url.params.get('offset', '0'))
            batch = lines[start:start + int(request.url.params.get('limit', '500'))]
            return httpx.Response(200, json=batch, headers={'content-range': f'{start}-{start + len(batch) - 1}/{len(lines)}'})
        return httpx.Response(200 if request.method == "GET" else 201, json=state["rows"], headers={"content-range": f"0-0/{state['total']}"})
    with httpx.Client(transport=httpx.MockTransport(handle)) as transport:
        db = SyncPostgrestClient("https://fake.test/rest/v1", http_client=transport)
        app.dependency_overrides[get_supabase] = lambda: db
        app.dependency_overrides[current_user] = lambda: state["actor"]
        login_attempts.clear()
        with TestClient(app) as client:
            yield client, state, requests
        app.dependency_overrides.clear()


def test_health_is_offline():
    with TestClient(app) as client:
        assert client.get("/api/health").json() == {"status": "ok"}


def test_invoice_comparisons_are_combined_with_existing_filters(platform_client):
    client, state, requests = platform_client
    filters = {"tong_tien_sau_thue__gt": "5000000.00", "tong_tien_sau_thue__lte": "10000000", "thoi_gian_lap__from": "2026-11-01"}
    result = client.get('/api/data/invoices', params={'filters': json.dumps(filters)})
    assert result.status_code == 200 and result.json()['filters'] == filters
    params = requests[-1].url.params
    assert params.get_list('tong_tien_sau_thue') == ['gt.5000000.00', 'lte.10000000']
    assert params['thoi_gian_lap'] == 'gte.2026-10-31T17:00:00+00:00'


@pytest.mark.parametrize('filters', [
    {'tong_tien_sau_thue__gt': 'NaN'}, {'tong_tien_sau_thue__gte': '-1'},
    {'tong_tien_sau_thue__lt': '0),ma_hoadon.neq.x'}, {'tong_tien_sau_thue__lte': '1.001'},
    {'ten_nguoi_mua__gt': '100'}, {'tong_tien_sau_thue__delete': '100'},
])
def test_unsafe_numeric_filters_never_reach_database(platform_client, filters):
    client, state, requests = platform_client
    assert client.get('/api/data/invoices', params={'filters': json.dumps(filters)}).status_code == 422
    assert not requests


def test_city_union_preserves_customer_scope_and_archive_filter(platform_client):
    client, state, requests = platform_client
    state['actor'] = CUSTOMER
    filters = {'tinh_thanh_md__in': ['Hồ Chí Minh', 'Hà Nội']}
    result = client.get('/api/data/customers', params={'filters': json.dumps(filters), 'q': 'Nguyễn'})
    assert result.status_code == 200 and result.json()['filters'] == filters
    params = requests[-1].url.params
    assert params['ma_kh'] == 'eq.KH3' and params['luu_tru_luc'] == 'is.null'
    assert params['tinh_thanh_md'].startswith('in.(') and 'Hà Nội' in params['tinh_thanh_md'] and 'TP.HCM' in params['tinh_thanh_md']
    assert 'Nguyễn' in params['or']


@pytest.mark.parametrize('cities', [[], [''], [1], ['x' * 201], 'Hà Nội', ['Hà Nội'] * 64])
def test_invalid_city_list_is_rejected(platform_client, cities):
    client, state, requests = platform_client
    assert client.get('/api/data/customers', params={'filters': json.dumps({'tinh_thanh_md__in': cities})}).status_code == 422
    assert not requests


def test_excel_import_validates_then_sends_one_atomic_insert(platform_client):
    client, state, requests = platform_client
    state['rows'] = [{'ma_kh': 'NEW1', 'ten_kh': 'Khách 1'}, {'ma_kh': 'NEW2', 'ten_kh': 'Khách 2'}]
    result = client.post('/api/data/customers/import', headers=ORIGIN, json={'rows': state['rows']})
    assert result.status_code == 201 and result.json()['imported'] == 2
    assert len(requests) == 1 and requests[0].method == 'POST'
    assert [row['ma_kh'] for row in json.loads(requests[0].content)] == ['NEW1', 'NEW2']


@pytest.mark.parametrize('rows', [
    [{'ma_kh': 'NEW1', 'ten_kh': 'Hợp lệ'}, {'ma_kh': 'NEW2'}],
    [{'ma_kh': 'NEW1', 'ten_kh': 'A'}, {'ma_kh': 'NEW1', 'ten_kh': 'B'}],
    [{'ma_kh': 'NEW1', 'ten_kh': 'A', 'luu_tru_luc': '2026-01-01'}],
    [], [{'ma_kh': 'X', 'ten_kh': 'Y'}] * 201,
])
def test_invalid_import_does_not_write_any_rows(platform_client, rows):
    client, state, requests = platform_client
    assert client.post('/api/data/customers/import', headers=ORIGIN, json={'rows': rows}).status_code == 422
    assert not requests


@pytest.mark.parametrize('resource', ['accounts', 'orders', 'invoices', 'payments', 'inventory', 'receipt-lines'])
def test_import_cannot_bypass_document_or_account_workflows(platform_client, resource):
    client, state, requests = platform_client
    assert client.post(f'/api/data/{resource}/import', headers=ORIGIN, json={'rows': [{'x': 1}]}).status_code == 403
    assert not requests


@pytest.mark.parametrize('actor', [ADMIN, CUSTOMER])
def test_import_enforces_existing_write_roles(platform_client, actor):
    client, state, requests = platform_client
    state['actor'] = actor
    assert client.post('/api/data/customers/import', headers=ORIGIN, json={'rows': [{'ma_kh': 'X', 'ten_kh': 'Y'}]}).status_code == 403
    assert not requests


def test_import_database_conflict_is_reported_without_retry(platform_client):
    client, state, requests = platform_client
    state['error'] = {'code': '23505', 'message': 'duplicate key', 'details': '', 'hint': ''}
    result = client.post('/api/data/customers/import', headers=ORIGIN, json={'rows': [{'ma_kh': 'X', 'ten_kh': 'Y'}]})
    assert result.status_code == 409 and len(requests) == 1


def test_customer_keyword_search_keeps_ownership_archive_scope_and_pagination(platform_client):
    client, state, requests = platform_client
    state["actor"] = CUSTOMER
    state["rows"] = [{"ma_kh": "KH3", "ten_kh": "Khách hàng"}]
    state["total"] = 12
    keyword = '  Thịnh.*,ma_kh.eq."KH4"  '

    response = client.get("/api/data/customers", params={"q": keyword, "page": 2, "page_size": 5})

    assert response.status_code == 200
    assert response.json()["total"] == 12
    assert response.json()["page"] == 2
    query = requests[-1].url.params
    assert query["ma_kh"] == "eq.KH3"
    assert query["luu_tru_luc"] == "is.null"
    assert query["offset"] == "5" and query["limit"] == "5"
    pattern = json.dumps(re.escape(keyword.strip()), ensure_ascii=False)
    assert f"ten_kh.imatch.{pattern}" in query["or"]
    assert query["order"] == "ma_kh.asc"


def test_staff_employee_search_uses_only_public_lookup_fields(platform_client):
    client, _, requests = platform_client

    response = client.get("/api/data/employees", params={"q": "Other"})

    assert response.status_code == 200
    query = requests[-1].url.params
    assert query["select"] == "ma_nhan_vien,ho_ten,trang_thai"
    assert query["or"] == '(ma_nhan_vien.imatch."Other",ho_ten.imatch."Other")'


@pytest.mark.parametrize("resource", ["orders", "invoices"])
def test_keyword_search_rebuilds_query_when_buyer_email_column_is_missing(platform_client, resource):
    client, state, requests = platform_client

    def handle(request):
        if "email_nguoi_mua" in request.url.params["select"]:
            return httpx.Response(400, json={
                "code": "42703", "message": "column email_nguoi_mua does not exist",
                "details": None, "hint": None,
            })
        return httpx.Response(200, json=[], headers={"content-range": "*/0"})

    state["handler"] = handle
    response = client.get(f"/api/data/{resource}", params={"q": "customer@example.com", "page_size": 7})

    assert response.status_code == 200
    assert response.json()["data"] == []
    assert len(requests) == 2
    before, after = (request.url.params for request in requests)
    assert "email_nguoi_mua.imatch" in before["or"]
    assert "email_nguoi_mua" not in after["or"]
    assert "email_nguoi_mua" not in after["select"]
    assert after["offset"] == "0" and after["limit"] == "7"
    assert after["order"] == before["order"]


@pytest.mark.parametrize("scope", ["HOA_DON", "SAN_PHAM", "KHACH_HANG"])
def test_voucher_scope_tabs_filter_before_pagination_and_keep_program(platform_client, scope):
    client, state, requests = platform_client
    state["rows"] = [{"ma_voucher": 11, "ma_ctkm": 7, "ma_code": "SAVE10"}]
    state["total"] = 23
    filters = {"ma_ctkm": 7, "pham_vi_khuyen_mai": scope}
    response = client.get("/api/data/vouchers", params={"page": 2, "page_size": 10, "filters": json.dumps(filters)})
    assert response.status_code == 200
    assert response.json()["filters"] == filters
    assert response.json()["total"] == 23
    query = requests[-1].url.params
    assert query["ma_ctkm"] == "eq.7"
    assert query["offset"] == "10" and query["limit"] == "10"
    assert requests[-1].headers["prefer"] == "count=exact"
    if scope == "HOA_DON":
        assert query["pham_vi_san_pham"] == "eq.THEO_LOAI"
        assert query["ma_loai_sp_ap_dung"] == "is.null"
    elif scope == "SAN_PHAM":
        assert query["or"] == "(pham_vi_san_pham.eq.SAN_PHAM,ma_loai_sp_ap_dung.not.is.null)"
    else:
        assert query["doi_tuong_ap_dung"] == "in.(HANG_KHACH,CA_NHAN)"


def test_voucher_product_scope_and_search_are_combined_not_overwritten(platform_client):
    client, _, requests = platform_client
    response = client.get("/api/data/vouchers", params={"q": "SAVE", "filters": json.dumps({"ma_ctkm": 7, "pham_vi_khuyen_mai": "SAN_PHAM"})})
    assert response.status_code == 200
    query = requests[-1].url.params
    assert len(query.get_list("or")) == 1
    assert query["or"].startswith("(and(or(")
    assert '.imatch."SAVE"' in query["or"]
    assert "or(pham_vi_san_pham.eq.SAN_PHAM,ma_loai_sp_ap_dung.not.is.null)" in query["or"]
    assert query["ma_ctkm"] == "eq.7"


@pytest.mark.parametrize("value", ["OTHER", "HOA_DON,ma_ctkm.eq.8", None, 1, True, [], {}])
def test_voucher_scope_rejects_unknown_and_raw_filter_values(platform_client, value):
    client, _, requests = platform_client
    response = client.get("/api/data/vouchers", params={"filters": json.dumps({"pham_vi_khuyen_mai": value})})
    assert response.status_code == 422
    assert not requests


def test_promotion_scope_filter_is_voucher_only_and_preserves_access_rules(platform_client):
    client, state, requests = platform_client
    filters = {"pham_vi_khuyen_mai": "HOA_DON"}
    assert client.get("/api/data/products", params={"filters": json.dumps(filters)}).status_code == 422
    state["actor"] = CUSTOMER
    assert client.get("/api/data/vouchers", params={"filters": json.dumps(filters)}).status_code == 403
    assert not requests


@pytest.mark.parametrize("linked,expected", [
    ({"ma_tk": "TK3", "trang_thai": 2}, {"ma_tk": "TK3", "trang_thai": 2}),
    ([{"ma_tk": "TK3", "trang_thai": 0}], {"ma_tk": "TK3", "trang_thai": 0}),
    (None, None), ([], None),
])
def test_customer_account_status_is_loaded_with_admin_page(platform_client, linked, expected):
    client, state, requests = platform_client
    state["rows"] = [{"ma_kh": "KH3", "ten_kh": "Customer", "linked_account": linked}]
    state["total"] = 1
    response = client.get("/api/data/customers")
    assert response.status_code == 200
    assert response.json()["customer_accounts"] == {"KH3": expected}
    assert response.json()["data"] == [{"ma_kh": "KH3", "ten_kh": "Customer"}]
    assert len(requests) == 1
    projection = requests[0].url.params["select"]
    assert "linked_account:TAI_KHOAN(ma_tk,trang_thai)" in projection
    assert "mat_khau" not in projection


@pytest.mark.parametrize("linked", [
    {"ma_tk": "TK3", "trang_thai": -1}, {"ma_tk": "TK3", "trang_thai": True},
    [{"ma_tk": "TK3", "trang_thai": 1}, {"ma_tk": "OTHER", "trang_thai": 2}],
])
def test_customer_account_status_rejects_ambiguous_or_invalid_data(platform_client, linked):
    client, state, _ = platform_client
    state["rows"] = [{"ma_kh": "KH3", "linked_account": linked}]
    assert client.get("/api/data/customers").status_code == 409


def test_customer_account_status_mapping_is_admin_only(platform_client):
    client, state, requests = platform_client
    state["actor"] = CUSTOMER
    state["rows"] = [{"ma_kh": "KH3", "ten_kh": "Customer"}]
    response = client.get("/api/data/customers")
    assert response.status_code == 200
    assert "customer_accounts" not in response.json()
    assert "linked_account" not in requests[0].url.params["select"]
    assert requests[0].url.params["ma_kh"] == "eq.KH3"


@pytest.mark.parametrize("state_filter,expected", [(None, "is.null"), ("ACTIVE", "is.null"), ("ARCHIVED", "not.is.null"), ("ALL", None)])
def test_customer_archive_list_filters(platform_client, state_filter, expected):
    client, _, requests = platform_client
    params = {"filters": json.dumps({"luu_tru_luc": state_filter})} if state_filter else {}
    assert client.get("/api/data/customers", params=params).status_code == 200
    assert requests[-1].url.params.get("luu_tru_luc") == expected


def test_archived_customer_can_be_read_directly_but_not_edited(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_kh": "KH1", "ten_kh": "Customer", "luu_tru_luc": "2026-11-05T00:00:00Z"}]
    assert client.get('/api/data/customers?key=["KH1"]').status_code == 200
    assert "luu_tru_luc" not in requests[-1].url.params
    response = client.patch('/api/data/customers?key=["KH1"]', headers=ORIGIN, json={"ten_kh": "New"})
    assert response.status_code == 409
    assert all(request.method == "GET" for request in requests)


def test_staff_order_list_carries_products_total_and_names_in_one_read(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{
        "ma_donhang": "DH1", "trang_thai": "MOI", "ma_kh": "KH1", "ma_nhan_vien": "NV1",
        "summary_lines": [  # The same SKU split across two warehouses is shown once.
            {"sku": "CPU1", "ten_sp_luc_ban": "CPU", "so_luong": 1, "thanh_tien": "4950000.10"},
            {"sku": "CPU1", "ten_sp_luc_ban": "CPU", "so_luong": 2, "thanh_tien": "9900000.20"},
            {"sku": "RAM1", "ten_sp_luc_ban": "RAM", "so_luong": 1, "thanh_tien": "0.01"},
        ],
        "summary_customer": {"ten_kh": "Nguyễn An"}, "summary_employee": None,
    }, {"ma_donhang": "DH2", "trang_thai": "MOI", "ma_kh": None, "ma_nhan_vien": None,
        "summary_lines": [], "summary_customer": None, "summary_employee": [{"ho_ten": "Trần Bình"}]}]
    state["total"] = 2
    body = client.get("/api/data/orders").json()
    assert len(requests) == 1, "summary comes from the same read, no per-order lookups"
    select = requests[0].url.params["select"]
    assert "summary_lines:CT_DON_HANG(sku,ten_sp_luc_ban,so_luong,thanh_tien::text)" in select
    assert "summary_customer:ma_kh(ten_kh)" in select and "summary_employee:ma_nhan_vien(ho_ten)" in select
    assert body["order_summaries"] == {
        "DH1": {"total": "14850000.31", "customer_id": "KH1", "customer_name": "Nguyễn An", "employee_id": "NV1", "employee_name": None,
                "items": [{"sku": "CPU1", "name": "CPU", "quantity": 3}, {"sku": "RAM1", "name": "RAM", "quantity": 1}]},
        "DH2": {"total": None, "items": [], "customer_id": None, "customer_name": None, "employee_id": None, "employee_name": "Trần Bình"},
    }
    assert all(not key.startswith("summary_") for row in body["data"] for key in row)


def test_receipt_list_totals_are_batched_and_preserve_pagination(platform_client):
    client, state, requests = platform_client
    state["rows"] = [
        {"ma_phieu_nhap": 1}, {"ma_phieu_nhap": 2}, {"ma_phieu_nhap": 3},
    ]
    state['receipt_lines'] = [
        {'ma_phieu_nhap': 1, 'sku': 'A', 'so_luong_nhap': 3, 'gia_nhap': '100.25'},
        {'ma_phieu_nhap': 1, 'sku': 'B', 'so_luong_nhap': 2, 'gia_nhap': '0.10'},
        {'ma_phieu_nhap': 3, 'sku': 'A', 'so_luong_nhap': 1000000, 'gia_nhap': '9999999999999999.99'},
    ]
    state["total"] = 25
    response = client.get("/api/data/receipts", params={"page": 2, "page_size": 10, "filters": json.dumps({"trang_thai": "NHAP"})})
    assert response.status_code == 200
    assert response.json()["receipt_totals"] == {"1": "300.95", "2": "0.00", "3": "9999999999999999990000.00"}
    assert response.json()["total"] == 25
    assert all("receipt_total_lines" not in row for row in response.json()["data"])
    assert len(requests) == 2
    query = requests[0].url.params
    assert requests[1].url.params['ma_phieu_nhap'] == 'in.(1,2,3)'
    assert query["trang_thai"] == "eq.NHAP" and query["offset"] == "10" and query["limit"] == "10"


@pytest.mark.parametrize("lines", [None, [None], [{"so_luong_nhap": 0, "gia_nhap": "10.00"}],
    [{"so_luong_nhap": True, "gia_nhap": "10.00"}], [{"so_luong_nhap": 1, "gia_nhap": "NaN"}],
    [{"so_luong_nhap": 1, "gia_nhap": "-10.00"}], [{"so_luong_nhap": 1, "gia_nhap": None}]])
def test_receipt_total_is_unknown_for_invalid_lines(platform_client, lines):
    client, state, _ = platform_client
    state["rows"] = [{"ma_phieu_nhap": 1}]
    state['receipt_lines'] = [dict(ma_phieu_nhap=1, sku=str(index), **line) if isinstance(line, dict) else None
                              for index, line in enumerate(lines if lines is not None else [None])]
    response = client.get("/api/data/receipts")
    assert response.status_code == 409


def test_receipt_totals_are_list_only_and_customers_cannot_read_receipts(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_phieu_nhap": 1}]
    response = client.get('/api/data/receipts?key=[1]')
    assert "receipt_totals" not in response.json()
    assert "receipt_total_lines" not in requests[-1].url.params["select"]
    for actor in [CUSTOMER, ADMIN]:
        state["actor"] = actor
        requests.clear()
        assert client.get('/api/data/receipts').status_code == 403
        assert not requests


def test_staff_voucher_uses_include_code_without_exposing_embedded_rule(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_su_dung": 1, "ma_donhang": "DH1", "ma_voucher": 7, "so_tien_giam": "100000.00",
        "voucher_ref": {"ma_code": "SAVE100K", "private": "do-not-expose"}}]
    state["total"] = 1
    response = client.get('/api/data/voucher-uses?order_id=DH1')
    assert response.status_code == 200
    assert response.json()["order_id"] == "DH1"
    assert response.json()["data"] == [{"ma_su_dung": 1, "ma_donhang": "DH1", "ma_voucher": 7, "so_tien_giam": "100000.00", "ma_code": "SAVE100K"}]
    assert len(requests) == 1 and requests[0].url.params["ma_donhang"] == "eq.DH1"
    assert "voucher_ref:VOUCHER(ma_code)" in requests[0].url.params["select"]


def test_customer_voucher_history_does_not_join_voucher_rules(platform_client):
    client, state, requests = platform_client
    state["actor"] = CUSTOMER
    state["rows"] = [{"ma_su_dung": 1, "ma_donhang": "DH1", "ma_voucher": 7}]
    response = client.get('/api/data/voucher-uses?order_id=DH1')
    assert response.status_code == 200
    assert "voucher_ref" not in requests[0].url.params["select"]
    assert requests[0].url.params["scope.ma_kh"] == "eq.KH3"
    assert "ma_code" not in response.json()["data"][0]


def test_order_summary_is_list_only_and_not_for_customers(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_donhang": "DH1", "trang_thai": "MOI"}]
    body = client.get('/api/data/orders?key=["DH1"]').json()
    assert "order_summaries" not in body and "summary_lines" not in requests[-1].url.params["select"]
    state["actor"] = CUSTOMER
    client.get("/api/data/order-lines")
    assert "summary_" not in requests[-1].url.params["select"]


def test_order_list_still_loads_when_the_database_cannot_embed_the_summary(platform_client):
    client, state, requests = platform_client
    def handle(request):
        if "summary_lines" in request.url.params["select"]:
            return httpx.Response(400, json={"code": "PGRST200", "message": "Could not find a relationship", "details": None, "hint": None})
        return httpx.Response(200, json=[{"ma_donhang": "DH1", "trang_thai": "MOI"}], headers={"content-range": "0-0/1"})
    state["handler"] = handle
    response = client.get("/api/data/orders")
    assert response.status_code == 200
    assert response.json()["data"] == [{"ma_donhang": "DH1", "trang_thai": "MOI"}]
    assert "order_summaries" not in response.json()
    assert len(requests) == 2


@pytest.mark.parametrize("query,identifier", [("12", 12), ("0012", 12), ("-5", -5), ("2147483647", 2147483647)])
def test_supplier_search_matches_numeric_id_and_text_fields(platform_client, query, identifier):
    client, state, requests = platform_client
    state["rows"] = [{"ma_ncc": identifier, "ten_ncc": "Supplier"}]
    response = client.get("/api/data/suppliers", params={"q": query, "page_size": 10})
    assert response.status_code == 200
    clause = requests[-1].url.params["or"]
    assert f"ma_ncc.eq.{identifier}" in clause
    assert "ten_ncc.imatch." in clause
    assert requests[-1].method == "GET"


@pytest.mark.parametrize("query", ["Supplier Alpha", "2147483648", "12,ma_ncc.gt.0", "1.5", "1e2"])
def test_supplier_search_does_not_cast_text_or_out_of_range_identifiers(platform_client, query):
    client, _, requests = platform_client
    response = client.get("/api/data/suppliers", params={"q": query})
    assert response.status_code == 200
    clause = requests[-1].url.params["or"]
    assert "ma_ncc.eq." not in clause
    assert "ten_ncc.imatch." in clause


@pytest.mark.parametrize("resource,pk,patch", [
    ("receipts", "ma_phieu_nhap", {"ma_ncc": -3, "ma_phieu_code": "PN-MOI"}),
])
def test_draft_header_edits_are_guarded_and_do_not_write_stock(platform_client, resource, pk, patch):
    client, state, requests = platform_client
    original = {pk: -5, "trang_thai": "NHAP", "ma_kho_xuat": -1, "ma_kho_nhan": -2}
    def handle(request):
        if request.method == "GET":
            return httpx.Response(200, json=[original])
        assert request.method == "PATCH"
        assert request.url.params["trang_thai"] == "eq.NHAP"
        assert request.url.params[pk] == "eq.-5"
        values = json.loads(request.content)
        assert values == (patch | {"nguoi_cap_nhat": "NV2"} if resource == "receipts" else patch)
        return httpx.Response(200, json=[original | values])
    state["handler"] = handle
    response = client.patch(f"/api/admin/warehouse-drafts/{resource}?key=[-5]", json=patch, headers=ORIGIN)
    assert response.status_code == 200
    assert response.json()["data"][0]["trang_thai"] == "NHAP"
    assert len(requests) == 2
    assert all(request.url.path.endswith(RESOURCES[resource].table) for request in requests)


@pytest.mark.parametrize("resource,pk,status", [
    ("receipts", "ma_phieu_nhap", "DA_NHAP"), ("receipts", "ma_phieu_nhap", "HUY"),
])
def test_processed_documents_cannot_be_edited(platform_client, resource, pk, status):
    client, state, requests = platform_client
    state["rows"] = [{pk: -5, "trang_thai": status}]
    response = client.patch(f"/api/admin/warehouse-drafts/{resource}?key=[-5]", json={"ghi_chu": "Test"}, headers=ORIGIN)
    assert response.status_code == 409
    assert len(requests) == 1 and requests[0].method == "GET"


def test_confirmation_racing_with_draft_edit_returns_conflict(platform_client):
    client, state, requests = platform_client
    state["handler"] = lambda request: httpx.Response(200, json=[{"ma_phieu_nhap": 1, "trang_thai": "NHAP"}] if request.method == "GET" else [])
    response = client.patch("/api/admin/warehouse-drafts/receipts?key=[1]", json={"ma_kho": -2}, headers=ORIGIN)
    assert response.status_code == 409
    assert requests[-1].url.params["trang_thai"] == "eq.NHAP"


@pytest.mark.parametrize("resource,payload", [
    ("receipts", {"trang_thai": "DA_NHAP"}),
    ("receipts", {"nguoi_cap_nhat": "OTHER"}),
    ("receipts", {"ma_kho": True}), ("receipts", {"ma_ncc": None}),
    ("receipts", {}),
])
def test_draft_edits_reject_workflow_audit_keys_and_invalid_fields(platform_client, resource, payload):
    client, _, requests = platform_client
    assert client.patch(f"/api/admin/warehouse-drafts/{resource}?key=[1]", json=payload, headers=ORIGIN).status_code == 422
    assert requests == []


@pytest.mark.parametrize("actor", [ADMIN, CUSTOMER])
def test_draft_updates_require_admin(platform_client, actor):
    client, state, requests = platform_client
    state["actor"] = actor
    assert client.patch("/api/admin/warehouse-drafts/receipts?key=[1]", json={"ma_kho": 2}, headers=ORIGIN).status_code == 403
    assert requests == []


def test_transfer_edits_are_removed_without_database_calls(platform_client):
    client, state, requests = platform_client
    url = "/api/admin/warehouse-drafts/transfers?key=[1]"
    assert client.patch(url, json={"ma_kho_nhan": 1}).status_code == 404
    assert requests == []
    assert client.patch(url, json={"ma_kho_nhan": -5}, headers=ORIGIN).status_code == 404
    assert requests == []


def test_draft_metadata_grants_update_without_generic_create(platform_client):
    client, state, _ = platform_client
    for actor in [ADMIN, WAREHOUSE]:
        state["actor"] = actor
        resources = client.get("/api/data/resources").json()
        for item in resources:
            if item["name"] in {"receipts", "transfers"}:
                assert item["writable"] is False and item["create_schema"] is None
                assert bool(item["draft_update_path"]) == (actor == WAREHOUSE and item["name"] == "receipts")
                if actor == WAREHOUSE and item["name"] == "receipts":
                    assert "trang_thai" not in item["draft_update_fields"]


@pytest.mark.parametrize("name", ["orders", "order-lines", "invoices", "payments", "voucher-uses"])
@pytest.mark.parametrize("actor", [WAREHOUSE, CUSTOMER])
def test_order_relation_filter_is_exact_and_preserves_scope(platform_client, name, actor):
    client, state, requests = platform_client
    state["actor"] = actor
    state["total"] = 3
    order_id = 'ORDER-1,or(ma_kh.eq.OTHER)'
    response = client.get(f"/api/data/{name}", params={"order_id": order_id, "page": 2, "page_size": 2, "q": "item"})
    assert response.status_code == 200
    params = requests[-1].url.params
    assert params["ma_donhang"] == "eq." + order_id
    assert params["offset"] == "2" and params["limit"] == "2"
    assert "or" in params
    if actor == CUSTOMER:
        assert params["ma_kh" if name == "orders" else "scope.ma_kh"] == "eq.KH3"
    assert response.json()["total"] == 3
    assert response.json()["order_id"] == order_id


@pytest.mark.parametrize("name", ["products", "warehouses", "receipts", "transfers", "accounts"])
def test_order_filter_rejected_for_unrelated_tables(platform_client, name):
    client, state, requests = platform_client
    state["actor"] = ADMIN if name == "accounts" else WAREHOUSE
    assert client.get(f"/api/data/{name}", params={"order_id": "ORDER-1"}).status_code == 422
    assert requests == []


@pytest.mark.parametrize("order_id", ["", " ", "X" * 101])
def test_invalid_order_filter_is_rejected(platform_client, order_id):
    client, _, requests = platform_client
    assert client.get("/api/data/payments", params={"order_id": order_id}).status_code == 422
    assert requests == []


def test_order_filter_combines_with_primary_key(platform_client):
    client, _, requests = platform_client
    assert client.get("/api/data/payments", params={"order_id": "ORDER-1", "key": "[-5]"}).status_code == 200
    assert requests[-1].url.params["ma_thanh_toan"] == "eq.-5"
    assert requests[-1].url.params["ma_donhang"] == "eq.ORDER-1"


def test_schema_all_tables_and_metadata(platform_client):
    client, state, _ = platform_client
    assert {resource.table for resource in RESOURCES.values()} <= schema().keys()
    media_columns = {column["name"]: column for column in schema()["MEDIA"]}
    assert media_columns["la_anh_chinh"]["type"] == "boolean"
    assert media_columns["la_anh_chinh"]["default"] is False
    assert len(RESOURCES) == 21  # Includes configurable customer tiers; support stays outside generic CRUD.
    assert not {"SO_THICH", "KHACH_HANG_SO_THICH", "PHAN_HOI"}.intersection(r.table for r in RESOURCES.values())
    resources = client.get("/api/data/resources").json()
    assert {item["name"] for item in resources} == set(RESOURCES) - {"accounts"}
    assert sum(item["writable"] for item in resources) == 9
    subcategories = next(item for item in resources if item["name"] == "subcategories")
    assert subcategories["keys"] == ["ma_loai_sp_con"]
    state["actor"] = ADMIN
    admin_resources = client.get("/api/data/resources").json()
    assert {item["name"] for item in admin_resources} == {"accounts", "warehouses", "employees"}
    accounts = next(item for item in admin_resources if item["name"] == "accounts")
    assert "mat_khau" not in json.dumps(accounts)
    assert accounts["create_schema"] is None


@pytest.mark.parametrize("name", RESOURCES)
def test_admin_can_read_every_table(platform_client, name):
    client, state, requests = platform_client
    state["actor"] = ADMIN if name in {"accounts", "employees"} else WAREHOUSE
    expected = {"example": "value", **({"ma_kh": "KH1"} if name == "customers" else {})}
    if name == "receipts":
        expected["ma_phieu_nhap"] = 1
    state["rows"] = [{**expected, "mat_khau": "must-not-leak", "scope": {}}]
    response = client.get(f"/api/data/{name}")
    assert response.status_code == 200
    assert response.json()["data"] == [expected]
    main_read = next(request for request in requests if request.url.path.endswith("/" + RESOURCES[name].table))
    assert "*" not in main_read.url.params["select"]
    assert "mat_khau" not in main_read.url.params["select"]


@pytest.mark.parametrize("resource,ordering", [
    ("orders", "thoi_gian_dat.desc.nullslast,ma_donhang.desc"),
    ("invoices", "thoi_gian_lap.desc.nullslast,ma_hoadon.desc"),
])
@pytest.mark.parametrize("page", [1, 2])
def test_document_lists_show_newest_time_first(platform_client, resource, ordering, page):
    client, _, requests = platform_client
    assert client.get(f"/api/data/{resource}", params={"page": page, "page_size": 20}).status_code == 200
    assert requests[-1].url.params["order"] == ordering
    assert requests[-1].url.params["offset"] == str((page - 1) * 20)
    assert requests[-1].url.params["limit"] == "20"


@pytest.mark.parametrize("name,field", [("warehouses", "ma_kho"), ("inventory", "ma_kho"), ("receipts", "ma_kho"), ("receipt-lines", "scope.ma_kho")])
def test_warehouse_scope(platform_client, name, field):
    client, state, requests = platform_client
    state["actor"] = WAREHOUSE
    assert client.get(f"/api/data/{name}").status_code == 200
    assert field not in requests[-1].url.params


@pytest.mark.parametrize("name,prefix", [("transfers", ""), ("transfer-lines", "scope.")])
def test_transfer_scope_both_warehouses(platform_client, name, prefix):
    client, state, requests = platform_client
    state["actor"] = WAREHOUSE
    assert client.get(f"/api/data/{name}").status_code == 200
    assert prefix + "or" not in requests[-1].url.params


@pytest.mark.parametrize("name", ["accounts"])
def test_warehouse_denied(platform_client, name):
    client, state, requests = platform_client
    state["actor"] = WAREHOUSE
    assert client.get(f"/api/data/{name}").status_code == 403
    assert requests == []


@pytest.mark.parametrize("name", ["customers", "orders", "order-lines", "invoices", "payments", "voucher-uses"])
def test_customer_only_owns_records(platform_client, name):
    client, state, requests = platform_client
    state["actor"] = CUSTOMER
    assert client.get(f"/api/data/{name}").status_code == 200
    field = "ma_kh" if name in {"customers", "orders"} else "scope.ma_kh"
    assert requests[-1].url.params[field] == "eq.KH3"
    assert client.post(f"/api/data/{name}", json={}, headers=ORIGIN).status_code == 403


def test_customer_cannot_read_accounts(platform_client):
    client, state, _ = platform_client
    state["actor"] = CUSTOMER
    assert client.get("/api/data/accounts").status_code == 403


def test_transfer_search_cannot_replace_permission_filter(platform_client):
    client, state, requests = platform_client
    state["actor"] = WAREHOUSE
    assert client.get("/api/data/transfers", params={"q": "NHAP"}).status_code == 200
    clause = requests[-1].url.params["or"]
    assert "ma_kho_xuat.eq.7" not in clause and "ma_kho_nhan.eq.7" not in clause
    assert len(requests[-1].url.params.get_list("or")) == 1


@pytest.mark.parametrize("name", [name for name, resource in RESOURCES.items() if not resource.writable])
def test_no_generic_finance_stock_writes_or_delete(platform_client, name):
    client, _, requests = platform_client
    assert client.post(f"/api/data/{name}", json={}, headers=ORIGIN).status_code == 403
    assert client.patch(f"/api/data/{name}?key=[1]", json={}, headers=ORIGIN).status_code == 403
    assert client.delete(f"/api/data/{name}?key=[1]", headers=ORIGIN).status_code == 405
    assert requests == []


@pytest.mark.parametrize("payload", [{}, {"ma_loai_sp": "CPU", "ten_loai_sp": "CPU", "extra": 1}, {"ma_loai_sp": "CPU", "ten_loai_sp": "   "}])
def test_create_validates_payload(platform_client, payload):
    client, _, requests = platform_client
    assert client.post("/api/data/categories", json=payload, headers=ORIGIN).status_code == 422
    assert not requests


def test_create_category_and_csrf(platform_client):
    client, state, requests = platform_client
    data = {"ma_loai_sp": "CPU", "ten_loai_sp": "CPU"}
    state["rows"] = [data]
    assert client.post("/api/data/categories", json=data).status_code == 403
    assert client.post("/api/data/categories", json=data, headers={"Origin": "https://evil.test"}).status_code == 403
    response = client.post("/api/data/categories", json=data, headers=ORIGIN)
    assert response.status_code == 201
    assert json.loads(requests[-1].content)["trang_thai"] == 1


def test_generic_accounts_cannot_bypass_admin_account_rules(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_tk": "TKNEW", "mat_khau": "private"}]
    data = {"ma_tk": "TKNEW", "ten_tai_khoan": "new", "ma_kh": "KH1", "password": "test-password-long"}
    response = client.post("/api/data/accounts", json=data, headers=ORIGIN)
    assert response.status_code == 403
    assert client.patch('/api/data/accounts?key=["TK1"]', json={"trang_thai": 0}, headers=ORIGIN).status_code == 403
    assert not requests


def test_immutable_sku_and_partial_update(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_sp": "SP1", "sku": "SKU1", "ten_sp": "CPU"}]
    assert client.patch('/api/data/products?key=["SP1"]', json={"sku": "NEW"}, headers=ORIGIN).status_code == 422
    response = client.patch('/api/data/products?key=["SP1"]', json={"duong_dan_anh": "https://example.test/cpu.jpg"}, headers=ORIGIN)
    assert response.status_code == 200
    assert json.loads(requests[-1].content) == {"duong_dan_anh": "https://example.test/cpu.jpg"}


@pytest.mark.parametrize("key", [
    '1', '[true]', '[null]', '[{}]', '["one","two"]', '["-900003"]',
    '[-900003.0]', '[2147483648]', '[-2147483649]', '[]', 'not-json',
])
def test_key_validation(platform_client, key):
    client, _, requests = platform_client
    assert client.get("/api/data/warehouses", params={"key": key}).status_code == 422
    assert not requests


INTEGER_KEY_RESOURCES = [
    name for name, resource in RESOURCES.items()
    if any(column["type"] == "int" and column["name"] in resource.keys
           for column in public_columns(name))
]


@pytest.mark.parametrize("name", INTEGER_KEY_RESOURCES)
@pytest.mark.parametrize("value", [-900003, -1, 0, 1, -2147483648, 2147483647])
def test_signed_integer_detail_keys(platform_client, name, value):
    client, state, requests = platform_client
    types = {column["name"]: column["type"] for column in public_columns(name)}
    row = {field: value if types[field] == "int" else "SKU-TEST" for field in RESOURCES[name].keys}
    state["rows"], state["total"] = [row], 1
    key = json.dumps([row[field] for field in RESOURCES[name].keys])
    response = client.get(f"/api/data/{name}", params={"key": key})
    assert response.status_code == 200
    assert response.json()["data"] == [row]
    for field in RESOURCES[name].keys:
        assert requests[-1].url.params[field] == f"eq.{row[field]}"


def test_negative_warehouse_key_can_be_edited(platform_client):
    client, state, requests = platform_client
    state["rows"] = [{"ma_kho": -900003, "ten_kho": "Warehouse test", "dia_chi": "Test", "trang_thai": 1}]
    response = client.patch("/api/data/warehouses", params={"key": "[-900003]"},
                            json={"ten_kho": "Updated warehouse"}, headers=ORIGIN)
    assert response.status_code == 200
    assert [request.method for request in requests] == ["GET", "PATCH"]
    assert all(request.url.params["ma_kho"] == "eq.-900003" for request in requests)
    assert json.loads(requests[-1].content) == {"ten_kho": "Updated warehouse"}


def test_signed_keys_do_not_remove_warehouse_scope(platform_client):
    client, state, requests = platform_client
    state["actor"] = User("TK2", "kho", "NHAN_VIEN", "Warehouse", employee_id="NV2", warehouse_id=-900001)
    response = client.get("/api/data/inventory", params={"key": '[-900003,"SKU-TEST"]'})
    assert response.status_code == 200
    assert requests[-1].url.params.get_list("ma_kho") == ["eq.-900003"]
    assert requests[-1].url.params["sku"] == "eq.SKU-TEST"


def test_unknown_table_and_pagination(platform_client):
    client, _, requests = platform_client
    assert client.get("/api/data/pg_authid").status_code == 422
    assert client.get("/api/data/products?page_size=101").status_code == 422
    assert client.get("/api/data/products?page=0").status_code == 422
    assert not requests


def test_search_is_quoted(platform_client):
    client, _, requests = platform_client
    assert client.get("/api/data/products", params={"q": '),trang_thai.eq.0,*'}).status_code == 200
    expression = requests[-1].url.params["or"]
    assert '.imatch."' in expression and "\\" in expression


@pytest.mark.parametrize("code,status", [("23505", 409), ("23503", 422), ("23514", 422), ("PGRST205", 503)])
def test_database_errors_are_safe(platform_client, code, status):
    client, state, _ = platform_client
    state["error"] = {"code": code, "message": "private database secret", "details": "private", "hint": "private"}
    response = client.get("/api/data/products")
    assert response.status_code == status
    assert "private" not in response.text


def configure_login(state):
    account = {"ma_tk": "TK1", "ten_tai_khoan": "admin", "ma_kh": None, "ma_nhan_vien": "NV1", "trang_thai": 1, "mat_khau": "long-test-password"}
    account["phien_ban_mat_khau"] = "00000000-0000-4000-8000-000000000001"
    profile = {"ma_nhan_vien": "NV1", "ho_ten": "Admin", "loai_nhan_vien": "ADMIN", "ma_kho": None, "trang_thai": 1}
    def handle(request):
        rows = [account] if request.url.path.endswith("TAI_KHOAN") else [profile]
        return httpx.Response(200, json=rows)
    state["handler"] = handle
    return account, profile


def test_real_login_me_and_cookie(platform_client):
    client, state, _ = platform_client
    account, _ = configure_login(state)
    app.dependency_overrides.pop(current_user)
    response = client.post("/api/auth/login", json={"username": "admin", "password": "long-test-password"}, headers=ORIGIN)
    assert response.status_code == 200
    assert response.json()["role"] == "ADMIN"
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=lax" in cookie
    assert "mat_khau" not in response.text
    assert client.get("/api/auth/me").status_code == 200
    account["trang_thai"] = 0
    assert client.get("/api/auth/me").status_code == 401
    account["trang_thai"] = 1
    account["mat_khau"] = "different-password"
    assert client.get("/api/auth/me").status_code == 401


def test_role_reloaded_from_db_and_logout(platform_client):
    client, state, _ = platform_client
    _, profile = configure_login(state)
    app.dependency_overrides.pop(current_user)
    client.post("/api/auth/login", json={"username": "admin", "password": "long-test-password"}, headers=ORIGIN)
    profile["loai_nhan_vien"], profile["ma_kho"] = "NHAN_VIEN", 7
    assert client.get("/api/auth/me").json()["role"] == "NHAN_VIEN"
    assert client.get("/api/data/accounts").status_code == 403
    assert client.post("/api/auth/logout", headers=ORIGIN).status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_invalid_login_and_session(platform_client):
    client, state, _ = platform_client
    configure_login(state)
    assert client.post("/api/auth/login", json={"username": "admin", "password": "wrong"}, headers=ORIGIN).status_code == 401
    assert client.post("/api/auth/login", json={"username": "admin", "password": "private" * 100}, headers=ORIGIN).status_code == 422
    app.dependency_overrides.pop(current_user)
    assert client.get("/api/data/accounts").status_code == 401
    client.cookies.set("phub_session", "invalid-token")
    assert client.get("/api/data/accounts").status_code == 401


def test_expired_token(platform_client):
    client, _, _ = platform_client
    app.dependency_overrides.pop(current_user)
    now = datetime.now(timezone.utc)
    token = jwt.encode({"sub": "TK1", "iss": "phub-backend", "aud": "phub-ui", "iat": now - timedelta(days=1), "exp": now - timedelta(hours=1), "ver": "test"}, "test-only-" + "x" * 64, algorithm="HS256")
    client.cookies.set("phub_session", token)
    assert client.get("/api/auth/me").status_code == 401


def test_login_rate_limit(platform_client):
    client, state, _ = platform_client
    configure_login(state)
    import time
    login_attempts["testclient"] = (time.monotonic(), 20)
    assert client.post("/api/auth/login", json={"username": "admin", "password": "wrong"}, headers=ORIGIN).status_code == 429


def test_invalid_stored_hash_is_not_a_server_error(platform_client):
    client, state, _ = platform_client
    account, _ = configure_login(state)
    account["mat_khau"] = "invalid-not-a-hash"
    response = client.post("/api/auth/login", json={"username": "admin", "password": "long-test-password"}, headers=ORIGIN)
    assert response.status_code == 401
    assert "invalid-not-a-hash" not in response.text


def test_bearer_token_flow_and_live_account_checks(platform_client):
    client, state, requests = platform_client
    account, profile = configure_login(state)
    app.dependency_overrides.pop(current_user)
    response = client.post("/api/auth/token", json={"username": " ADMIN@EXAMPLE.TEST ", "password": "long-test-password"})
    assert response.status_code == 200
    assert requests[0].url.params["email"] == "eq.admin@example.test"
    body = response.json()
    assert set(body) == {"access_token", "token_type", "expires_in"}
    assert body["token_type"] == "bearer" and body["expires_in"] == 28800
    assert "set-cookie" not in response.headers and not client.cookies
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["pragma"] == "no-cache"
    claims = jwt.decode(body["access_token"], "test-only-" + "x" * 64, algorithms=["HS256"],
                        issuer="phub-backend", audience="phub-ui")
    assert claims["sub"] == "TK1" and claims["exp"] - claims["iat"] == 28800
    assert "role" not in claims and "mat_khau" not in claims
    headers = {"Authorization": "Bearer " + body["access_token"]}
    assert client.get("/api/auth/me", headers=headers).json()["role"] == "ADMIN"
    assert client.get("/api/data/resources", headers=headers).status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    client.cookies.set("phub_session", "invalid-cookie")
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    client.cookies.clear()
    profile["loai_nhan_vien"], profile["ma_kho"] = "NHAN_VIEN", 7
    assert client.get("/api/auth/me", headers=headers).json()["warehouse_id"] == 7
    assert client.get("/api/admin/accounts", headers=headers).status_code == 403
    account["trang_thai"] = 0
    assert client.get("/api/auth/me", headers=headers).status_code == 401
    account["trang_thai"] = 1
    account["mat_khau"] = "changed-password"
    assert client.get("/api/auth/me", headers=headers).status_code == 401


@pytest.mark.parametrize("authorization", ["", "Basic abc", "Bearer", "Bearer ", "Bearer invalid-token"])
def test_invalid_authorization_never_falls_back_to_valid_cookie(platform_client, authorization):
    client, state, _ = platform_client
    configure_login(state)
    app.dependency_overrides.pop(current_user)
    assert client.post("/api/auth/login", json={"username": "admin", "password": "long-test-password"}, headers=ORIGIN).status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    response = client.get("/api/auth/me", headers={"Authorization": authorization})
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"


@pytest.mark.parametrize("case", ["expired", "signature", "issuer", "audience", "missing_ver", "invalid_sub"])
def test_invalid_bearer_claims_are_rejected_before_database_lookup(platform_client, case):
    client, _, requests = platform_client
    app.dependency_overrides.pop(current_user)
    now = datetime.now(timezone.utc)
    claims = {"sub": "TK1", "iss": "phub-backend", "aud": "phub-ui", "iat": now - timedelta(hours=2),
              "exp": now + timedelta(hours=1), "ver": "test"}
    secret = "test-only-" + "x" * 64
    if case == "expired":
        claims["exp"] = now - timedelta(hours=1)
    elif case == "signature":
        secret = "other-secret-" + "y" * 64
    elif case == "issuer":
        claims["iss"] = "other-issuer"
    elif case == "audience":
        claims["aud"] = "other-audience"
    elif case == "missing_ver":
        del claims["ver"]
    else:
        claims["sub"] = ""
    token = jwt.encode(claims, secret, algorithm="HS256")
    response = client.get("/api/auth/me", headers={"Authorization": "Bearer " + token})
    assert response.status_code == 401 and requests == []
    assert response.headers["www-authenticate"] == "Bearer"


@pytest.mark.parametrize("case,status", [("password", 401), ("hash", 401), ("disabled", 401), ("profile", 403)])
def test_token_issuance_rejects_invalid_accounts(platform_client, case, status):
    client, state, _ = platform_client
    account, profile = configure_login(state)
    password = "long-test-password"
    if case == "password":
        password = "wrong"
    elif case == "hash":
        account["mat_khau"] = "invalid-hash"
    elif case == "disabled":
        account["trang_thai"] = 0
    else:
        profile["trang_thai"] = 0
    response = client.post("/api/auth/token", json={"username": "admin", "password": password})
    assert response.status_code == status
    assert "access_token" not in response.json() and "set-cookie" not in response.headers


@pytest.mark.parametrize("first,second", [("token", "login"), ("login", "token")])
def test_token_and_cookie_login_share_rate_limit(platform_client, first, second):
    import time
    client, state, _ = platform_client
    configure_login(state)
    login_attempts["testclient"] = (time.monotonic(), 19)
    body = {"username": "admin", "password": "long-test-password"}
    assert client.post("/api/auth/" + first, json=body, headers=ORIGIN).status_code == 200
    assert client.post("/api/auth/" + second, json=body, headers=ORIGIN).status_code == 429


def test_token_origin_policy_and_cookie_csrf_stay_explicit(platform_client):
    client, state, requests = platform_client
    configure_login(state)
    body = {"username": "admin", "password": "long-test-password"}
    assert client.post("/api/auth/token", json=body, headers={"Origin": "https://evil.example"}).status_code == 403
    assert requests == []
    response = client.post("/api/auth/token", json=body, headers=ORIGIN)
    assert response.status_code == 200
    headers = {"Authorization": "Bearer " + response.json()["access_token"]}
    assert client.post("/api/auth/login", json=body, headers=headers).status_code == 403
    assert client.post("/api/auth/logout", headers=headers).status_code == 403
    assert client.post("/api/data/warehouses", json={"ten_kho": "Test", "dia_chi": "Test"}, headers=headers).status_code == 403
    app.dependency_overrides.pop(current_user)
    assert client.post("/api/auth/logout", headers=ORIGIN).status_code == 204
    assert client.get("/api/auth/me", headers=headers).status_code == 200
