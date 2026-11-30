"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { adminFetch, invalidateAdminCache } from "@internal/lib/admin-fetch";
import { dataHref } from "@internal/lib/data-navigation";
import type { DataRow } from "@internal/lib/inline-table-data";
import { ReferenceInput } from "../operations/reference-input";
import { PromotionSpendingPeriod } from "./promotion-spending-period";
import { spendingPeriodDefaults, spendingPeriodLabel } from "@internal/lib/promotion-period";
import { useOutsideCancel } from "./use-outside-cancel";
import { PromotionCustomerPicker, PromotionProductPicker } from "./promotion-target-picker";
import styles from "./promotion-rule-form.module.css";

type Rule = { voucher: DataRow; product_skus: string[]; customer_ids: string[]; tier_ids: string[] };
const defaults: DataRow = { ma_ctkm: "", ma_code: "", loai_giam: "PHAN_TRAM", gia_tri_giam: "10.00", giam_toi_da: null,
  gia_tri_don_toi_thieu: "0.00", gioi_han_tong_luot: null, gioi_han_moi_khach: 1, trang_thai: "HOAT_DONG",
  ma_loai_sp_ap_dung: null, pham_vi_san_pham: "THEO_LOAI", doi_tuong_ap_dung: "TAT_CA", so_thang_xet_hang: null, ...spendingPeriodDefaults };

async function requestRule(path: string, options?: RequestInit): Promise<Rule> {
  const response = await adminFetch(`/api/backend/staff/promotions/rules${path}`, options);
  const body = await response.json();
  if (!response.ok) {
    const detail = body?.detail;
    throw new Error(typeof detail === "string" ? detail : Array.isArray(detail)
      ? detail.map((item: { msg: string }) => item.msg).join("; ") : "Không lưu được quy tắc khuyến mãi.");
  }
  if (!body?.voucher || !Array.isArray(body.product_skus) || !Array.isArray(body.customer_ids) || !Array.isArray(body.tier_ids)) {
    throw new Error("Máy chủ chưa trả đầy đủ điều kiện khuyến mãi.");
  }
  return body;
}

function TargetList({ field, values, onChange, disabled, noun }: {
  field: "ma_hang"; values: string[]; onChange: (values: string[]) => void; disabled: boolean; noun: string;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  return <div className={styles.targets}>
    <ReferenceInput field={field} value="" label={`Thêm ${noun}`} disabled={disabled || values.length >= 100}
      filters={field === "ma_hang" ? { trang_thai: "1" } : undefined}
      onChange={(value, row) => {
        if (!value || values.includes(value)) return;
        const name = row?.ten_sp ?? row?.ten_kh ?? row?.ten_hang ?? value;
        setNames(current => ({ ...current, [value]: String(name) }));
        onChange([...values, value]);
      }} />
    <ul aria-label={`${noun} đã chọn`}>{values.map(value => <li key={value}>
      <span>{names[value] ?? value}</span>
      <button type="button" disabled={disabled} aria-label={`Bỏ ${names[value] ?? value}`} onClick={() => onChange(values.filter(item => item !== value))}>Bỏ</button>
    </li>)}</ul>
    {!values.length && <p>Chưa chọn {noun}. Cần chọn ít nhất một mục để lưu phạm vi này.</p>}
  </div>;
}

export function PromotionRuleDetails({ voucherId }: { voucherId: number }) {
  const [result, setResult] = useState<Rule | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null); setError("");
    requestRule(`/${voucherId}`, { signal: controller.signal, cache: "no-store" })
      .then(data => { if (!controller.signal.aborted) setResult(data); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không đọc được điều kiện."); });
    return () => controller.abort();
  }, [voucherId, revision]);
  return <section className={styles.form} aria-label="Điều kiện khuyến mãi chi tiết">
    <h3>Điều kiện áp dụng</h3>
    {error ? <p className="live-error" role="alert">{error} <button onClick={() => setRevision(n => n + 1)}>Thử lại</button></p>
      : !result ? <p role="status">Đang đọc điều kiện…</p> : <>
        {result.product_skus.length > 0 && <p>Sản phẩm được chọn: {result.product_skus.join(", ")}</p>}
        {result.tier_ids.length > 0 && <p>Hạng khách: {result.tier_ids.map((id, index) => <span key={id}>{index > 0 && ", "}<Link href={dataHref("customer-tiers", { key: JSON.stringify([id]) })}>{id}</Link></span>)}.
          {` Xét ${spendingPeriodLabel(result.voucher)}.`}</p>}
        {result.customer_ids.length > 0 && <p>Khách được chỉ định: {result.customer_ids.map((id, index) => <span key={id}>{index > 0 && ", "}<Link href={dataHref("customers", { key: JSON.stringify([id]) })}>{id}</Link></span>)}</p>}
        <Link href={dataHref("promotions", { key: JSON.stringify([result.voucher.ma_ctkm]) })}>Về chương trình khuyến mãi</Link>
      </>}
  </section>;
}

