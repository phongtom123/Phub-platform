import json
import re


def search(query, keyword, fields, *, extra_conditions=(), within=None, pattern_builder=re.escape):
    conditions = []
    if keyword:
        pattern = json.dumps(pattern_builder(keyword), ensure_ascii=False)
        for field in fields:
            conditions.append(f"{field}.imatch.{pattern}")

    conditions.extend(extra_conditions)
    search_filter = ",".join(conditions)
    if within:
        search_filter = f"and(or({search_filter}),or({within}))" if search_filter else within

    if search_filter:
        query = query.or_(search_filter)
    return query
