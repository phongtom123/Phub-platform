from contextlib import contextmanager

import httpx
import pytest
from fastapi import HTTPException
from postgrest import SyncPostgrestClient

from phub_api.models.user import User
from phub_api.repositories.tables import TablesRepository
from phub_api.services.tables import TablesService


@contextmanager
def receipt_service(lines, headers=None, count=None):
    headers = [{"ma_phieu_nhap": 11}, {"ma_phieu_nhap": 12}] if headers is None else headers
    calls = []

    def handle(request):
        calls.append(request)
        if request.url.path.endswith('/PHIEU_NHAP'):
            batch, total, start = headers, len(headers), 0
        else:
            assert request.url.path.endswith('/CT_PHIEU_NHAP')
            start = int(request.url.params['offset'])
            batch, total = lines[start:start + int(request.url.params['limit'])], len(lines) if count is None else count
        return httpx.Response(200, json=batch, headers={'content-range': f'{start}-{start + len(batch) - 1}/{total}'})

    with httpx.Client(transport=httpx.MockTransport(handle)) as client:
        repository = TablesRepository(SyncPostgrestClient('https://fixture.test/rest/v1', http_client=client))
        yield TablesService(repository, User('STAFF', 'staff', 'NHAN_VIEN', 'Staff', employee_id='NV', warehouse_id=1)), calls


def line(sku, price, quantity=1, receipt_id=11):
    return {'ma_phieu_nhap': receipt_id, 'sku': sku, 'so_luong_nhap': quantity, 'gia_nhap': price}


def test_receipt_page_totals_are_exact_scoped_and_include_empty_drafts():
    with receipt_service([line('A', '9007199254740991.11', 3), line('B', '0.10', 2)]) as (service, calls):
        result = service.read('receipts', 1, 20, '', None, None)
        assert result['receipt_totals'] == {'11': '27021597764222973.53', '12': '0.00'}
        assert len(calls) == 2, 'Read all visible totals in one batch, not one request per receipt'
        assert calls[1].url.params['ma_phieu_nhap'] == 'in.(11,12)'
        assert calls[1].url.params['select'] == 'ma_phieu_nhap,sku,so_luong_nhap,gia_nhap::text'
        assert calls[1].url.params['order'] == 'ma_phieu_nhap.asc,sku.asc'


def test_receipt_totals_read_all_line_pages_without_truncation():
    with receipt_service([line(str(index), '0.10', 3) for index in range(501)]) as (service, calls):
        assert service.read('receipts', 1, 20, '', None, None)['receipt_totals']['11'] == '150.30'
        assert [request.url.params.get('offset') for request in calls[1:]] == ['0', '500']


@pytest.mark.parametrize('lines,count', [
    ([line('A', '10.00'), line('A', '10.00')], None),
    ([line('A', '10.00', receipt_id=99)], None),
    ([line('A', 0.1)], None),
    ([line('A', '-1.00')], None),
    ([line('A', '10.00')], 2),
])
def test_receipt_totals_reject_invalid_or_incomplete_lines(lines, count):
    with receipt_service(lines, count=count) as (service, _):
        with pytest.raises(HTTPException) as caught:
            service.read('receipts', 1, 20, '', None, None)
        assert caught.value.status_code == 409


def test_empty_receipt_page_does_not_query_other_receipts():
    with receipt_service([], headers=[]) as (service, calls):
        assert service.read('receipts', 1, 20, '', None, None)['receipt_totals'] == {}
        assert len(calls) == 1
