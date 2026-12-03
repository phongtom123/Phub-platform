from decimal import Decimal
import json
from enum import Enum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator, model_validator

from phub_api.models.text import clean_text


Identifier = Annotated[str, Field(min_length=1, max_length=100)]


class CatalogSort(str, Enum):
    DEFAULT = "default"
    PRICE_ASC = "price-asc"
    PRICE_DESC = "price-desc"


class AvailableStock(BaseModel):
    sku: str
    available_quantity: int = Field(ge=0, le=2147483647)


class StockAvailability(BaseModel):
    items: list[AvailableStock]
    tax_rate: str
    currency: str


class StockStatus(str, Enum):
    IN_STOCK = "in-stock"
    OUT_OF_STOCK = "out-of-stock"


class CatalogQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    advanced: bool = Field(
        default=False,
        description="Diễn giải q theo cú pháp AND, OR, NOT, ngoặc và so sánh giá >=, <=.",
    )
    subcategory_id: list[Identifier] = Field(
        default_factory=list, max_length=50,
        description="Mã LOAI_SP_CON; lặp tham số để chọn nhiều danh mục con, kết hợp bằng OR.",
    )

    q: str | None = Field(default=None, max_length=100, description="Tìm trong tên hoặc SKU; khi advanced=true hỗ trợ AND, OR, NOT, ngoặc và giá>=/giá<=.")
    include_inactive: bool = Field(default=False, description="Hiện cả sản phẩm tạm ngừng (trạng thái 2), chỉ để xem; luôn loại sản phẩm đã ẩn (0), loại sản phẩm vẫn phải hoạt động.")
    category_id: list[Identifier] = Field(default_factory=list, max_length=20, description="Mã LOAI_SP; chỉ lọc các loại đã chọn. Lặp tham số để chọn nhiều loại, kết hợp bằng OR.")
    brand: str | None = Field(default=None, max_length=100, description="Giá trị thuong_hieu từ /api/catalog/brands; so khớp chính xác.")
    min_price: Decimal | None = Field(default=None, ge=0, max_digits=18, decimal_places=2, description="Giá thấp nhất, bao gồm mức này; giá trước thuế.")
    max_price: Decimal | None = Field(default=None, ge=0, max_digits=18, decimal_places=2, description="Giá cao nhất, bao gồm mức này; phải >= min_price.")
    color: str | None = Field(default=None, max_length=100, description="Màu từ thông số sản phẩm, không phân biệt hoa/thường. __unspecified__ chọn sản phẩm chưa ghi màu.")
    stock_status: StockStatus | None = Field(default=None, description="Còn/hết hàng khả dụng trong kho hoạt động, trừ hàng giữ cho đơn chưa xuất đã có hóa đơn hoặc khoản thu thành công; kiểm tra lại khi checkout.")
    spec: list[Annotated[str, Field(max_length=768)]] = Field(default_factory=list, max_length=40, description='Bộ lọc thông số từ /facets; mỗi giá trị là mảng JSON [key,value]. OR cùng key, AND giữa các key.')
    page: int = Field(default=1, ge=1, le=2_147_483_647)
    page_size: int = Field(default=20, ge=1, le=100)
    sort: CatalogSort = Field(default=CatalogSort.DEFAULT, description="Mặc định theo mã sản phẩm; giá bằng nhau được sắp tiếp theo mã sản phẩm.")

    @field_validator("q", "brand", "color", mode="before")
    @classmethod
    def normalize_optional_text(cls, value):
        if isinstance(value, str):
            return clean_text(value) or None
        return value

    @field_validator("category_id", "subcategory_id", mode="before")
    @classmethod
    def normalize_categories(cls, values):
        if isinstance(values, list):
            return list(dict.fromkeys(clean_text(value) for value in values))
        return values

    @model_validator(mode="after")
    def valid_price_range(self):
        if self.min_price is not None and self.max_price is not None and self.min_price > self.max_price:
            raise ValueError("Giá thấp nhất không được lớn hơn giá cao nhất.")
        return self

    @field_validator("spec")
    @classmethod
    def valid_spec_filters(cls, values):
        normalized = []
        for value in values:
            try:
                pair = json.loads(value)
            except (ValueError, TypeError):
                raise ValueError("Thông số lọc phải là mảng JSON [key,value].") from None
            if (not isinstance(pair, list) or len(pair) != 2 or not all(isinstance(item, str) for item in pair)
                    or not pair[0] or len(pair[0]) > 100 or not pair[1] or len(pair[1]) > 512):
                raise ValueError("Thông số lọc không hợp lệ.")
            key, choice = [clean_text(item) for item in pair]
            if not key or not choice:
                raise ValueError("Thông số lọc không được để trống.")
            normalized.append(json.dumps([key, choice], ensure_ascii=False))
        return list(dict.fromkeys(normalized))


class Subcategory(BaseModel):
    id: str
    name: str


class FacetOption(BaseModel):
    value: str
    label: str
    count: int = Field(ge=0)


class CatalogFacet(BaseModel):
    key: str
    label: str
    options: list[FacetOption]


