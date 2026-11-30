import type { DataRow } from "./inline-table-data";

export const spendingPeriodDefaults: DataRow = { kieu_ky_xet_hang: "GAN_NHAT", xet_hang_tu_luc: null,
  xet_hang_den_luc: null, gio_xet_hang_tu: null, gio_xet_hang_den: null };
const offset = 7 * 60 * 60 * 1000;
export const vietnamToday = () => new Date(Date.now() + offset).toISOString().slice(0, 10);
export function localPeriodDate(value: DataRow[string]): string {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return "";
  return new Date(Date.parse(value) + offset).toISOString().slice(0, 10);
}
export function shiftPeriodDay(day: string, delta: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))) return "";
  return new Date(Date.parse(day + "T00:00:00Z") + delta * 86400000).toISOString().slice(0, 10);
}
const midnight = (day: string) => day ? day + "T00:00:00+07:00" : null;

export function calendarPeriod(mode: string, day = vietnamToday(), lastDay = day): DataRow {
  const patch: DataRow = { ...spendingPeriodDefaults, so_thang_xet_hang: null, kieu_ky_xet_hang: mode };
  if (mode === "GAN_NHAT") return patch;
  let first = day, end = shiftPeriodDay(lastDay, 1);
  if (mode === "QUY" || mode === "THANG") {
    const [year, month] = day.split("-").map(Number);
    const startMonth = mode === "QUY" ? Math.floor((month - 1) / 3) * 3 + 1 : month;
    const nextIndex = year * 12 + startMonth - 1 + (mode === "QUY" ? 3 : 1);
    first = `${String(year).padStart(4, "0")}-${String(startMonth).padStart(2, "0")}-01`;
    end = `${String(Math.floor(nextIndex / 12)).padStart(4, "0")}-${String(nextIndex % 12 + 1).padStart(2, "0")}-01`;
  }
  patch.xet_hang_tu_luc = midnight(first); patch.xet_hang_den_luc = midnight(end);
  if (mode === "KHUNG_GIO") { patch.gio_xet_hang_tu = "08:00"; patch.gio_xet_hang_den = "17:00"; }
  return patch;
}

export function spendingPeriodLabel(value: DataRow): string {
  if (!value.kieu_ky_xet_hang || value.kieu_ky_xet_hang === "GAN_NHAT") {
    if (value.so_thang_xet_hang === "") return "Chưa nhập số tháng";
    return value.so_thang_xet_hang ? `${value.so_thang_xet_hang} tháng gần nhất` : "Toàn thời gian";
  }
  const start = localPeriodDate(value.xet_hang_tu_luc), end = shiftPeriodDay(localPeriodDate(value.xet_hang_den_luc), -1);
  if (!start || !end) return "Chưa chọn đủ khoảng thời gian";
  const date = (text: string) => text.split("-").reverse().join("/");
  const range = start === end ? date(start) : `${date(start)} đến hết ${date(end)}`;
  return range + (value.kieu_ky_xet_hang === "KHUNG_GIO" ? ` · ${value.gio_xet_hang_tu}–${value.gio_xet_hang_den} mỗi ngày` : "") + " (giờ Việt Nam)";
}