export function PromotionRuleForm({ voucherId, promotionId, onSaved, onCancel, embedded = false, initialValues }: {
  voucherId?: number; promotionId?: number; onSaved: (row: DataRow) => void; onCancel?: () => void; embedded?: boolean; initialValues?: DataRow;
}) {
  const [rule, setRule] = useState<Rule>({ voucher: { ...defaults, ...initialValues, ma_ctkm: promotionId ?? "" }, product_skus: [], customer_ids: [], tier_ids: [] });
  const [loading, setLoading] = useState(Boolean(voucherId));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const write = useRef<AbortController | null>(null);
  const form = useRef<HTMLDivElement>(null);
  useOutsideCancel(form, embedded && Boolean(onCancel) && !saving, () => onCancel?.());
  const savedId = useRef(voucherId);
  useEffect(() => () => write.current?.abort(), []);
  useEffect(() => {
    if (!voucherId) return;
    const controller = new AbortController();
    setLoading(true); setError("");
    requestRule(`/${voucherId}`, { signal: controller.signal, cache: "no-store" })
      .then(data => { if (!controller.signal.aborted) setRule(data); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không đọc được quy tắc."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [voucherId, revision]);
  const v = rule.voucher;
  const change = (name: string, value: string | number | null) => setRule(current => ({ ...current, voucher: { ...current.voucher, [name]: value } }));
  const targeted = v.doi_tuong_ap_dung;
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || loading) return;
    setSaving(true); setError("");
    const controller = new AbortController(); write.current = controller;
    try {
      const voucher = Object.fromEntries(Object.keys(defaults).map(key => [key, v[key] ?? defaults[key]]));
      if (embedded && promotionId) voucher.ma_ctkm = promotionId;
      if (voucher.kieu_ky_xet_hang === "KHUNG_GIO" && typeof voucher.gio_xet_hang_tu === "string" &&
          typeof voucher.gio_xet_hang_den === "string" && voucher.gio_xet_hang_den <= voucher.gio_xet_hang_tu) {
        throw new Error("Giờ kết thúc phải sau giờ bắt đầu trong cùng ngày.");
      }
      if (v.pham_vi_san_pham === "SAN_PHAM") voucher.ma_loai_sp_ap_dung = null;
      const payload = { voucher, product_skus: v.pham_vi_san_pham === "SAN_PHAM" ? rule.product_skus : [],
        customer_ids: targeted === "CA_NHAN" ? rule.customer_ids : [], tier_ids: targeted === "HANG_KHACH" ? rule.tier_ids : [] };
      const data = await requestRule(savedId.current ? `/${savedId.current}` : "", {
        method: savedId.current ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      // If navigation fails, retry updates the returned rule instead of inserting again.
      savedId.current = Number(data.voucher.ma_voucher);
      invalidateAdminCache(); onSaved(data.voucher);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Không lưu được quy tắc."); }
    finally { if (!controller.signal.aborted) setSaving(false); }
  }
  if (loading) return <div ref={form}><p role="status">Đang tải quy tắc khuyến mãi…</p></div>;
  if (voucherId && !rule.voucher.ma_voucher) return <div ref={form}><p className="live-error" role="alert">{error} <button onClick={() => setRevision(n => n + 1)}>Thử lại</button></p></div>;
  return <div ref={form}><form className={styles.form} onSubmit={save}>
    <p className={styles.intro}>Một quy tắc có thể kết hợp hóa đơn, mức tiền, sản phẩm và đối tượng khách. Mỗi đơn chọn một mã khuyến mãi.</p>
    {error && <p className="live-error" role="alert">{error}</p>}
    <fieldset disabled={saving}>
      <legend>Chương trình và mức giảm</legend>
      <div className={styles.grid}>
        {!embedded && <label>Chương trình *<ReferenceInput field="ma_ctkm" label="Chọn chương trình" required value={String(v.ma_ctkm ?? "")} onChange={value => change("ma_ctkm", Number(value) || "")} /></label>}
        <label>Mã giảm giá *<input required maxLength={100} value={String(v.ma_code)} onChange={event => change("ma_code", event.target.value)} /></label>
        <label>Cách giảm<select value={String(v.loai_giam)} onChange={event => { change("loai_giam", event.target.value); if (event.target.value === "SO_TIEN") change("giam_toi_da", null); }}><option value="PHAN_TRAM">Phần trăm</option><option value="SO_TIEN">Số tiền cố định</option></select></label>
        <label>Giá trị giảm *<input required inputMode="decimal" value={String(v.gia_tri_giam)} onChange={event => change("gia_tri_giam", event.target.value)} /></label>
        {v.loai_giam === "PHAN_TRAM" && <label>Giảm tối đa (đ)<input inputMode="decimal" placeholder="Không giới hạn" value={String(v.giam_toi_da ?? "")} onChange={event => change("giam_toi_da", event.target.value || null)} /></label>}
        <label>Trạng thái<select value={String(v.trang_thai)} onChange={event => change("trang_thai", event.target.value)}><option value="HOAT_DONG">Hoạt động</option><option value="TAM_DUNG">Tạm dừng</option></select></label>
      </div>
    </fieldset>
    <fieldset disabled={saving}>
      <legend>Hóa đơn, mức tiền và sản phẩm</legend>
      <div className={styles.grid}>
        <label>Phạm vi áp dụng<select aria-label="Phạm vi áp dụng" value={v.pham_vi_san_pham === "SAN_PHAM" ? "SAN_PHAM" : String(v.ma_loai_sp_ap_dung ?? "")} onChange={event => {
          change("pham_vi_san_pham", event.target.value === "SAN_PHAM" ? "SAN_PHAM" : "THEO_LOAI");
          change("ma_loai_sp_ap_dung", event.target.value === "SAN_PHAM" ? null : event.target.value || null);
        }}><option value="">Toàn bộ hóa đơn</option><option value="L_LINHKIEN">Linh kiện máy tính</option><option value="L_DESKTOP">Máy tính để bàn &amp; PC Gaming</option><option value="SAN_PHAM">Các sản phẩm được chọn</option></select></label>
        <label>Tiền hàng phù hợp tối thiểu (đ)<input required inputMode="decimal" value={String(v.gia_tri_don_toi_thieu)} onChange={event => change("gia_tri_don_toi_thieu", event.target.value)} /></label>
      </div>
      <p>Điều kiện tiền và phần giảm chỉ tính trên sản phẩm trong phạm vi, trước VAT.</p>
      {v.pham_vi_san_pham === "SAN_PHAM" && <PromotionProductPicker values={rule.product_skus} disabled={saving} onChange={product_skus => setRule(current => ({ ...current, product_skus }))} />}
    </fieldset>
    <fieldset disabled={saving}>
      <legend>Đối tượng khách hàng</legend>
      <label>Áp dụng cho<select aria-label="Áp dụng cho" value={String(targeted)} onChange={event => change("doi_tuong_ap_dung", event.target.value)}><option value="TAT_CA">Tất cả khách hàng</option><option value="HANG_KHACH">Hạng khách theo chi tiêu</option><option value="CA_NHAN">Khách hàng được chỉ định</option></select></label>
      {targeted === "HANG_KHACH" && <>
        <PromotionSpendingPeriod value={v} onChange={patch => setRule(current => ({ ...current, voucher: { ...current.voucher, ...patch } }))} />
        <p>Xét hạng cao nhất đạt ngưỡng. Chỉ tính phần chi tiêu thực từ đơn đã hoàn thành, sau giảm và hoàn trả, trước VAT. Đơn hiện tại chưa được cộng.</p>
        <TargetList field="ma_hang" noun="hạng khách" values={rule.tier_ids} disabled={saving} onChange={tier_ids => setRule(current => ({ ...current, tier_ids }))} />
        <Link href={dataHref("customer-tiers")}>Quản lý hạng và ngưỡng chi tiêu</Link>
      </>}
      {targeted === "CA_NHAN" && <><p>Chỉ tài khoản của khách được chọn mới dùng được mã này.</p><PromotionCustomerPicker values={rule.customer_ids} disabled={saving} onChange={customer_ids => setRule(current => ({ ...current, customer_ids }))} /></>}
    </fieldset>
    <fieldset disabled={saving}>
      <legend>Giới hạn lượt</legend>
      <div className={styles.grid}>
        <label>Tổng lượt tối đa<input type="number" min={1} step={1} placeholder="Không giới hạn" value={String(v.gioi_han_tong_luot ?? "")} onChange={event => change("gioi_han_tong_luot", event.target.value ? Number(event.target.value) : null)} /></label>
        <label>Lượt tối đa mỗi khách<input required type="number" min={1} step={1} value={String(v.gioi_han_moi_khach)} onChange={event => change("gioi_han_moi_khach", Number(event.target.value))} /></label>
      </div><p>Hủy đơn không hoàn lại lượt khuyến mãi đã dùng. Thời hạn áp dụng theo chương trình.</p>
    </fieldset>
    <div className={styles.actions}><button className="live-primary" disabled={saving}>{saving ? "Đang lưu…" : "Lưu quy tắc"}</button>{onCancel ? <button type="button" disabled={saving} onClick={onCancel}>Hủy quy tắc</button> : <Link href={dataHref("promotions", { key: JSON.stringify([Number(v.ma_ctkm) || promotionId]) })}>Về chương trình</Link>}</div>
  </form></div>;
}