class CatalogFacets(BaseModel):
    specs: list[CatalogFacet]
    brands: list[FacetOption]
    total: int = Field(ge=0)


class Category(BaseModel):
    id: str
    name: str


class CategoryTree(Category):
    children: list[Subcategory] = Field(default_factory=list)


class Brand(BaseModel):
    name: str


class ProductImage(BaseModel):
    url: str
    alt: str


class Specification(BaseModel):
    label: str
    value: str


class ProductPromotion(BaseModel):
    discounted_price: Decimal = Field(ge=0, max_digits=18, decimal_places=2, description="Giá sau khi áp dụng ưu đãi tốt nhất; chuỗi 2 chữ số thập phân.")
    discount_amount: Decimal = Field(gt=0, max_digits=18, decimal_places=2, description="Số tiền giảm cho 1 sản phẩm; chuỗi 2 chữ số thập phân.")
    discount_percent: int = Field(ge=1, le=100, description="Phần trăm giảm hiển thị (1-100).")
    voucher_code: str = Field(min_length=1, max_length=100, description="Mã quy tắc khuyến mãi công khai tốt nhất đang áp dụng.")
    promotion_id: int
    promotion_name: str
    discount_type: Literal["PHAN_TRAM", "SO_TIEN"]
    scope: Literal["ALL", "CATEGORY", "PRODUCT"]

    @field_serializer("discounted_price", "discount_amount", when_used="json")
    def serialize_amounts(self, value: Decimal) -> str:
        return format(value, ".2f")


class CatalogProduct(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "id": "SP001", "sku": "INTEL-I5-14400F", "name": "Intel Core i5-14400F",
        "category": {"id": "CPU", "name": "Vi xử lý"}, "brand": "Intel",
        "price": "2500000.00", "currency": "VND", "description": "Vi xử lý cho PC",
        "unit": "Cai", "warranty_months": 36,
        "images": [{"url": "https://example.com/cpu.jpg", "alt": "Intel Core i5-14400F"}],
        "specifications": [{"label": "Socket", "value": "LGA1700"}],
        "specifications_text": "Socket: LGA1700",
    }]})

    id: str
    sku: str
    name: str
    category: Category
    subcategory: Subcategory
    brand: str | None
    price: Decimal = Field(ge=0, max_digits=18, decimal_places=2, description="Giá bán hiện tại; JSON trả chuỗi thập phân, ví dụ 15990000.00.")
    currency: str = Field(pattern=r"^[A-Z]{3}$", description="Mã tiền tệ; mặc định VND, có thể cấu hình CATALOG_CURRENCY.")
    description: str | None
    unit: str
    warranty_months: int = Field(ge=0)
    images: list[ProductImage]
    specifications: list[Specification]
    specifications_text: str | None = Field(description="Nội dung gốc của thong_so_ky_thuat, giữ nguyên khi dữ liệu là văn bản tự do.")
    color: str | None = None
    stock_status: StockStatus | None = Field(default=None, description="Trả trạng thái khả dụng khi dùng bộ lọc tồn kho; null khi chưa kiểm tra tồn.")
    is_active: bool = Field(default=True, description="False khi admin tạm ngừng bán; không cho thêm giỏ hoặc mua.")
    promotion: ProductPromotion | None = Field(default=None, description="Ưu đãi công khai tốt nhất đang hoạt động cho 1 sản phẩm; null nếu không có ưu đãi phù hợp.")

    @field_serializer("price", when_used="json")
    def serialize_price(self, value: Decimal) -> str:
        return format(value, ".2f")


class ProductAvailability(BaseModel):
    id: str
    sku: str
    quantity: int = Field(ge=1)
    available: bool
    is_active: bool = True


class ProductPurchaseState(BaseModel):
    id: str
    sku: str
    is_active: bool
    available_quantity: int = Field(ge=0, le=2147483647)


class ProductPurchaseStates(BaseModel):
    items: list[ProductPurchaseState]


class Pagination(BaseModel):
    page: int
    page_size: int
    total: int = Field(ge=0)
    total_pages: int = Field(ge=0)


class ProductPage(BaseModel):
    model_config = ConfigDict(json_schema_extra={"examples": [{
        "items": [], "pagination": {"page": 1, "page_size": 20, "total": 0, "total_pages": 0},
    }]})

    items: list[CatalogProduct]
    pagination: Pagination


class CategoryList(BaseModel):
    items: list[CategoryTree]


class BrandList(BaseModel):
    items: list[Brand]


class ColorOption(BaseModel):
    value: str
    label: str


class ColorList(BaseModel):
    items: list[ColorOption]


class CatalogBanner(BaseModel):
    id: int
    title: str
    image_url: str
    alt_text: str
    width: int | None
    height: int | None


class BannerList(BaseModel):
    items: list[CatalogBanner]


class ErrorDetail(BaseModel):
    field: str
    message: str


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[ErrorDetail] = Field(default_factory=list)


class ErrorResponse(BaseModel):
    error: ErrorBody
