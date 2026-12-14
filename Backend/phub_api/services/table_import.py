"""Validate the entire spreadsheet before one atomic PostgREST INSERT."""
import json

from fastapi import HTTPException

from phub_api.models.resources import RESOURCES
from phub_api.repositories.tables import clean
from phub_api.services.tables import access, private_payload, read_payload, validate_combined


IMPORT_RESOURCES = frozenset({'customers', 'products', 'suppliers', 'categories', 'subcategories', 'customer-tiers'})


def import_rows(service, name, rows):
    access(name, service.user, write=True)
    if name not in IMPORT_RESOURCES:
        raise HTTPException(403, 'Bảng này không hỗ trợ nhập Excel trực tiếp. Chứng từ phải đi qua quy trình nghiệp vụ.')
    if not isinstance(rows, list) or not 1 <= len(rows) <= 200:
        raise HTTPException(422, 'Mỗi lần nhập từ 1 đến 200 dòng.')
    prepared, errors, seen, identities = [], [], set(), set()
    for index, row in enumerate(rows, start=2):
        try:
            data = read_payload(row, name, False)
            validate_combined(name, data, service.user)
            fingerprint = json.dumps(data, sort_keys=True, ensure_ascii=False)
            keys = [data.get(key) for key in RESOURCES[name].keys]
            identity = tuple(keys) if all(value is not None for value in keys) else None
            if fingerprint in seen or identity is not None and identity in identities:
                raise HTTPException(422, 'Dòng hoặc mã bị lặp trong file.')
            if name == 'products':
                sku = ('sku', data['sku'])
                if sku in identities:
                    raise HTTPException(422, 'SKU bị lặp trong file.')
                identities.add(sku)
            seen.add(fingerprint)
            if identity is not None:
                identities.add(identity)
            prepared.append(private_payload(data))
        except HTTPException as error:
            errors.append({'row': index, 'detail': error.detail})
    if errors:
        raise HTTPException(422, errors)
    # PostgREST inserts the list in one database transaction, including FK/unique checks.
    saved = service.repository.insert(name, prepared)
    return {'data': clean(saved), 'imported': len(saved)}
