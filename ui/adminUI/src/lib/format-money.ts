/** Format decimal strings without rounding through JavaScript Number. */
export function formatMoney(value: string) {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return "—";
  const [, negative, whole, fraction = "00"] = match;
  const part = fraction.padEnd(2, "0");
  try {
    const sign = negative && (BigInt(whole) !== BigInt(0) || part !== "00") ? "-" : "";
    return `${sign}${BigInt(whole).toLocaleString("vi-VN")}${part !== "00" ? "," + part : ""} ₫`;
  } catch { return "—"; }
}
