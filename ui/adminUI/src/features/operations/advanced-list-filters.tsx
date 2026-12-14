"use client";

import { useState } from "react";
import type { DataColumn } from "../../lib/inline-table-data";
import { Plus, X } from "lucide-react";
import { formatMoney } from "../../lib/format-money";
import styles from "./list-filters.module.css";

const operators = { gt: ">", gte: ">=", lt: "<", lte: "<=", eq: "=" };
export type ListFilterValues = Record<string, string | string[]>;

export function AdvancedListFilters({ columns, values, onChange, label, disabled }: {
  columns: DataColumn[]; values: ListFilterValues; onChange: (values: ListFilterValues) => void;
  label: (name: string) => string; disabled: boolean;
}) {
  const amounts = columns.filter(column => column.type.startsWith("decimal"));
  const [field, setField] = useState(amounts.find(column => column.name === "tong_tien_sau_thue")?.name ?? amounts[0]?.name ?? "");
  const [operator, setOperator] = useState("gt");
  const [amount, setAmount] = useState("");
  const [cities, setCities] = useState("");
  const [error, setError] = useState("");
  const cityKey = "tinh_thanh_md__in";
  const selectedCities = Array.isArray(values[cityKey]) ? values[cityKey] : [];
  const [draftCities, setDraftCities] = useState<string[]>(selectedCities);
  const remove = (key: string) => { const next = { ...values }; delete next[key]; onChange(next); };
  const applyCities = (items: string[]) => {
    const next = { ...values };
    if (items.length) next[cityKey] = [...new Set(items)];
    else delete next[cityKey];
    onChange(next);
  };
  return <div className={styles.advanced}>
    {amounts.length > 0 && <form onSubmit={event => {
      event.preventDefault();
      if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(amount.trim())) { setError("Nhập số tiền không âm, không có dấu phân cách hàng nghìn; tối đa 2 số thập phân."); return; }
      setError(""); onChange({ ...values, [`${field}__${operator}`]: amount.trim() });
    }}>
      <fieldset disabled={disabled} className={styles.section}><legend>So sánh số tiền</legend><div className={styles.moneyFields}>
        <label className={styles.field}>Giá trị cần lọc<select aria-label="Giá trị cần lọc" value={field} onChange={event => setField(event.target.value)}>{amounts.map(column => <option key={column.name} value={column.name}>{label(column.name)}</option>)}</select></label>
        <label className={styles.field}>Phép so sánh<select aria-label="Phép so sánh" value={operator} onChange={event => setOperator(event.target.value)}>{Object.entries(operators).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
        <label className={styles.field}>Số tiền<input aria-label="Số tiền lọc" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} placeholder="Ví dụ: 5000000" /></label>
        <button type="submit" className={styles.primary}><Plus size={14} aria-hidden="true" />Thêm điều kiện</button></div>
      </fieldset>
      <div className={styles.chips}>{Object.entries(values).filter(([key]) => amounts.some(column => Object.keys(operators).some(op => key === `${column.name}__${op}`))).map(([key, value]) => {
        const [name, op] = key.split("__");
        return <button key={key} type="button" className={styles.chip} disabled={disabled} onClick={() => remove(key)} aria-label={`Bỏ ${label(name)} ${operators[op as keyof typeof operators]} ${value}`}>{label(name)} {operators[op as keyof typeof operators]} {formatMoney(String(value))}<X size={12} aria-hidden="true" /></button>;
      })}</div>
    </form>}
    {columns.some(column => column.name === "tinh_thanh_md") && <form onSubmit={event => {
      event.preventDefault();
      const items = cities.split(/[;,]/).map(city => city.trim()).filter(Boolean);
      if (items.length + draftCities.length > 63 || items.some(city => city.length > 200)) { setError("Nhập tối đa 63 tỉnh/thành phố, mỗi tên tối đa 200 ký tự."); return; }
      setError(""); applyCities([...draftCities, ...items]); setCities("");
    }}>
      <fieldset disabled={disabled} className={styles.section}><legend>Tỉnh / thành phố</legend><div className={styles.cityFields}>
        {['Hồ Chí Minh', 'Hà Nội'].map(city => <label key={city} className={styles.cityChoice}><input type="checkbox" checked={draftCities.includes(city)} onChange={event => setDraftCities(event.target.checked ? [...draftCities, city] : draftCities.filter(item => item !== city))} />{city}</label>)}
        <label className={`${styles.field} ${styles.cityInput}`}>Thêm tỉnh / thành phố<input value={cities} onChange={event => setCities(event.target.value)} placeholder="Ví dụ: Đà Nẵng; Cần Thơ" /></label><button type="submit" className={styles.primary}>Áp dụng thành phố</button></div>
      </fieldset>
      <p className={styles.hint}>Khớp một trong các thành phố đã chọn.</p>
      <div className={styles.chips}>{selectedCities.map(city => <button key={city} type="button" className={styles.chip} disabled={disabled} onClick={() => applyCities(selectedCities.filter(item => item !== city))}>Bỏ {city}<X size={12} aria-hidden="true" /></button>)}</div>
    </form>}
    {error && <p className="live-error" role="alert">{error}</p>}
  </div>;
}
