"""Shared text search composes with repository ownership, filters and pagination."""
import json
import re

import httpx
import pytest
from postgrest import SyncPostgrestClient

from phub_api.repositories.admin_accounts import smart_search_pattern
from phub_api.repositories.search import search


@pytest.fixture
def search_client():
    requests = []

    def handle(request):
        requests.append(request)
        return httpx.Response(200, json=[], headers={"content-range": "*/0"})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        yield SyncPostgrestClient("https://fixture.test/rest/v1", http_client=client), requests


@pytest.mark.parametrize("keyword", ["Acer", "Máy tính", "a.*", '),ma_kh.eq."OTHER"', r"100%_* (a) \ b"])
def test_basic_search_treats_input_as_literal_and_preserves_query_scope(search_client, keyword):
    db, requests = search_client
    query = db.table("KHACH_HANG").select("ma_kh,ten_kh,sdt", count="exact").eq("ma_kh", "OWN")

    query = search(query, keyword, ("ten_kh", "sdt"))
    assert not requests, "Search must allow adding filters before executing once"
    result = query.is_("luu_tru_luc", "null").order("ma_kh").range(5, 9).execute()

    assert len(requests) == 1 and result.count == 0
    params = requests[0].url.params
    assert params["ma_kh"] == "eq.OWN" and params["luu_tru_luc"] == "is.null"
    assert params["offset"] == "5" and params["limit"] == "5"
    assert params["order"] == "ma_kh.asc"
    assert requests[0].headers["prefer"] == "count=exact"
    expression = params["or"]
    prefix = "(ten_kh.imatch."
    pattern, end = json.JSONDecoder().raw_decode(expression[len(prefix):])
    assert expression.startswith(prefix)
    assert expression[len(prefix) + end:] == f",sdt.imatch.{json.dumps(pattern, ensure_ascii=False)})"
    assert re.search(pattern, keyword.swapcase(), re.IGNORECASE)
    if keyword == "a.*":
        assert not re.search(pattern, "abc", re.IGNORECASE)


@pytest.mark.parametrize("keyword,fields", [("", ("ten_kh",)), (None, ("ten_kh",)), ("Acer", ())])
def test_search_without_text_conditions_keeps_existing_filters(search_client, keyword, fields):
    db, requests = search_client
    query = db.table("KHACH_HANG").select("ma_kh").eq("ma_kh", "OWN")
    search(query, keyword, fields).execute()
    assert "or" not in requests[0].url.params
    assert requests[0].url.params["ma_kh"] == "eq.OWN"


@pytest.mark.parametrize("keyword", ["SAVE", ""])
def test_advanced_search_combines_required_scope_and_extra_match_in_one_or(search_client, keyword):
    db, requests = search_client
    query = db.table("VOUCHER").select("ma_code").eq("ma_ctkm", 7)
    search(
        query, keyword, ("ma_code",),
        extra_conditions=("ma_voucher.eq.12",),
        within="pham_vi_san_pham.eq.SAN_PHAM,ma_loai_sp_ap_dung.not.is.null",
    ).execute()
    params = requests[0].url.params
    assert len(params.get_list("or")) == 1
    assert params["ma_ctkm"] == "eq.7"
    assert params["or"].startswith("(and(or(")
    assert "ma_voucher.eq.12" in params["or"]
    assert "or(pham_vi_san_pham.eq.SAN_PHAM,ma_loai_sp_ap_dung.not.is.null)" in params["or"]
    assert ("ma_code.imatch" in params["or"]) == bool(keyword)


def test_advanced_scope_is_applied_even_without_keyword(search_client):
    db, requests = search_client
    query = db.table("VOUCHER").select("ma_code")
    search(query, "", ("ma_code",), within="ma_loai_sp_ap_dung.not.is.null").execute()
    assert requests[0].url.params["or"] == "(ma_loai_sp_ap_dung.not.is.null)"


def test_account_search_can_reuse_basic_search_with_accent_insensitive_matching(search_client):
    db, requests = search_client
    query = db.table("TAI_KHOAN").select("ma_tk")
    search(query, "nguyen", ("ten_tai_khoan",), pattern_builder=smart_search_pattern).execute()
    expression = requests[0].url.params["or"]
    prefix = "(ten_tai_khoan.imatch."
    pattern, _ = json.JSONDecoder().raw_decode(expression[len(prefix):])
    assert re.search(pattern, "Nguyễn", re.IGNORECASE)
    assert not re.search(pattern, "Trần", re.IGNORECASE)
