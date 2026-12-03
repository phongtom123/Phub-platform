import type { StoreProduct } from "./storefront-data";
import type { ProductPromotionDisplay } from "@/lib/catalog/types";
export interface DetailProduct extends Omit<StoreProduct, "rating" | "reviews"> {
  isActive?: boolean;
  listedPrice?: string;
  promotion?: ProductPromotionDisplay | null;
  imageSrc?: string; mobileImageSrc?: string; currency: string; sku: string;
  stock?: "in-stock" | "check-availability"; rating?: number; reviews?: number;
  description?: string; warrantyMonths?: number; unit?: string; source?: "api";
  subcategory?: string; subcategoryId?: string;
  images?: { url: string; alt: string }[];
  specifications: { label: string; value: string }[];
}
// No fallback product collection. Detail routes load the actual catalog API.
