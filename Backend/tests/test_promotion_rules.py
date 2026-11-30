from copy import deepcopy

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from postgrest import SyncPostgrestClient

from phub_api.controllers.promotion_rules import router
from phub_api.dependencies.promotion_rules import get_service
from phub_api.models.user import User
from phub_api.repositories.promotion_rules import PromotionRulesRepository
from phub_api.schemas.promotion_rules import PromotionRuleSave
from phub_api.services.promotion_rules import PromotionRulesService
from phub_api.services.tables import resource_metadata


def staff(role="NHAN_VIEN"):
    return User("STAFF", "staff", role, "Staff", employee_id="NV" if role != "KHACH_HANG" else None,
                customer_id="KH" if role == "KHACH_HANG" else None, warehouse_id=1 if role == "NHAN_VIEN" else None)


def payload(**values):
    return {"voucher": {"ma_ctkm": 1, "ma_code": " save10 ", "loai_giam": "PHAN_TRAM", "gia_tri_giam": "10.00", **values},
            "product_skus": [], "customer_ids": [], "tier_ids": []}


class Repository:
    def __init__(self):
        self.calls = []
        self.result = {"voucher": {"ma_voucher": 1}, "product_skus": [], "customer_ids": [], "tier_ids": []}

    def read(self, account_id, voucher_id):
        self.calls.append(("read", account_id, voucher_id))
        return deepcopy(self.result)

    def save(self, account_id, voucher_id, body):
        self.calls.append(("save", account_id, voucher_id, deepcopy(body)))
        return deepcopy(self.result)


@pytest.fixture
def setup():
    repository = Repository()
    service = PromotionRulesService(repository, staff())
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_service] = lambda: service
    with TestClient(app) as client:
        yield client, service, repository


