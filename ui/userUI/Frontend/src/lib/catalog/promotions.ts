import { cents, decimal } from "@/lib/shopping/money";
import type { CartLine, CustomerVoucher } from "@/lib/shopping/types";
import { eligibleVoucherSubtotal, estimatedVoucherDiscount } from "@/lib/shopping/voucher";
import type { ProductPromotionDisplay } from "./types";

const SCOPE_RANK: Record<ProductPromotionDisplay["scope"], number> = {
  PRODUCT: 0,
  CATEGORY: 1,
  ALL: 2,
};

export interface PricedProductInput {
  sku?: string;
  categoryId?: string | null;
  listedPrice?: string;
  amount: number;
  originalAmount?: number;
  discountPercent?: number;
  promotion?: ProductPromotionDisplay | null;
}

export interface ResolvedProductPrice {
  amount: number;
  originalAmount?: number;
  discountPercent?: number;
  promotion: ProductPromotionDisplay | null;
}

function toPriceString(input: PricedProductInput): string | null {
  if (input.listedPrice && /^[0-9]{1,16}(\.[0-9]{1,2})?$/.test(input.listedPrice)) {
    return input.listedPrice;
  }
  const base = input.originalAmount ?? input.amount;
  if (!Number.isFinite(base) || base < 0) return null;
  return base.toFixed(2);
}

function computePercent(
  discountType: "PHAN_TRAM" | "SO_TIEN",
  discountValueCents: bigint,
  discountCents: bigint,
  priceCents: bigint,
  capped: boolean,
  clampedToPrice: boolean,
): number {
  let pct: number;
  if (discountType === "PHAN_TRAM" && !capped && !clampedToPrice) {
    pct = Number((discountValueCents + BigInt(50)) / BigInt(100));
  } else {
    pct = Number((discountCents * BigInt(200) + priceCents) / (priceCents * BigInt(2)));
  }
  return Math.min(100, Math.max(1, pct));
}

function voucherScope(voucher: CustomerVoucher): ProductPromotionDisplay["scope"] {
  if (voucher.product_skus != null) return "PRODUCT";
  if (voucher.category_id) return "CATEGORY";
  return "ALL";
}

function voucherMatchesProduct(
  voucher: CustomerVoucher,
  sku: string | undefined,
  categoryId: string | null | undefined,
): boolean {
  if (voucher.product_skus != null) {
    return Boolean(sku && voucher.product_skus.includes(sku));
  }
  if (voucher.category_id) {
    return Boolean(categoryId && categoryId === voucher.category_id);
  }
  return true;
}

interface Candidate {
  discountCents: bigint;
  scopeRank: number;
  expiresAt: string;
  code: string;
  promotion: ProductPromotionDisplay;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  if (a.discountCents !== b.discountCents) {
    return a.discountCents > b.discountCents ? -1 : 1;
  }
  if (a.scopeRank !== b.scopeRank) {
    return a.scopeRank - b.scopeRank;
  }
  if (a.expiresAt !== b.expiresAt) {
    return a.expiresAt < b.expiresAt ? -1 : 1;
  }
  return a.code.localeCompare(b.code);
}

/**
 * Merges backend public promotion with logged-in customer vouchers (tier/personal/customer-limit).
 * When customerVouchers is null/undefined (guest or not yet loaded), preserves backend public display.
 */
