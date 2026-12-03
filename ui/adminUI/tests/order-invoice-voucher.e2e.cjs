const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.PHUB_STAFF_TEST_URL || "http://localhost:3002";
const orderId = "ORDER-VOUCHER-11111111-2222-4333-8444-555555555555";
const invoiceId = `HD-${orderId}`;
const fixture = {
  order_id: orderId,
  order: { ma_donhang: orderId, ma_kh: "KH1", ma_nhan_vien: null, kenh_ban: "ONLINE", trang_thai: "XAC_NHAN", thoi_gian_dat: "2026-11-30T01:00:00Z",
    ten_nguoi_nhan: "Khách thử", sdt_nguoi_nhan: "0900000000", dia_chi_chi_tiet: "1 Đường thử", tinh_thanh: "TP.HCM", xa_phuong: "Phường 1", phuong_thuc_nhan: "GIAO_HANG" },
  customer: { ma_kh: "KH1", ten_kh: "Khách thử" }, employee: null,
  lines: [{ ma_ct_donhang: 1, ma_donhang: orderId, sku: "SKU1", ten_sp_luc_ban: "Sản phẩm thử", don_vi_luc_ban: "Cái", ma_kho_xuat: 1,
    so_luong: 1, don_gia: "1000000.00", giam_gia: "0.00", giam_gia_voucher: "100000.00", thue_suat: "10.00", tien_thue: "90000.00", thanh_tien: "990000.00" }],
  invoice: { ma_hoadon: invoiceId, ma_donhang: orderId, ten_nguoi_mua: "Người mua thử", dia_chi_nguoi_mua: "1 Đường thử", thoi_gian_lap: "2026-11-30T01:00:00Z",
    nguon_lap: "TU_DONG", tong_tien_giam: "100000.00", tong_tien_truoc_thue: "900000.00", tong_tien_thue: "90000.00", tong_tien_sau_thue: "990000.00" },
  voucher_uses: [{ ma_su_dung: 1, ma_voucher: 7, ma_donhang: orderId, ma_code: "SAVE100K", trang_thai: "DA_AP_DUNG", so_tien_giam: "100000.00" }],
  payments: [], history: [],
  financial: { invoice_id: invoiceId, invoice_status: "DA_LAP", payment_status: "CHUA_THU", total: "990000.00", collected: "0.00", refunded: "0.00", paid: "0.00", remaining: "990000.00" },
};
const source = process.env.PHUB_ORDER_DETAIL_SNAPSHOT ? JSON.parse(fs.readFileSync(process.env.PHUB_ORDER_DETAIL_SNAPSHOT, "utf8")) : fixture;
const column = name => ({ name, type: "varchar", required: false, generated: false, immutable: true, choices: null, system: false, default: null });
const resources = [
  { name: "orders", keys: ["ma_donhang"], writable: false, columns: Object.keys(source.order).map(column) },
  { name: "invoices", keys: ["ma_hoadon"], writable: false, columns: Object.keys(source.invoice).map(column) },
];
const formatted = value => {
  const [whole, fraction = "00"] = value.split(".");
  return `${BigInt(whole).toLocaleString("vi-VN")}${fraction === "00" ? "" : `,${fraction}`} ₫`;
};

