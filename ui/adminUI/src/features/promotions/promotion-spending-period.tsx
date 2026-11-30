"use client";

import type { DataRow } from "@internal/lib/inline-table-data";
import { calendarPeriod, localPeriodDate, shiftPeriodDay, spendingPeriodLabel, vietnamToday } from "@internal/lib/promotion-period";
import styles from "./promotion-rule-form.module.css";

export function PromotionSpendingPeriod({ value, onChange }: { value: DataRow; onChange: (patch: DataRow) => void }) {
  const kind = String(value.kieu_ky_xet_hang ?? "GAN_NHAT");
  const mode = kind === "GAN_NHAT" && value.so_thang_xet_hang == null ? "TOAN_BO" : kind;
  const first = localPeriodDate(value.xet_hang_tu_luc), last = shiftPeriodDay(localPeriodDate(value.xet_hang_den_luc), -1);
  const anchor = first || vietnamToday();
  const [year, month] = anchor.split("-").map(Number);
  const periodDay = (day: string, end: boolean) => {
    const patch: DataRow = { [end ? "xet_hang_den_luc" : "xet_hang_tu_luc"]: day ? `${end ? shiftPeriodDay(day, 1) : day}T00:00:00+07:00` : null };
    onChange(patch);
  };
  return <div className={styles.targets}>
    <label>Kỳ xét chi tiêu<select aria-label="Kỳ xét chi tiêu" value={mode} onChange={event => {
      const next = event.target.value;
      const patch = calendarPeriod(["TOAN_BO", "GAN_NHAT"].includes(next) ? "GAN_NHAT" : next);
      if (next === "GAN_NHAT") patch.so_thang_xet_hang = value.so_thang_xet_hang || 12;
      onChange(patch);
    }}>
      <option value="TOAN_BO">Toàn thời gian</option><option value="GAN_NHAT">Số tháng gần nhất</option>
      <option value="QUY">Theo quý</option><option value="THANG">Một tháng cụ thể</option>
      <option value="NGAY">Một ngày / khoảng ngày</option><option value="KHUNG_GIO">Khung giờ trong ngày</option>
    </select></label>
    {mode === "GAN_NHAT" && <label>Kỳ xét chi tiêu (tháng)<input required type="number" min={1} max={120} step={1} value={String(value.so_thang_xet_hang ?? "")} onChange={event => onChange({ so_thang_xet_hang: event.target.value ? Number(event.target.value) : "" })} /></label>}
    {mode === "QUY" && <div className={styles.grid}>
      <label>Năm xét chi tiêu<input required type="number" min={1} max={9998} step={1} value={year} onChange={event => {
        const next = Number(event.target.value);
        if (Number.isInteger(next) && next >= 1 && next <= 9998) onChange(calendarPeriod("QUY", `${String(next).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`));
      }} /></label>
      <label>Quý xét chi tiêu<select aria-label="Quý xét chi tiêu" value={String(Math.floor((month - 1) / 3) + 1)} onChange={event => onChange(calendarPeriod("QUY", `${String(year).padStart(4, "0")}-${String((Number(event.target.value) - 1) * 3 + 1).padStart(2, "0")}-01`))}>
        {[1, 2, 3, 4].map(quarter => <option value={quarter} key={quarter}>Quý {quarter}</option>)}
      </select></label>
    </div>}
    {mode === "THANG" && <label>Tháng xét chi tiêu<input required type="month" value={first.slice(0, 7)} onChange={event => event.target.value && onChange(calendarPeriod("THANG", event.target.value + "-01"))} /></label>}
    {["NGAY", "KHUNG_GIO"].includes(mode) && <div className={styles.grid}>
      <label>Từ ngày<input required type="date" value={first} onChange={event => periodDay(event.target.value, false)} /></label>
      <label>Đến hết ngày<input required type="date" min={first || undefined} value={last} onChange={event => periodDay(event.target.value, true)} /></label>
    </div>}
    {mode === "KHUNG_GIO" && <div className={styles.grid}>
      <label>Từ giờ<input required type="time" step={60} value={String(value.gio_xet_hang_tu ?? "")} onChange={event => onChange({ gio_xet_hang_tu: event.target.value || null })} /></label>
      <label>Đến giờ<input required type="time" step={60} value={String(value.gio_xet_hang_den ?? "")} onChange={event => onChange({ gio_xet_hang_den: event.target.value || null })} /></label>
    </div>}
    <p role="status">Khoảng tính chi tiêu: {spendingPeriodLabel(value)}.</p>
    {mode === "KHUNG_GIO" && <p>Khung giờ lặp mỗi ngày trong khoảng ngày đã chọn. Giờ kết thúc phải sau giờ bắt đầu và không được tính vào khoảng.</p>}
  </div>;
}
