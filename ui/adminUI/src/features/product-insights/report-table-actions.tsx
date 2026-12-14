"use client";

import { useRef, useState } from "react";
import { Download, Printer } from "lucide-react";
import { addExcelTable, createExcelWorkbook, downloadExcelWorkbook } from "../../lib/excel-export";
import { renderBusinessDocument } from "../../lib/business-documents";
import styles from "./product-insights.module.css";

type ReportTableActionsProps = {
  fileName: string;
  sheetName: string;
  printTitle?: string;
  children?: React.ReactNode;
  tableContainer?: React.RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  excelLabel?: string;
  excelData?: {
    headers: string[];
    rows: (string | number | null)[][];
  };
};

function cellValue(cell: HTMLTableCellElement): { value: string | number | null; format?: string } {
  const rawValue = cell.dataset.excelValue;
  if (rawValue !== undefined) {
    const numberValue = Number(rawValue);
    return { value: rawValue && Number.isFinite(numberValue) ? numberValue : rawValue || null };
  }
  const text = cell.innerText.replace(/\s+/g, " ").trim();
  if (!text) return { value: null };
  if (!cell.classList.contains(styles.num)) return { value: text };

  const percent = /^([+-]?\d+(?:[.,]\d+)?)%$/.exec(text);
  if (percent) return { value: Number(`${percent[1].replace(",", ".")}e-2`), format: "0.00%" };

  const numericText = text
    .replace(/(?:₫|đ|VND|SP|sản phẩm|hóa đơn)\s*$/i, "")
    .trim();
  if (/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(numericText)) {
    return { value: Number(numericText.replace(/\./g, "").replace(",", ".")) };
  }
  return { value: text };
}

function safeFileName(fileName: string): string {
  const name = fileName.replace(/[<>:"/\\|?*]/g, "-").replace(/\.xlsx$/i, "").trim();
  return `${name || "bang-du-lieu"}.xlsx`;
}

function safeSheetName(sheetName: string): string {
  return sheetName.replace(/[\\/:?*\[\]]/g, "-").slice(0, 31) || "Bảng";
}

export function ReportTableActions({
  fileName,
  sheetName,
  printTitle = sheetName,
  children,
  tableContainer,
  disabled = false,
  excelLabel = "Xuất Excel",
  excelData,
}: ReportTableActionsProps) {
  const localRef = useRef<HTMLDivElement>(null);
  const targetRef = tableContainer ?? localRef;
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exportPdf = async () => {
    const table = targetRef.current?.querySelector("table"), header = table?.tHead?.rows[0];
    if (!table || !header) { setError("Không tìm thấy bảng để xuất PDF."); return; }
    setExporting(true); setError(null);
    try {
      const headers = excelData?.headers ?? Array.from(header.cells, cell => cell.innerText.trim());
      const rows = excelData ? excelData.rows.map(row => row.map(value => String(value ?? "")))
        : Array.from(table.querySelectorAll<HTMLTableRowElement>("tbody tr, tfoot tr"), row => Array.from(row.cells, cell => cell.innerText.trim()));
      await renderBusinessDocument({ title: printTitle, code: sheetName, facts: [], headers, rows, totals: [] }, "download");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Không xuất được PDF."); }
    finally { setExporting(false); }
  };

  const exportTable = async () => {
    const table = targetRef.current?.querySelector("table");
    const header = table?.tHead?.rows[0];
    if (!table || !header) {
      setError("Không tìm thấy bảng dữ liệu để xuất.");
      return;
    }

    setExporting(true);
    setError(null);
    try {
      const headers = excelData?.headers ?? Array.from(header.cells, cell => cell.innerText.replace(/\s+/g, " ").trim());
      const cells = excelData ? [] : Array.from(table.querySelectorAll<HTMLTableRowElement>("tbody tr, tfoot tr"), row =>
        Array.from(row.cells, cell => cellValue(cell)),
      );
      const workbook = await createExcelWorkbook();
      const worksheet = addExcelTable(
        workbook, safeSheetName(sheetName), headers, excelData?.rows ?? cells.map(row => row.map(cell => cell.value)),
      );
      cells.forEach((row, rowIndex) => row.forEach(({ format }, columnIndex) => {
        if (format) worksheet.getCell(rowIndex + 2, columnIndex + 1).numFmt = format;
      }));
      await downloadExcelWorkbook(workbook, safeFileName(fileName));
    } catch (exportError) {
      console.error("Unable to export analytics table.", exportError);
      setError(exportError instanceof Error ? exportError.message : "Không thể xuất bảng Excel.");
    } finally {
      setExporting(false);
    }
  };

  const printTable = () => {
    const table = targetRef.current?.querySelector("table");
    if (!table) {
      setError("Không tìm thấy bảng dữ liệu để in.");
      return;
    }

    setError(null);
    document.querySelector("body > [data-report-print-sheet]")?.remove();
    const sheet = document.createElement("section");
    sheet.setAttribute("data-report-print-sheet", "");
    const heading = document.createElement("h1");
    heading.textContent = printTitle;
    const printableTable = table.cloneNode(true) as HTMLTableElement;
    printableTable.querySelectorAll("button").forEach(button => {
      const label = document.createElement("span");
      label.textContent = button.textContent;
      button.replaceWith(label);
    });
    sheet.append(heading, printableTable);
    document.body.append(sheet);
    document.body.dataset.reportPrint = "table";
    const clearPrint = () => {
      sheet.remove();
      if (!document.querySelector("body > [data-report-print-sheet]")) delete document.body.dataset.reportPrint;
    };
    window.addEventListener("afterprint", clearPrint, { once: true });
    try {
      window.print();
    } catch {
      window.removeEventListener("afterprint", clearPrint);
      clearPrint();
      setError("Không thể mở hộp thoại in bảng.");
    }
  };

  return (
    <>
      <div className={styles.tableActions} data-print-hide="" role="group" aria-label={`Thao tác bảng ${printTitle}`}>
        <button type="button" className={styles.tableActionButton} onClick={exportTable} disabled={disabled || exporting}>
          <Download size={15} aria-hidden="true" />
          {exporting ? "Đang xuất…" : excelLabel}
        </button>
        <button type="button" className={styles.tableActionButton} onClick={printTable} disabled={disabled}>
          <Printer size={15} aria-hidden="true" />
          In bảng
        </button>
        <button type="button" className={styles.tableActionButton} onClick={() => void exportPdf()} disabled={disabled || exporting}>Tải PDF</button>
      </div>
      {error && <p className={styles.dateFilterError} role="alert">{error}</p>}
      {children && <div ref={localRef} className={styles.tablePrintArea}>
        {children}
      </div>}
    </>
  );
}
