"use client";
import { useState } from "react";
import type { DataColumn } from "../../lib/inline-table-data";
import { inlineChoiceLabel } from "../../lib/inline-table-data";
import { ReferenceInput, references } from "./reference-input";
import { AdvancedListFilters, type ListFilterValues } from "./advanced-list-filters";
import { ChevronDown, RotateCcw, SlidersHorizontal } from "lucide-react";
import styles from "./list-filters.module.css";

export function ListFilters({
  columns,
  values,
  onChange,
  label,
  disabled,
}: {
  columns: DataColumn[];
  values: ListFilterValues;
  onChange: (values: ListFilterValues) => void;
  label: (name: string) => string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const valueOf = (key: string) => typeof values[key] === "string" ? values[key] : "";
  const set = (key: string, value: string) => {
    const next = { ...values };
    if (value) next[key] = value;
    else delete next[key];
    onChange(next);
  };
  const select = columns.filter(
    (c) =>
      c.name === "trang_thai" ||
      c.name === "kenh_ban" ||
      c.name === "phuong_thuc" ||
      [
        "ma_kho",
        "ma_kho_xuat",
        "ma_kho_nhan",
        "ma_ncc",
        "ma_loai_sp",
        "ma_ctkm",
      ].includes(c.name),
  );
  const day = columns.find((c) =>
    [
      "thoi_gian_dat",
      "thoi_gian_lap",
      "ngay_tao",
      "thoi_gian",
      "ngay_bat_dau",
    ].includes(c.name),
  );
  return (
    <details className={`operation-history ${styles.panel}`} data-list-filters onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className={styles.summary}>
        <SlidersHorizontal size={15} aria-hidden="true" /><span>Bộ lọc</span>
        {Object.keys(values).length > 0 && <span className={styles.count}>{Object.keys(values).length}</span>}
        <ChevronDown size={15} className={styles.chevron} aria-hidden="true" />
      </summary>
      {open && <div className={styles.body}>{(select.length > 0 || day || Object.keys(values).length > 0) && <div className={styles.basicRow}><div className={styles.fields}>
        {select.map((c) => (
          <label key={c.name} className={styles.field}>
            {label(c.name)}
            {references[c.name] ? (
              <ReferenceInput
                field={c.name}
                label={`Tất cả ${label(c.name).toLowerCase()}`}
                value={valueOf(c.name)}
                onChange={(value) => set(c.name, value)}
                disabled={disabled}
                searchable={false}
              />
            ) : (
              <select
                aria-label={`Lọc ${label(c.name).toLowerCase()}`}
                disabled={disabled}
                value={valueOf(c.name)}
                onChange={(e) => set(c.name, e.target.value)}
              >
                <option value="">Tất cả</option>
                {(
                  c.choices ??
                  (c.name === "trang_thai"
                    ? c.type === "int"
                      ? ["1", "2", "0"]
                      : [
                          "MOI",
                          "XAC_NHAN",
                          "DANG_CHUAN_BI",
                          "DA_XUAT_KHO",
                          "HOAN_THANH",
                          "HUY",
                          "NHAP",
                          "DA_NHAP",
                          "DANG_CHUYEN",
                          "DA_NHAN",
                          "CHO_XU_LY",
                          "THANH_CONG",
                          "THAT_BAI",
                        ]
                    : c.name === "kenh_ban"
                      ? ["ONLINE", "TAI_QUAY"]
                      : ["TIEN_MAT", "CHUYEN_KHOAN", "THE", "VI_DIEN_TU"])
                ).map((v) => (
                  <option key={v} value={v}>
                    {inlineChoiceLabel(
                      c.name,
                      c.type === "int" ? Number(v) : v,
                    )}
                  </option>
                ))}
              </select>
            )}
          </label>
        ))}
        {day && (
          <>
            <label className={styles.field}>
              Từ ngày
              <input
                type="date"
                disabled={disabled}
                value={valueOf(`${day.name}__from`)}
                onChange={(e) => set(`${day.name}__from`, e.target.value)}
              />
            </label>
            <label className={styles.field}>
              Đến ngày
              <input
                type="date"
                disabled={disabled}
                value={valueOf(`${day.name}__to`)}
                onChange={(e) => set(`${day.name}__to`, e.target.value)}
              />
            </label>
          </>
        )}
        </div>{Object.keys(values).length > 0 && (
          <button
            className={styles.reset}
            type="button"
            disabled={disabled}
            onClick={() => onChange({})}
          >
            <RotateCcw size={13} aria-hidden="true" />Xóa bộ lọc
          </button>
        )}
      </div>}<AdvancedListFilters columns={columns} values={values} onChange={onChange} label={label} disabled={disabled} /></div>}
    </details>
  );
}
