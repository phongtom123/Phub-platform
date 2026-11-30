"""One coded promotion rule, with normalized product/customer targeting."""
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator


Identifier = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class PromotionRuleSave(BaseModel):
    model_config = ConfigDict(extra="forbid")
    voucher: dict
    product_skus: list[Identifier] = Field(default_factory=list, max_length=100)
    customer_ids: list[Identifier] = Field(default_factory=list, max_length=100)
    tier_ids: list[Identifier] = Field(default_factory=list, max_length=100)

    @field_validator("product_skus", "customer_ids", "tier_ids")
    @classmethod
    def unique_identifiers(cls, values):
        if len(set(values)) != len(values):
            raise ValueError("Danh sách không được chứa mã trùng nhau.")
        return sorted(values)
