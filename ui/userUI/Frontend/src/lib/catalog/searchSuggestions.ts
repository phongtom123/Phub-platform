import { formatCurrency } from "@/data/storefront-data";
import { emptyFilters, type CatalogFilters } from "@/components/catalog/catalogData";
import { getProducts } from "./client";
import { mapApiPromotion, safeImageUrl, type ProductPromotionDisplay } from "./types";

export interface SearchSuggestion {
  id: string;
  name: string;
  sku: string;
  price: number;
  listedPrice?: string;
  originalPrice?: number;
  discountPercent?: number;
  promotion?: ProductPromotionDisplay | null;
  currency: string;
  categoryId?: string;
  category?: string;
  brand?: string;
  imageSrc: string;
}

export function removeVietnameseTones(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

export async function fetchSearchSuggestions(
  query: string,
  limit = 6,
  signal?: AbortSignal,
  filters: CatalogFilters = emptyFilters,
): Promise<{ items: SearchSuggestion[]; total: number }> {
  if (!query.trim()) return { items: [], total: 0 };
  const result = await getProducts({ q: query.trim(), filters, sort: "position", page: 1, pageSize: limit, view: "grid" }, signal);
  return {
    items: result.items.map(item => {
      const promotion = mapApiPromotion(item.promotion);
      const listed = Number(item.price);
      return {
        id: item.id, name: item.name, sku: item.sku,
        price: promotion ? Number(promotion.discountedPrice) : listed,
        listedPrice: item.price,
        originalPrice: promotion ? listed : undefined,
        discountPercent: promotion ? promotion.discountPercent : undefined,
        promotion,
        currency: item.currency,
        categoryId: item.category.id,
        category: item.category.name, brand: item.brand ?? undefined, imageSrc: safeImageUrl(item.images[0]?.url),
      };
    }),
    total: result.pagination.total,
  };
}

export function formatPriceDisplay(amount: number, currency = "VND"): string {
  return formatCurrency(amount, currency);
}
