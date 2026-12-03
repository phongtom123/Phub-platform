"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Button } from "@/components/common/Button";
import { Price } from "@/components/common/Price";
import { CatalogImage } from "@/components/common/CatalogImage";
import { useResolvedProductPrice } from "@/lib/catalog/useResolvedProductPrice";
import { productHref } from "@/lib/catalog/types";
import type { HomeProduct } from "./homeData";
import styles from "./Home.module.css";

function HomeDialogPrice({ product }: { product: HomeProduct }) {
  const resolved = useResolvedProductPrice({
    sku: product.sku,
    categoryId: product.category,
    listedPrice: product.listedPrice,
    amount: product.amount,
    originalAmount: product.originalAmount,
    discountPercent: product.discountPercent,
    promotion: product.promotion,
  });
  return <Price amount={resolved.amount} originalAmount={resolved.originalAmount} discountPercent={resolved.discountPercent} currency={product.currency} locale="vi-VN" uiLocale="vi" />;
}

export type HomeDialogContent =
  | { type: "product"; product: HomeProduct }
  | { type: "catalog"; title: string; products: HomeProduct[] }
  | { type: "financing" };

export function HomeDialog({ content, onClose, onSelect }: { content: HomeDialogContent; onClose: () => void; onSelect: (product: HomeProduct) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { element?.close(); document.body.style.overflow = previousOverflow; };
  }, []);
  const title = content.type === "product" ? content.product.name : content.type === "catalog" ? content.title : "Thông tin thanh toán";
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="home-dialog-heading" aria-describedby="home-demo-note" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={styles.dialogBody}>
      <button className={styles.close} aria-label="Đóng cửa sổ" onClick={onClose} autoFocus>×</button>
      <h2 id="home-dialog-heading">{title}</h2>
      <p id="home-demo-note" className={styles.demoNote}>{content.type === "financing" ? "Dịch vụ trả góp hiện chưa được kết nối." : "Xem chi tiết để biết mô tả và thông số sản phẩm."}</p>
      {content.type === "product" && <div className={styles.productPreview}>
        <CatalogImage src={content.product.imageSrc} alt={content.product.name} width={280} height={280} />
        <div>
          <HomeDialogPrice product={content.product} />
          <p>Thông tin sản phẩm từ catalog PHUB.</p>
          <p><Link href={productHref(content.product.id)} onClick={onClose} className="text-blue-600 underline">Xem chi tiết sản phẩm</Link></p>
          <Button onClick={onClose}>Tiếp tục xem sản phẩm</Button>
        </div>
      </div>}
      {content.type === "catalog" && <div className={styles.catalogGrid}>
        {content.products.map(product => <button className={styles.catalogItem} key={product.id} onClick={() => { onSelect(product); dialog.current?.scrollTo(0, 0); }}>
          <CatalogImage src={product.imageSrc} alt="" width={150} height={150} />
          <span>{product.name}</span><HomeDialogPrice product={product} />
        </button>)}
      </div>}
      {content.type === "financing" && <p>Dịch vụ trả góp chưa được kết nối API.</p>}
    </div>
  </dialog>;
}
