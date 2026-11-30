const assert = require("node:assert/strict");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.PHUB_STAFF_TEST_URL || "http://localhost:3002";
const col = (name, extra = {}) => ({ name, type: "varchar", required: false, generated: false, immutable: false, system: false, default: null, choices: null, ...extra });

// Browser fixtures only: no customer, voucher or order writes reach a real database.
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [], writes = [], searches = [];
      page.on("pageerror", error => errors.push(error.message));
      let failSearch = true;
      const customers = [
        { ma_kh: "KH-SAVED", ten_kh: "Nguyễn Văn An", sdt: "0900000001", luu_tru_luc: null },
        { ma_kh: "KH-TARGET", ten_kh: "Nguyễn Văn An", sdt: "0900000002", luu_tru_luc: null },
        ...Array.from({ length: 10 }, (_, i) => ({ ma_kh: `KH-${i}`, ten_kh: `Khách thử ${i}`, sdt: `091000000${i}`, luu_tru_luc: null })),
      ];
      let rule = { voucher: { ma_voucher: 9, ma_ctkm: 7, ma_code: "KH10", loai_giam: "PHAN_TRAM", gia_tri_giam: "10.00", giam_toi_da: "100000.00", gia_tri_don_toi_thieu: "0.00",
        gioi_han_tong_luot: 3, gioi_han_moi_khach: 1, trang_thai: "HOAT_DONG", ma_loai_sp_ap_dung: null, pham_vi_san_pham: "THEO_LOAI", doi_tuong_ap_dung: "CA_NHAN" },
        product_skus: [], customer_ids: ["KH-SAVED"], tier_ids: [] };
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(base).origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const reply = (json, status = 200) => route.fulfill({ status, json });
        if (url.pathname.endsWith("/auth/me")) return reply({ account_id: "STAFF", username: "staff", role: "NHAN_VIEN", name: "Staff", employee_id: "NV", warehouse_id: 1 });
        if (url.pathname.endsWith("/data/resources")) return reply([
          { name: "promotions", keys: ["ma_ctkm"], writable: true, columns: [col("ma_ctkm", { generated: true }), col("ten_chuong_trinh"), col("trang_thai")] },
          { name: "vouchers", keys: ["ma_voucher"], writable: true, columns: [] },
        ]);
        if (url.pathname.endsWith("/data/promotions")) return reply({ data: [{ ma_ctkm: 7, ten_chuong_trinh: "Chương trình thử", trang_thai: "NHAP" }], total: 1, page: 1, page_size: 20, filters: {} });
        if (url.pathname.endsWith("/data/vouchers")) return reply({ data: [rule.voucher], total: 1, page: 1, page_size: 10, filters: JSON.parse(url.searchParams.get("filters") || "{}") });
        if (url.pathname.includes("/staff/promotions/rules")) {
          if (request.method() !== "GET") { const body = request.postDataJSON(); writes.push(body); rule = { ...body, voucher: { ...body.voucher, ma_voucher: 9 } }; }
          return reply(rule);
        }
        if (url.pathname.endsWith("/data/customers")) {
          assert.equal(request.method(), "GET");
          const key = url.searchParams.get("key"), search = url.searchParams.get("q") || "";
          const pageNumber = Number(url.searchParams.get("page") || 1), size = Number(url.searchParams.get("page_size") || 10);
          const filters = JSON.parse(url.searchParams.get("filters") || "{}");
          if (!key) { assert.equal(filters.luu_tru_luc, "ACTIVE"); searches.push({ search, page: pageNumber }); }
          if (search === "Lỗi" && failSearch) return reply({ detail: "Lỗi tìm khách thử nghiệm" }, 503);
          const rows = customers.filter(row => key ? row.ma_kh === JSON.parse(key)[0] : `${row.ten_kh} ${row.ma_kh} ${row.sdt}`.toLocaleLowerCase("vi-VN").includes(search.toLocaleLowerCase("vi-VN")));
          return reply({ data: rows.slice((pageNumber - 1) * size, pageNumber * size), total: rows.length, filters });
        }
        return reply({ data: [], total: 0, page: 1, page_size: 10, filters: {} });
      });

      await page.goto(`${base}/data/promotions?key=%5B7%5D`);
      await page.getByRole("button", { name: "KH10", exact: true }).click();
      const selected = page.getByLabel("Khách hàng được chỉ định", { exact: true });
      await page.waitForFunction(() => document.querySelector('input[id$="-selected"]')?.value === "Nguyễn Văn An");
      assert.equal(await selected.inputValue(), "Nguyễn Văn An", "saved customer IDs resolve to names");
      await page.getByRole("button", { name: "Tìm và chọn khách hàng", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Tìm và chọn khách hàng", exact: true });
      const search = dialog.getByRole("searchbox");
      await dialog.getByRole("button", { name: "Chọn Nguyễn Văn An (KH-SAVED)", exact: true }).waitFor();
      assert.equal(await search.evaluate(element => element === document.activeElement), true);
      assert.equal(await dialog.getByRole("button", { name: "Chọn Nguyễn Văn An (KH-SAVED)", exact: true }).isDisabled(), true);
      await dialog.getByRole("button", { name: "Sau", exact: true }).click();
      await dialog.getByRole("button", { name: "Chọn Khách thử 9 (KH-9)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("listitem").count(), 2);
      await search.fill("Nguyễn Văn An");
      await dialog.getByRole("button", { name: "Chọn Nguyễn Văn An (KH-TARGET)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("listitem").count(), 2);
      assert.equal(await dialog.getByText("Số điện thoại: 0900000002", { exact: true }).count(), 1);
      assert.equal(searches.at(-1).page, 1, "a new search resets pagination");
      await page.screenshot({ path: `.customer-runtime/promotion-customer-picker-${width}.png`, fullPage: true });
      assert.ok(await dialog.evaluate(element => element.getBoundingClientRect().right <= innerWidth + 1));
      await dialog.getByRole("button", { name: "Chọn Nguyễn Văn An (KH-TARGET)", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Mã giảm giá").inputValue(), "KH10", "customer selection must not dismiss the voucher editor");
      assert.equal(await page.getByRole("list", { name: "khách hàng đã chọn", exact: true }).getByRole("listitem").count(), 2);
      assert.equal(writes.length, 0, "selecting a customer does not save the voucher");
      await page.getByRole("button", { name: "Tìm và chọn khách hàng", exact: true }).click();
      await dialog.getByRole("button", { name: "Chọn Nguyễn Văn An (KH-TARGET)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Chọn Nguyễn Văn An (KH-TARGET)", exact: true }).isDisabled(), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Mã giảm giá").inputValue(), "KH10", "Escape closes only the customer picker");
      await page.getByRole("button", { name: "Tìm và chọn khách hàng", exact: true }).click();
      await dialog.waitFor();
      await page.mouse.click(2, 2);
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Mã giảm giá").inputValue(), "KH10", "backdrop click closes only the customer picker");
      await page.getByRole("button", { name: "Tìm và chọn khách hàng", exact: true }).click();
      await search.fill("Không tồn tại");
      await dialog.getByText("Không tìm thấy khách hàng phù hợp.", { exact: true }).waitFor();
      await search.fill("Lỗi");
      await dialog.getByRole("alert").filter({ hasText: "Lỗi tìm khách thử nghiệm" }).waitFor();
      failSearch = false;
      await dialog.getByRole("button", { name: "Thử lại", exact: true }).click();
      await dialog.getByText("Không tìm thấy khách hàng phù hợp.", { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Đóng tìm khách hàng", exact: true }).click();
      assert.equal(await page.getByRole("button", { name: "Tìm và chọn khách hàng", exact: true }).evaluate(element => element === document.activeElement), true);
      await page.getByRole("button", { name: "Lưu quy tắc", exact: true }).click();
      await page.getByRole("button", { name: "KH10", exact: true }).waitFor();
      assert.deepEqual(writes.at(-1).customer_ids, ["KH-SAVED", "KH-TARGET"], "same-name customers are saved by their exact IDs");
      await page.getByRole("button", { name: "KH10", exact: true }).click();
      await page.waitForFunction(() => document.querySelector('input[id$="-selected"]')?.value === "Nguyễn Văn An, Nguyễn Văn An");
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("PASS: ellipsis lookup, saved names, same-name customers and phone/ID disambiguation, search/pagination, empty/error/retry, duplicate prevention, retained voucher form and exact recipient payload on desktop/mobile. Fixture API only.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
