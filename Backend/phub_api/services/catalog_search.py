"""Parser and evaluator for the public catalog's bounded advanced-search syntax."""
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import json
import re

from phub_api.services.catalog_promotions import effective_price


@dataclass(frozen=True)
class SearchExpression:
    operator: str
    value: str | Decimal | None = None
    left: "SearchExpression | None" = None
    right: "SearchExpression | None" = None


TOKEN_PATTERN = re.compile(r'\s*(>=|<=|[()]|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|[^\s()]+)')
INLINE_PRICE = re.compile(r"^(?:price|gia|giá)(>=|<=)(.+)$", re.IGNORECASE)
PRICE_VALUE = re.compile(r"^\d{1,16}(?:\.\d{1,2})?$")
PRICE_FIELDS = {"price", "gia", "giá"}
MAX_QUERY_LENGTH = 100
MAX_TOKENS = 50


class AdvancedSearchParser:
    def __init__(self, query: str):
        if not query or len(query) > MAX_QUERY_LENGTH:
            raise ValueError("Nhập truy vấn tìm kiếm nâng cao dài tối đa 100 ký tự.")
        self.tokens = self._tokenize(query)
        if not self.tokens or len(self.tokens) > MAX_TOKENS:
            raise ValueError("Truy vấn tìm kiếm nâng cao không hợp lệ.")
        self.position = 0

    @staticmethod
    def _tokenize(query: str) -> list[str]:
        tokens = []
        position = 0
        for match in TOKEN_PATTERN.finditer(query):
            if query[position:match.start()].strip():
                raise ValueError("Không thể phân tích truy vấn tìm kiếm.")
            tokens.append(match.group(1))
            position = match.end()
        if query[position:].strip():
            raise ValueError("Không thể phân tích truy vấn tìm kiếm.")
        return tokens

    def parse(self) -> SearchExpression:
        expression = self._parse_or()
        if self.position != len(self.tokens):
            raise ValueError("Dùng AND, OR hoặc NOT để nối các điều kiện tìm kiếm.")
        return expression

    def _peek(self) -> str | None:
        return self.tokens[self.position] if self.position < len(self.tokens) else None

    def _take(self) -> str:
        token = self._peek()
        if token is None:
            raise ValueError("Truy vấn còn thiếu điều kiện.")
        self.position += 1
        return token

    def _parse_or(self) -> SearchExpression:
        expression = self._parse_and()
        while (token := self._peek()) is not None and token.upper() == "OR":
            self._take()
            expression = SearchExpression("or", left=expression, right=self._parse_and())
        return expression

    def _parse_and(self) -> SearchExpression:
        expression = self._parse_unary()
        while (token := self._peek()) is not None:
            if token.upper() == "AND":
                self._take()
            elif token == ")" or token.upper() == "OR":
                break
            expression = SearchExpression("and", left=expression, right=self._parse_unary())
        return expression

    def _parse_unary(self) -> SearchExpression:
        token = self._peek()
        if token is None:
            raise ValueError("Truy vấn còn thiếu điều kiện.")
        if token.upper() == "NOT":
            self._take()
            return SearchExpression("not", left=self._parse_unary())
        if token == "(":
            self._take()
            expression = self._parse_or()
            if self._peek() != ")":
                raise ValueError("Thiếu dấu đóng ngoặc trong truy vấn.")
            self._take()
            return expression
        return self._parse_atom()

    def _parse_atom(self) -> SearchExpression:
        token = self._take()
        if token in {")", "(", ">=", "<="} or token.upper() in {"AND", "OR"}:
            raise ValueError("Truy vấn chứa toán tử hoặc ngoặc không đúng vị trí.")

        inline_price = INLINE_PRICE.fullmatch(token)
        if inline_price:
            return self._price_expression(inline_price.group(1), inline_price.group(2))

        if token.casefold() in PRICE_FIELDS and self._peek() in {">=", "<="}:
            operator = self._take()
            return self._price_expression(operator, self._take())

        if token[:1] in {'"', "'"} and (len(token) < 2 or not token.endswith(token[0])):
            raise ValueError("Thiếu dấu đóng ngoặc kép hoặc ngoặc đơn của cụm từ.")
        if token.startswith('"') and token.endswith('"'):
            try:
                token = json.loads(token)
            except json.JSONDecodeError:
                raise ValueError("Cụm từ trong dấu ngoặc kép không hợp lệ.") from None
        elif token.startswith("'") and token.endswith("'"):
            token = token[1:-1].replace("\\'", "'").replace("\\\\", "\\")
        elif any(character in token for character in "<>"):
            raise ValueError("Chỉ hỗ trợ toán tử giá >= và <=.")

        if not token.strip():
            raise ValueError("Điều kiện tìm kiếm không được để trống.")
        return SearchExpression("text", value=token.casefold())

    @staticmethod
    def _price_expression(operator: str, raw_value: str) -> SearchExpression:
        if not PRICE_VALUE.fullmatch(raw_value):
            raise ValueError("Giá phải là số không âm, tối đa 2 chữ số thập phân, không dùng dấu phân cách hàng nghìn.")
        try:
            value = Decimal(raw_value)
        except InvalidOperation:
            raise ValueError("Giá trong điều kiện tìm kiếm không hợp lệ.") from None
        return SearchExpression("price_gte" if operator == ">=" else "price_lte", value=value)


def parse_advanced_search(query: str) -> SearchExpression:
    return AdvancedSearchParser(query).parse()


def matches_advanced_search(expression: SearchExpression, product) -> bool:
    if expression.operator == "text":
        value = f"{product.name} {product.sku}".casefold()
        return str(expression.value) in value
    if expression.operator == "price_gte":
        return effective_price(product) >= expression.value
    if expression.operator == "price_lte":
        return effective_price(product) <= expression.value
    if expression.operator == "not":
        if expression.left is None:
            raise ValueError("Biểu thức NOT không có điều kiện.")
        return not matches_advanced_search(expression.left, product)
    if expression.operator == "and":
        if expression.left is None or expression.right is None:
            raise ValueError("Biểu thức AND không đủ điều kiện.")
        return matches_advanced_search(expression.left, product) and matches_advanced_search(expression.right, product)
    if expression.operator == "or":
        if expression.left is None or expression.right is None:
            raise ValueError("Biểu thức OR không đủ điều kiện.")
        return matches_advanced_search(expression.left, product) or matches_advanced_search(expression.right, product)
    raise ValueError("Toán tử tìm kiếm không được hỗ trợ.")