def test_rule_write_normalizes_code_uses_server_actor_and_keeps_targets_in_one_call(setup):
    client, _, repository = setup
    body = payload(pham_vi_san_pham="SAN_PHAM", doi_tuong_ap_dung="CA_NHAN")
    body.update(product_skus=["S2", "S1"], customer_ids=["KH"])
    response = client.post("/api/staff/promotions/rules", json=body, headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 201
    call, actor, voucher_id, written = repository.calls[0]
    assert (call, actor, voucher_id) == ("save", "STAFF", None)
    assert written["voucher"]["ma_code"] == "SAVE10"
    assert written["product_skus"] == ["S1", "S2"]
    assert written["customer_ids"] == ["KH"]
    assert written["voucher"]["ngay_tao"]
    assert len(repository.calls) == 1
    assert response.headers["cache-control"] == "no-store"


def test_update_and_read_use_explicit_rule_id_and_verified_actor(setup):
    client, _, repository = setup
    response = client.put("/api/staff/promotions/rules/2", json=payload(), headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 200
    assert repository.calls[0][:3] == ("save", "STAFF", 2)
    assert client.get("/api/staff/promotions/rules/2").status_code == 200
    assert repository.calls[1] == ("read", "STAFF", 2)


@pytest.mark.parametrize("role", ["KHACH_HANG", "ADMIN"])
def test_rule_recipient_lists_and_writes_are_staff_only(setup, role):
    client, service, repository = setup
    service.user = staff(role)
    assert client.get("/api/staff/promotions/rules/1").status_code == 403
    assert client.post("/api/staff/promotions/rules", json=payload(), headers={"Origin": "http://localhost:3000"}).status_code == 403
    assert repository.calls == []


@pytest.mark.parametrize("changes", [
    {"product_skus": ["S1"]}, {"customer_ids": ["KH"]}, {"tier_ids": ["VIP"]},
    {"product_skus": ["S1", "S1"]}, {"customer_ids": [""]}, {"tier_ids": ["VIP"] * 101},
    {"account_id": "FORGED"},
])
def test_invalid_or_forged_target_lists_never_reach_repository(setup, changes):
    client, _, repository = setup
    body = {**payload(), **changes}
    assert client.post("/api/staff/promotions/rules", json=body, headers={"Origin": "http://localhost:3000"}).status_code == 422
    assert repository.calls == []


@pytest.mark.parametrize("values", [
    {"pham_vi_san_pham": "SAN_PHAM"}, {"doi_tuong_ap_dung": "CA_NHAN"}, {"doi_tuong_ap_dung": "HANG_KHACH"},
    {"so_thang_xet_hang": 0}, {"so_thang_xet_hang": 121}, {"gia_tri_giam": "101.00"},
    {"pham_vi_san_pham": "UNKNOWN"}, {"ngay_tao": "2026-01-01T00:00:00Z"},
])
def test_incomplete_scope_invalid_window_discount_or_system_fields_are_rejected(setup, values):
    client, _, repository = setup
    assert client.post("/api/staff/promotions/rules", json=payload(**values), headers={"Origin": "http://localhost:3000"}).status_code == 422
    assert repository.calls == []


def test_origin_is_required_for_rule_writes(setup):
    client, _, repository = setup
    assert client.post("/api/staff/promotions/rules", json=payload()).status_code == 403
    assert repository.calls == []


@pytest.mark.parametrize("values", [
    {"kieu_ky_xet_hang": "QUY", "xet_hang_tu_luc": "2026-10-01T00:00:00+07:00", "xet_hang_den_luc": "2027-01-01T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "THANG", "xet_hang_tu_luc": "2024-02-01T00:00:00+07:00", "xet_hang_den_luc": "2024-03-01T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "NGAY", "xet_hang_tu_luc": "2026-11-22T17:00:00Z", "xet_hang_den_luc": "2026-11-23T17:00:00Z"},
    {"kieu_ky_xet_hang": "KHUNG_GIO", "xet_hang_tu_luc": "2026-11-01T00:00:00+07:00", "xet_hang_den_luc": "2026-12-01T00:00:00+07:00", "gio_xet_hang_tu": "08:00", "gio_xet_hang_den": "17:00"},
])
def test_calendar_periods_are_validated_and_forwarded_atomically(setup, values):
    client, _, repository = setup
    response = client.post("/api/staff/promotions/rules", json=payload(**values), headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 201
    written = repository.calls[0][3]["voucher"]
    assert written["kieu_ky_xet_hang"] == values["kieu_ky_xet_hang"]
    assert written["xet_hang_tu_luc"]


@pytest.mark.parametrize("values", [
    {"kieu_ky_xet_hang": "QUY", "xet_hang_tu_luc": "2026-05-01T00:00:00+07:00", "xet_hang_den_luc": "2026-08-01T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "THANG", "xet_hang_tu_luc": "2026-05-01T00:00:00+07:00", "xet_hang_den_luc": "2026-07-01T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "NGAY", "xet_hang_tu_luc": "2026-11-24T00:00:00+07:00", "xet_hang_den_luc": "2026-11-23T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "NGAY", "xet_hang_tu_luc": "2026-11-23T00:00:00", "xet_hang_den_luc": "2026-11-24T00:00:00"},
    {"kieu_ky_xet_hang": "NGAY", "xet_hang_tu_luc": "2026-11-23T08:00:00+07:00", "xet_hang_den_luc": "2026-11-24T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "QUY"},
    {"kieu_ky_xet_hang": "GAN_NHAT", "xet_hang_tu_luc": "2026-11-23T00:00:00+07:00"},
    {"kieu_ky_xet_hang": "KHUNG_GIO", "xet_hang_tu_luc": "2026-11-23T00:00:00+07:00", "xet_hang_den_luc": "2026-11-24T00:00:00+07:00", "gio_xet_hang_tu": "17:00", "gio_xet_hang_den": "08:00"},
    {"kieu_ky_xet_hang": "KHUNG_GIO", "xet_hang_tu_luc": "2026-11-23T00:00:00+07:00", "xet_hang_den_luc": "2026-11-24T00:00:00+07:00", "gio_xet_hang_tu": "08:00", "gio_xet_hang_den": "08:00"},
    {"kieu_ky_xet_hang": "THANG", "xet_hang_tu_luc": "2026-11-01T00:00:00+07:00", "xet_hang_den_luc": "2026-12-01T00:00:00+07:00", "so_thang_xet_hang": 12},
])
def test_invalid_calendar_period_is_rejected_without_writes(setup, values):
    client, _, repository = setup
    assert client.post("/api/staff/promotions/rules", json=payload(**values), headers={"Origin": "http://localhost:3000"}).status_code == 422
    assert repository.calls == []


@pytest.mark.parametrize("code,status", [("FORBIDDEN", 403), ("NOT_FOUND", 404), ("VALIDATION_ERROR", 422), ("DUPLICATE_CODE", 409)])
def test_rpc_errors_preserve_public_status(setup, code, status):
    _, service, repository = setup
    repository.result = {"error": {"code": code}}
    with pytest.raises(HTTPException) as error:
        service.save(PromotionRuleSave.model_validate(payload()))
    assert error.value.status_code == status


def test_tier_management_is_available_to_staff_and_not_customers():
    tiers = next(item for item in resource_metadata(staff()) if item["name"] == "customer-tiers")
    assert tiers["writable"] is True
    assert {c["name"] for c in tiers["columns"]} >= {"ma_hang", "ten_hang", "chi_tieu_toi_thieu"}
    assert not any(item["name"] == "customer-tiers" for item in resource_metadata(staff("KHACH_HANG")))


def test_repository_uses_atomic_rpcs_and_never_splits_target_writes():
    calls = []
    def handle(request):
        import json
        calls.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json={"voucher": {}, "product_skus": [], "customer_ids": [], "tier_ids": []})
    with httpx.Client(transport=httpx.MockTransport(handle)) as http_client:
        repository = PromotionRulesRepository(SyncPostgrestClient("https://fixture.test/rest/v1", http_client=http_client))
        repository.read("ACTOR", 3)
        repository.save("ACTOR", 3, {"voucher": {"ma_code": "X"}, "customer_ids": ["KH"]})
    assert calls == [
        ("/rest/v1/rpc/staff_promotion_rule_read_v1", {"p_account_id": "ACTOR", "p_voucher_id": 3}),
        ("/rest/v1/rpc/staff_promotion_rule_save_v1", {"p_account_id": "ACTOR", "p_voucher_id": 3, "p_payload": {"voucher": {"ma_code": "X"}, "customer_ids": ["KH"]}}),
    ]
