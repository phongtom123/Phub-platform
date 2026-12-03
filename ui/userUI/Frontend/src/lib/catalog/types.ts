import type { CatalogProduct, CatalogFilters, CatalogSort } from "@/components/catalog/catalogData";
import type { DetailProduct } from "@/data/product-details";
import { resolveProductMediaUrl } from "@/lib/media";

export interface ApiProductPromotion {
  discounted_price: string;
  discount_amount: string;
  discount_percent: number;
  voucher_code: string;
  promotion_id: number;
  promotion_name: string;
  discount_type: "PHAN_TRAM" | "SO_TIEN";
  scope: "ALL" | "CATEGORY" | "PRODUCT";
}

export interface ProductPromotionDisplay {
  discountedPrice: string;
  discountAmount: string;
  discountPercent: number;
  voucherCode: string;
  promotionId?: number;
  promotionName?: string;
  audienceLabel?: string | null;
  discountType: "PHAN_TRAM" | "SO_TIEN";
  scope: "ALL" | "CATEGORY" | "PRODUCT";
}

export interface ApiProduct {
  is_active?: boolean;
  id: string; sku: string; name: string;
  category: { id: string; name: string }; brand: string | null;
  subcategory: { id: string; name: string };
  price: string; currency: string; description: string | null;
  unit: string; warranty_months: number;
  images: { url: string; alt: string }[];
  specifications: { label: string; value: string }[];
  specifications_text: string | null;
  promotion?: ApiProductPromotion | null;
}
export interface CatalogSubcategory { id: string; label: string }
export interface CatalogCategory { id: string; label: string; children: CatalogSubcategory[] }
export interface CatalogMetadata {
  categories: CatalogCategory[];
  brands: { id: string; name: string }[];
}
export interface FacetOption { value: string; label: string; count: number }
export interface CatalogFacet { key: string; label: string; options: FacetOption[] }
export interface CatalogFacets { specs: CatalogFacet[]; brands: FacetOption[]; total: number }
export interface CatalogPagination { page: number; page_size: number; total: number; total_pages: number }
export interface ApiProductPage { items: ApiProduct[]; pagination: CatalogPagination }
export interface CatalogRequest {
  q: string; filters: CatalogFilters; sort: CatalogSort;
  page: number; pageSize: number; view: "grid" | "list";
}

export const placeholderImage = "/images/catalog/product-placeholder.svg";

export function safeImageUrl(value: string | undefined): string {
  if (!value?.trim()) return placeholderImage;
  const source = value.trim();
  if (/^https?:\/\//i.test(source)) return source;
  if (source.startsWith("/") && !source.startsWith("//")) return resolveProductMediaUrl(source);
  if (!source.includes(":") && !source.startsWith("//")) return resolveProductMediaUrl(`/${source}`);
  return placeholderImage;
}

export function mapApiPromotion(promotion: ApiProductPromotion | null | undefined): ProductPromotionDisplay | null {
  if (!promotion) return null;
  return {
    discountedPrice: promotion.discounted_price,
    discountAmount: promotion.discount_amount,
    discountPercent: promotion.discount_percent,
    voucherCode: promotion.voucher_code,
    promotionId: promotion.promotion_id,
    promotionName: promotion.promotion_name,
    discountType: promotion.discount_type,
    scope: promotion.scope,
  };
}

export function catalogProduct(product: ApiProduct): CatalogProduct {
  const promotion = mapApiPromotion(product.promotion);
  const listed = Number(product.price);
  return {
    id: product.id, sku: product.sku, name: product.name, isActive: product.is_active !== false,
    category: product.category.id, categoryName: product.category.name,
    subcategory: product.subcategory.id, subcategoryName: product.subcategory.name,
    brand: product.brand ?? "", color: "", position: 0,
    listedPrice: product.price,
    amount: promotion ? Number(promotion.discountedPrice) : listed,
    originalAmount: promotion ? listed : undefined,
    discountPercent: promotion ? promotion.discountPercent : undefined,
    promotion,
    currency: product.currency, locale: "vi-VN",
    imageSrc: safeImageUrl(product.images[0]?.url),
    description: product.description ?? "", specifications: product.specifications,
  };
}

export function detailProduct(product: ApiProduct): DetailProduct {
  const promotion = mapApiPromotion(product.promotion);
  return {
    id: product.id, sku: product.sku, name: product.name, isActive: product.is_active !== false,
    brand: product.brand ?? "", category: product.category.name, categoryId: product.category.id,
    subcategory: product.subcategory.name, subcategoryId: product.subcategory.id,
    price: Number(product.price), listedPrice: product.price, promotion,
    currency: product.currency,
    imageSrc: safeImageUrl(product.images[0]?.url),
    images: product.images.map(image => ({ ...image, url: safeImageUrl(image.url) })),
    description: product.description ?? "", specifications: product.specifications,
    warrantyMonths: product.warranty_months, unit: product.unit, source: "api",
    visual: "", visualDetail: "", accent: "#0156ff",
  };
}

export function productHref(id: string): string {
  return `/main/product/${encodeURIComponent(id)}`;
}