// All browser API requests are intercepted. An optional snapshot is previously read from live data;
// neither mode creates orders, invoices, payments or voucher uses.
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [], writes = [];
      let uses = source.voucher_uses, failVoucher = false;
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(base).origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        if (request.method() !== "GET") { writes.push(request.method() + " " + url.pathname); return route.abort(); }
        const reply = (json, status = 200) => route.fulfill({ status, json });
        if (url.pathname.endsWith("/auth/me")) return reply({ account_id: "STAFF", username: "staff", role: "NHAN_VIEN", name: "Staff", employee_id: "NV1", warehouse_id: 1 });
        if (url.pathname.endsWith("/data/resources")) return reply(resources);
        if (url.pathname.endsWith(`/admin/orders/${source.order_id}/detail`)) return reply({ ...source, voucher_uses: uses });
        if (url.pathname.endsWith("/read/settings")) return reply({ store_name: "PHUB", store_address: "Địa chỉ thử", store_phone: "0900000000" });
        const name = url.pathname.split("/").at(-1);
        let rows = [];
        if (name === "orders") rows = [source.order];
        if (name === "invoices") rows = [source.invoice];
        if (name === "order-lines") rows = source.lines;
        if (name === "voucher-uses") {
          assert.equal(url.searchParams.get("order_id"), source.order_id);
          if (failVoucher) return reply({ detail: "Lỗi tải mã thử nghiệm" }, 503);
          rows = uses;
        }
        return reply({ data: rows, total: rows.length, page: 1, page_size: 100, filters: JSON.parse(url.searchParams.get("filters") || "{}"),
          ...(url.searchParams.has("order_id") ? { order_id: source.order_id } : {}),
          ...(name === "orders" ? { order_summaries: { [source.order_id]: { total: source.financial.total, items: [], customer_id: source.order.ma_kh,
            customer_name: source.customer?.ten_kh ?? null, employee_id: source.order.ma_nhan_vien, employee_name: source.employee?.ho_ten ?? null } } } : {}) });
      });
      await page.goto(`${base}/data/orders?key=${encodeURIComponent(JSON.stringify([source.order_id]))}`);
      const panel = page.locator("[data-order-detail-panel]"), invoice = panel.locator(".order-invoice-block");
      await invoice.getByRole("heading", { name: "Hóa đơn", exact: true }).waitFor();
      const invoiceCode = invoice.getByText(source.invoice.ma_hoadon, { exact: true });
      assert.equal(await invoiceCode.isVisible(), false, "hide the HD code below the existing order code");
      assert.equal((await panel.innerText()).split(source.invoice.ma_hoadon).length - 1, 0, "the HD code is not repeated in the subform");
      assert.ok((await panel.getByRole("heading", { name: source.order_id, exact: true }).innerText()).includes(source.order_id));
      await page.emulateMedia({ media: "print" });
      assert.equal(await invoiceCode.isVisible(), true, "printed invoices retain their invoice code");
      await page.emulateMedia({ media: "screen" });
      const lines = invoice.getByRole("table", { name: "Sản phẩm trong đơn", exact: true });
      const buyer = invoice.getByLabel("Thông tin người mua hóa đơn", { exact: true });
      assert.ok(await lines.evaluate(element => Boolean(element.compareDocumentPosition(document.querySelector('[aria-label="Thông tin người mua hóa đơn"]')) & Node.DOCUMENT_POSITION_FOLLOWING)));
      const lineBounds = await lines.boundingBox(), buyerBounds = await buyer.boundingBox();
      assert.ok(buyerBounds.y >= lineBounds.y + lineBounds.height, "buyer/address are below the product table");
      const delivery = panel.getByRole("heading", { name: "Khách hàng & giao nhận", exact: true });
      assert.ok((await delivery.boundingBox()).y > buyerBounds.y, "delivery information is in the lower part of the subform");
      for (const use of uses) {
        if (use.ma_code) await invoice.getByRole("list", { name: "Voucher đã dùng", exact: true }).getByText(use.ma_code, { exact: true }).waitFor();
        assert.ok((await invoice.innerText()).includes(formatted(use.so_tien_giam)));
      }
      assert.ok((await panel.getByRole("region", { name: "Tổng hợp hóa đơn và thanh toán", exact: true }).innerText()).includes(formatted(source.financial.total)), "show the recorded invoice total without subtracting the voucher twice");
      assert.ok(await invoice.evaluate(element => element.scrollWidth <= element.clientWidth + 1), "long invoice code stays inside the card");
      await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
      await invoice.getByRole("button", { name: "In / lưu PDF", exact: true }).click();
      assert.equal(await page.evaluate(() => window.__printed && !document.body.classList.contains("phub-order-invoice-print")), true);
      await panel.locator('[class*="drawerBody"]').evaluate(element => { element.scrollTop = 0; });
      await page.screenshot({ path: `.customer-runtime/order-invoice-voucher-${width}.png`, fullPage: true });

      const invoiceUrl = `${base}/data/invoices?key=${encodeURIComponent(JSON.stringify([source.invoice.ma_hoadon]))}&order_id=${encodeURIComponent(source.order_id)}`;
      await page.goto(invoiceUrl);
      await page.getByRole("heading", { name: source.invoice.ma_hoadon, exact: true }).waitFor();
      await page.getByRole("list", { name: "Voucher đã dùng", exact: true }).waitFor();
      for (const use of uses) if (use.ma_code) await page.getByRole("list", { name: "Voucher đã dùng", exact: true }).getByText(use.ma_code, { exact: true }).waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(button => button.textContent === 'In / lưu hóa đơn PDF' && !button.disabled));
      uses = source.voucher_uses.map(use => ({ ...use, ma_code: null, trang_thai: "DA_HUY" }));
      await page.reload();
      await page.getByRole("list", { name: "Voucher đã dùng", exact: true }).getByText(/đã hủy, không còn giảm/).first().waitFor();
      assert.equal(await page.getByRole("list", { name: "Voucher đã dùng", exact: true }).getByText(/−/).count(), 0, "cancelled uses are not shown as an active deduction");
      uses = []; await page.reload();
      await page.getByRole("heading", { name: "Sản phẩm trên hóa đơn", exact: true }).waitFor();
      await page.waitForFunction(() => !document.body.innerText.includes("Đang tải mã giảm giá"));
      assert.equal(await page.getByRole("list", { name: "Voucher đã dùng", exact: true }).count(), 0);
      failVoucher = true; await page.reload();
      await page.getByRole("alert").filter({ hasText: "Lỗi tải mã thử nghiệm" }).waitFor();
      assert.equal(await page.getByRole("button", { name: "In / lưu hóa đơn PDF", exact: true }).isDisabled(), true, "wait for voucher details before printing");
      failVoucher = false; uses = source.voucher_uses;
      await page.getByRole("button", { name: "Tải lại mã giảm giá", exact: true }).click();
      await page.getByRole("list", { name: "Voucher đã dùng", exact: true }).waitFor();
      assert.deepEqual(writes, []);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log(`PASS: order code only in subform; invoice code preserved in print and standalone invoices; buyer/address below products, voucher code and exact saved discount/total, no-voucher/cancelled/error/retry on desktop/mobile. ${process.env.PHUB_ORDER_DETAIL_SNAPSHOT ? "Live read snapshot" : "Fixtures"}; no browser API writes.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