export function resolveProductPrice(
  input: PricedProductInput,
  customerVouchers: CustomerVoucher[] | null | undefined,
): ResolvedProductPrice {
  if (customerVouchers == null) {
    if (input.promotion) {
      return {
        amount: Number(input.promotion.discountedPrice),
        originalAmount: input.originalAmount ?? (input.listedPrice ? Number(input.listedPrice) : input.amount),
        discountPercent: input.promotion.discountPercent,
        promotion: input.promotion,
      };
    }
    return {
      amount: input.amount,
      originalAmount: input.originalAmount,
      discountPercent: input.discountPercent,
      promotion: null,
    };
  }

  const listedStr = toPriceString(input);
  if (!listedStr) {
    return { amount: input.amount, promotion: null };
  }
  const priceCents = cents(listedStr);
  const listedNumber = Number(listedStr);
  if (priceCents <= BigInt(0)) {
    return { amount: listedNumber, promotion: null };
  }

  const byCode = new Map<string, CustomerVoucher>();
  for (const voucher of customerVouchers) {
    byCode.set(voucher.code.trim().toUpperCase(), voucher);
  }

  const publicPromo = input.promotion ?? null;
  const publicCode = publicPromo?.voucherCode.trim().toUpperCase() ?? null;
  const candidates: Candidate[] = [];

  for (const voucher of customerVouchers) {
    if (voucher.unavailable_reason !== null) continue;
    if (!voucherMatchesProduct(voucher, input.sku, input.categoryId)) continue;
    if (priceCents < cents(voucher.minimum_order)) continue;

    const valueCents = cents(voucher.discount_value);
    let discountCents: bigint;
    let capped = false;
    if (voucher.discount_type === "PHAN_TRAM") {
      const raw = (priceCents * valueCents + BigInt(5000)) / BigInt(10000);
      if (voucher.maximum_discount !== null && raw > cents(voucher.maximum_discount)) {
        discountCents = cents(voucher.maximum_discount);
        capped = true;
      } else {
        discountCents = raw;
      }
    } else {
      discountCents = valueCents;
    }

    const clampedToPrice = discountCents >= priceCents;
    if (clampedToPrice) discountCents = priceCents;
    if (discountCents <= BigInt(0)) continue;

    const discountPercent = computePercent(
      voucher.discount_type,
      valueCents,
      discountCents,
      priceCents,
      capped,
      clampedToPrice,
    );
    const scope = voucherScope(voucher);
    const code = voucher.code.trim().toUpperCase();
    const matchedPublic = publicCode === code ? publicPromo : null;

    candidates.push({
      discountCents,
      scopeRank: SCOPE_RANK[scope],
      expiresAt: voucher.expires_at,
      code,
      promotion: {
        discountedPrice: decimal(priceCents - discountCents),
        discountAmount: decimal(discountCents),
        discountPercent,
        voucherCode: voucher.code,
        promotionId: matchedPublic?.promotionId,
        promotionName: matchedPublic?.promotionName,
        audienceLabel: voucher.audience_label ?? null,
        discountType: voucher.discount_type,
        scope,
      },
    });
  }

  // Keep backend public promotion if it was outside customer_voucher_choices_v3's 50-item cap
  // and not explicitly marked unavailable for this customer.
  if (publicPromo && publicCode && !byCode.has(publicCode)) {
    const publicDiscountCents = cents(publicPromo.discountAmount);
    if (publicDiscountCents > BigInt(0) && publicDiscountCents <= priceCents) {
      candidates.push({
        discountCents: publicDiscountCents,
        scopeRank: SCOPE_RANK[publicPromo.scope],
        expiresAt: "9999-12-31T23:59:59Z",
        code: publicCode,
        promotion: publicPromo,
      });
    }
  }

  if (!candidates.length) {
    return { amount: listedNumber, promotion: null };
  }

  candidates.sort(compareCandidates);
  const best = candidates[0].promotion;
  return {
    amount: Number(best.discountedPrice),
    originalAmount: listedNumber,
    discountPercent: best.discountPercent,
    promotion: best,
  };
}

/**
 * Selects the single eligible voucher giving the largest discount for the selected cart lines.
 * Returns null if no voucher qualifies or if category metadata is missing for scoped vouchers.
 */
export function bestVoucherForCart(
  vouchers: CustomerVoucher[],
  selectedLines: Pick<CartLine, "sku" | "category_id" | "unit_price" | "quantity" | "unavailable">[],
  excludedCodes?: ReadonlySet<string>,
): string | null {
  const activeLines = selectedLines.filter(line => !line.unavailable && line.quantity > 0);
  if (!activeLines.length || !vouchers.length) return null;

  let subtotalCents = BigInt(0);
  const pseudoItems = activeLines.map(line => {
    const gross = cents(line.unit_price) * BigInt(line.quantity);
    subtotalCents += gross;
    return {
      sku: line.sku,
      category_id: line.category_id ?? null,
      gross_total: decimal(gross),
    };
  });
  if (subtotalCents <= BigInt(0)) return null;
  const subtotal = decimal(subtotalCents);

  let best: { code: string; discount: bigint; expiresAt: string } | null = null;
  for (const voucher of vouchers) {
    if (voucher.unavailable_reason !== null) continue;
    const normalized = voucher.code.trim().toUpperCase();
    if (excludedCodes?.has(normalized)) continue;

    const eligible = eligibleVoucherSubtotal(
      voucher,
      subtotal,
      pseudoItems as Parameters<typeof eligibleVoucherSubtotal>[2],
    );
    if (eligible === null || eligible <= BigInt(0) || eligible < cents(voucher.minimum_order)) {
      continue;
    }
    const discount = estimatedVoucherDiscount(voucher, eligible);
    if (discount <= BigInt(0)) continue;

    if (
      !best
      || discount > best.discount
      || (discount === best.discount && (
        voucher.expires_at < best.expiresAt
        || (voucher.expires_at === best.expiresAt && normalized.localeCompare(best.code) < 0)
      ))
    ) {
      best = { code: voucher.code, discount, expiresAt: voucher.expires_at };
    }
  }

  return best?.code ?? null;
}
