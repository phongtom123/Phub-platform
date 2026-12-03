"use client";

import { useMemo } from "react";
import { useOptionalShopping } from "@/components/shopping/ShoppingProvider";
import { resolveProductPrice, type PricedProductInput, type ResolvedProductPrice } from "./promotions";

export function useResolvedProductPrice(input: PricedProductInput): ResolvedProductPrice {
  const shop = useOptionalShopping();
  const vouchers = shop?.authStatus === "authenticated" ? shop.customerVouchers?.items ?? null : null;
  const { sku, categoryId, listedPrice, amount, originalAmount, discountPercent, promotion } = input;
  return useMemo(
    () => resolveProductPrice({ sku, categoryId, listedPrice, amount, originalAmount, discountPercent, promotion }, vouchers),
    [sku, categoryId, listedPrice, amount, originalAmount, discountPercent, promotion, vouchers],
  );
}
