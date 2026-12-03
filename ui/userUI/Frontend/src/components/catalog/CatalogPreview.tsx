"use client";

import { useEffect, useRef } from "react";
import { Price } from "@/components/common/Price";
import { CatalogImage } from "@/components/common/CatalogImage";
import { useResolvedProductPrice } from "@/lib/catalog/useResolvedProductPrice";
import type { CatalogProduct } from "./catalogData";
import styles from "./Catalog.module.css";
import { ProductPreviewActions } from "@/components/shopping/ProductPreviewActions";

export function CatalogPreview({ product, onClose, locale = "en", imageSrc }: { product: CatalogProduct; onClose: () => void; locale?: "en" | "vi"; imageSrc?: string }) {
  const resolved = useResolvedProductPrice({
    sku: product.sku,
    categoryId: product.category,
    listedPrice: product.listedPrice,
    amount: product.amount,
    originalAmount: product.originalAmount,
    discountPercent: product.discountPercent,
    promotion: product.promotion,
  });
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    element?.showModal();
    document.body.style.overflow = "hidden";
    return () => { element?.close(); document.body.style.overflow = overflow; trigger?.focus(); };
  }, []);
  return <dialog ref={dialog} className={styles.preview} aria-labelledby="catalog-preview-title" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.previewContent}>
      <button className={styles.close} onClick={onClose} aria-label={locale === "vi" ? "Đóng xem nhanh" : "Close product preview"} autoFocus>×</button>
      <h2 id="catalog-preview-title">{product.name}</h2>
      <div className={styles.previewGrid}>
        <CatalogImage src={imageSrc ?? product.imageSrc} alt={product.name} width={300} height={280} />
        <div><Price amount={resolved.amount} originalAmount={resolved.originalAmount} discountPercent={resolved.discountPercent} currency={product.currency} locale={product.locale} uiLocale={locale} /><p>SKU: {product.sku}</p><p>{product.description || "Chưa có mô tả sản phẩm."}</p><ProductPreviewActions product={product} onClose={onClose}/></div>
      </div>
    </div>
  </dialog>;
}
