import styles from "./store.module.css";

export interface PriceProps {
  amount: number;
  originalAmount?: number;
  discountPercent?: number;
  currency?: string;
  locale?: string;
  className?: string;
  uiLocale?: "en" | "vi";
  showTaxNotice?: boolean;
}

export function TaxNotice() {
  return null;
}

export function Price({ amount, originalAmount, discountPercent, currency = "USD", locale = "en-US", className, uiLocale = "en" }: PriceProps) {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency });
  const hasDiscount = originalAmount !== undefined && originalAmount > amount;
  const percent = hasDiscount
    ? (discountPercent ?? Math.min(100, Math.max(1, Math.round(((originalAmount - amount) / originalAmount) * 100))))
    : undefined;
  return (
    <div className={[styles.price, hasDiscount && styles.priceDiscounted, className].filter(Boolean).join(" ")}>
      <strong className={hasDiscount ? styles.salePrice : undefined}>
        <span className={styles.srOnly}>
          {uiLocale === "vi" ? (hasDiscount ? "Giá sau giảm: " : "Giá bán: ") : (hasDiscount ? "Sale price: " : "Current price: ")}
        </span>
        {format.format(amount)}
      </strong>
      {hasDiscount && (
        <span className={styles.originalPriceRow}>
          <del>
            <span className={styles.srOnly}>{uiLocale === "vi" ? "Giá gốc: " : "Original price: "}</span>
            {format.format(originalAmount)}
          </del>
          {percent !== undefined && (
            <span className={styles.discountPercent} aria-label={uiLocale === "vi" ? `Giảm ${percent}%` : `${percent}% off`}>
              -{percent}%
            </span>
          )}
        </span>
      )}
    </div>
  );
}
