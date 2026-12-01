import type ExcelJSNamespace from "exceljs";
import type { Workbook, Worksheet } from "exceljs";

export type ExcelJSModule = typeof ExcelJSNamespace;

const HEADER_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFEEF7EA" } };
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function loadExcelJS(): Promise<ExcelJSModule> {
  const module = await import("exceljs");
  return ((module as unknown as { default?: typeof module }).default ?? module) as ExcelJSModule;
}

export async function createExcelWorkbook(): Promise<Workbook> {
  const Excel = await loadExcelJS();
  const workbook = new Excel.Workbook();
  workbook.creator = "PHUB";
  workbook.created = new Date();
  return workbook;
}

export function addExcelTable(
  workbook: Workbook,
  name: string,
  headers: string[],
  rows: (string | number | null)[][],
  formats: (string | undefined)[] = [],
): Worksheet {
  const worksheet = workbook.addWorksheet(name);
  worksheet.columns = headers.map((header, index) => ({
    header,
    width: Math.max(12, Math.min(42, header.length + 4)),
    style: formats[index] ? { numFmt: formats[index] } : {},
  }));
  const header = worksheet.getRow(1);
  header.font = { bold: true };
  header.fill = HEADER_FILL;
  header.alignment = { vertical: "middle", wrapText: true };
  header.height = 30;
  rows.forEach(row => worksheet.addRow(row));
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, rows.length + 1), column: headers.length },
  };
  return worksheet;
}

export async function downloadExcelWorkbook(workbook: Workbook, filename: string): Promise<void> {
  const bytes = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
