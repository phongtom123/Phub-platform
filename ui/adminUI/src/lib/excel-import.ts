import type { Workbook, CellValue } from "exceljs";
import type { DataColumn, DataRow } from "./inline-table-data";

export const excelImportResources = new Set(["customers", "products", "suppliers", "categories", "subcategories", "customer-tiers"]);
export type ImportLine = { row: number; values: DataRow; errors: string[] };
export const importColumns = (columns: DataColumn[]) => columns.filter(column => !column.generated && !column.system);

function cellText(value: CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  throw new Error("Chỉ nhập giá trị; không dùng công thức, liên kết hoặc ô lỗi.");
}

export function parseImportWorkbook(workbook: Workbook, columns: DataColumn[]): ImportLine[] {
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) throw new Error("File chưa có dữ liệu. Dùng mẫu Excel và điền từ dòng 2.");
  if (sheet.rowCount > 201 || sheet.columnCount > 40) throw new Error("Mỗi file tối đa 200 dòng dữ liệu và 40 cột.");
  const allowed = importColumns(columns);
  const headers: string[] = [];
  for (let col = 1; col <= sheet.columnCount; col++) {
    const header = cellText(sheet.getRow(1).getCell(col).value);
    if (!allowed.some(column => column.name === header) || headers.includes(header)) throw new Error(`Cột ${col}: tên '${header}' không hợp lệ hoặc bị lặp. Hãy dùng file mẫu.`);
    headers.push(header);
  }
  for (const column of allowed) if (column.required && column.default == null && !headers.includes(column.name)) throw new Error(`Thiếu cột bắt buộc: ${column.name}.`);
  const lines: ImportLine[] = [], identities = new Set<string>(), skus = new Set<string>();
  for (let index = 2; index <= sheet.rowCount; index++) {
    const row = sheet.getRow(index);
    if (!row.hasValues) continue;
    const line: ImportLine = { row: index, values: {}, errors: [] };
    headers.forEach((header, col) => {
      const column = allowed.find(item => item.name === header)!;
      try {
        const raw = row.getCell(col + 1).value;
        const text = cellText(raw);
        if (!text) {
          if (column.default !== null) line.values[header] = column.default;
          else if (column.required) throw new Error("Không được để trống.");
          return;
        }
        if (typeof raw === "number" && /^(sdt|cccd)$/.test(header)) throw new Error("Đặt ô thành Text để giữ số 0 đầu.");
        let value: DataRow[string] = text;
        if (column.type === "int") {
          if (!/^-?\d+$/.test(text) || Number(text) < -2147483648 || Number(text) > 2147483647) throw new Error("Phải là số nguyên hợp lệ.");
          value = Number(text);
        } else if (column.type.startsWith("decimal")) {
          if (!/^\d{1,16}(?:\.\d{1,2})?$/.test(text) || typeof raw === "number" && Math.abs(raw) >= 1e15) throw new Error("Nhập số không âm, tối đa 2 số thập phân; số tiền lớn phải dùng ô Text.");
        } else if (column.type === "date") {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(text)) || new Date(text).toISOString().slice(0, 10) !== text) throw new Error("Ngày phải đúng định dạng YYYY-MM-DD.");
        }
        if (column.choices && !column.choices.includes(String(value))) throw new Error(`Chỉ nhận: ${column.choices.join(", ")}.`);
        if (header === "trang_thai" && column.type === "int" && ![0, 1, 2].includes(Number(value))) throw new Error("Chỉ nhận 0, 1, 2.");
        if (header === "bao_hanh_thang" && Number(value) < 0) throw new Error("Không được âm.");
        line.values[header] = value;
      } catch (error) { line.errors.push(`${header}: ${error instanceof Error ? error.message : "Giá trị không hợp lệ."}`); }
    });
    const identity = JSON.stringify(line.values);
    if (identities.has(identity)) line.errors.push("Dòng bị lặp trong file.");
    identities.add(identity);
    if (line.values.sku) {
      if (skus.has(String(line.values.sku))) line.errors.push("SKU bị lặp trong file.");
      skus.add(String(line.values.sku));
    }
    lines.push(line);
  }
  if (!lines.length) throw new Error("File chưa có dòng dữ liệu.");
  return lines;
}
