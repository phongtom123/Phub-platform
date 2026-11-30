from decimal import Decimal
from types import SimpleNamespace

import pytest

from phub_api.services.catalog_search import matches_advanced_search, parse_advanced_search


def product(name, sku="SKU", price="100.00"):
    return SimpleNamespace(name=name, sku=sku, price=Decimal(price))


def test_boolean_precedence_parentheses_and_not():
    expression = parse_advanced_search("RTX OR (CPU AND NOT AMD)")
    assert matches_advanced_search(expression, product("RTX graphics card"))
    assert matches_advanced_search(expression, product("Intel CPU"))
    assert not matches_advanced_search(expression, product("AMD CPU"))
    assert not matches_advanced_search(expression, product("Memory module"))


def test_price_comparisons_are_inclusive_and_can_be_combined_with_text():
    expression = parse_advanced_search("RTX AND giá >= 1000 AND price<=2000")
    assert matches_advanced_search(expression, product("RTX card", price="1000"))
    assert matches_advanced_search(expression, product("RTX card", price="2000"))
    assert not matches_advanced_search(expression, product("RTX card", price="2000.01"))
    assert not matches_advanced_search(expression, product("CPU", price="1500"))


def test_quoted_text_is_a_single_search_term():
    expression = parse_advanced_search('"RTX 4070" AND NOT Intel')
    assert matches_advanced_search(expression, product("RTX 4070 SUPER"))
    assert not matches_advanced_search(expression, product("RTX 4070 Intel"))


def test_adjacent_words_are_implicitly_anded_across_name_and_sku():
    expression = parse_advanced_search("PC 4070")
    assert matches_advanced_search(expression, product("Gaming desktop 4070", sku="PC-GAMING"))
    assert not matches_advanced_search(expression, product("Gaming desktop 4070", sku="DESKTOP"))


@pytest.mark.parametrize("query", [
    "", "RTX AND", "OR RTX", "(RTX OR CPU", "gia>=1,000",
    "price>100", "RTX AND ()", '"RTX', "'Intel",
])
def test_invalid_advanced_search_syntax_is_rejected(query):
    with pytest.raises(ValueError):
        parse_advanced_search(query)
