import type { ProductCardProps } from "@/components/common/ProductCard";
import type { ProductPromotionDisplay } from "@/lib/catalog/types";
export type HomeProduct = Pick<ProductCardProps, "name" | "imageSrc" | "amount" | "originalAmount" | "discountPercent" | "stock" | "rating" | "reviewCount" | "mobileImageSrc" | "currency" | "locale"> & {
  id: string; sku?: string; isActive?: boolean; category?: string; listedPrice?: string; promotion?: ProductPromotionDisplay | null;
};
export interface ProductGroup { label: string; products: HomeProduct[] }
export interface HomeCategory { id: string; title: string; image: string; mobileImage: string; groups: ProductGroup[] }
// Home products/categories/brands come exclusively from the catalog API.
