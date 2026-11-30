const assert = require("node:assert/strict");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.PHUB_STAFF_TEST_URL || "http://localhost:3002";
const col = name => ({ name, type: "varchar", required: false, generated: false, immutable: false, system: false, default: null, choices: null });

// Browser fixtures only: no product, voucher or order writes reach a real database.
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      const errors = [], writes = [], lookups = [];
      page.on("pageerror", error => errors.push(error.message));
      let failSearch = true;
      const products = [
        { ma_sp: "SP-SAVED", sku: "SKU-SAVED", ten_sp: "Chuột không dây" },
        { ma_sp: "SP-TARGET", sku: "SKU-TARGET", ten_sp: "Chuột không dây" },
        ...Array.from({ length: 10 }, (_, i) => ({ ma_sp: `SP-${i}`, sku: `SKU-${i}`, ten_sp: `Sản phẩm thử ${i}` })),
      ];
      let rule = { voucher: { ma_voucher: 9, ma_ctkm: 7, ma_code: "SP10", loai_giam: "PHAN_TRAM", gia_tri_giam: "10.00", giam_toi_da: "100000.00", gia_tri_don_toi_thieu: "0.00",
        gioi_han_tong_luot: 3, gioi_han_moi_khach: 1, trang_thai: "HOAT_DONG", ma_loai_sp_ap_dung: null, pham_vi_san_pham: "SAN_PHAM", doi_tuong_ap_dung: "TAT_CA" },
        product_skus: ["SKU-SAVED"], customer_ids: [], tier_ids: [] };
      await page.route("**/*", async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== new URL(base).origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        const reply = (json, status = 200) => route.fulfill({ status, json });
        if (url.pathname.endsWith("/auth/me")) return reply({ account_id: "STAFF", username: "staff", role: "NHAN_VIEN", name: "Staff", employee_id: "NV", warehouse_id: 1 });
        if (url.pathname.endsWith("/data/resources")) return reply([
          { name: "promotions", keys: ["ma_ctkm"], writable: true, columns: [col("ma_ctkm"), col("ten_chuong_trinh"), col("trang_thai")] },
          { name: "vouchers", keys: ["ma_voucher"], writable: true, columns: [] },
        ]);
        if (url.pathname.endsWith("/data/promotions")) return reply({ data: [{ ma_ctkm: 7, ten_chuong_trinh: "Chương trình thử", trang_thai: "NHAP" }], total: 1, page: 1, page_size: 20, filters: {} });
        if (url.pathname.endsWith("/data/vouchers")) return reply({ data: [rule.voucher], total: 1, page: 1, page_size: 10, filters: JSON.parse(url.searchParams.get("filters") || "{}") });
        if (url.pathname.includes("/staff/promotions/rules")) {
          if (request.method() !== "GET") { const body = request.postDataJSON(); writes.push(body); rule = { ...body, voucher: { ...body.voucher, ma_voucher: 9 } }; }
          return reply(rule);
        }
        if (url.pathname.endsWith("/data/products")) {
          assert.equal(request.method(), "GET");
          assert.equal(url.searchParams.has("key"), false, "a saved SKU must never be treated as a ma_sp primary key");
          const search = url.searchParams.get("q") || "", filters = JSON.parse(url.searchParams.get("filters") || "{}");
          const pageNumber = Number(url.searchParams.get("page") || 1), size = Number(url.searchParams.get("page_size") || 10);
          if (filters.sku) lookups.push(filters.sku);
          if (search === "Lỗi" && failSearch) return reply({ detail: "Lỗi tìm sản phẩm thử nghiệm" }, 503);
          const rows = products.filter(row => filters.sku ? row.sku === filters.sku : `${row.ten_sp} ${row.ma_sp} ${row.sku}`.toLocaleLowerCase("vi-VN").includes(search.toLocaleLowerCase("vi-VN")));
          return reply({ data: rows.slice((pageNumber - 1) * size, pageNumber * size), total: rows.length, filters });
        }
        return reply({ data: [], total: 0, page: 1, page_size: 10, filters: {} });
      });

      await page.goto(`${base}/data/promotions?key=%5B7%5D`);
      await page.getByRole("button", { name: "SP10", exact: true }).click();
      const selected = page.getByLabel("Các sản phẩm được chọn", { exact: true });
      await page.waitForFunction(() => document.querySelector('input[id$="-selected"]')?.value === "Chuột không dây");
      assert.equal(await selected.inputValue(), "Chuột không dây");
      assert.ok(lookups.includes("SKU-SAVED"));
      const trigger = page.getByRole("button", { name: "Tìm và chọn sản phẩm", exact: true });
      const dialog = page.getByRole("dialog", { name: "Tìm và chọn sản phẩm", exact: true });
      await trigger.click();
      const search = dialog.getByRole("searchbox");
      await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-SAVED)", exact: true }).waitFor();
      assert.equal(await search.evaluate(element => element === document.activeElement), true);
      assert.equal(await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-SAVED)", exact: true }).isDisabled(), true);
      await dialog.getByRole("button", { name: "Sau", exact: true }).click();
      await dialog.getByRole("button", { name: "Chọn Sản phẩm thử 9 (SKU-9)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("listitem").count(), 2);
      await search.fill("Chuột không dây");
      await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-TARGET)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("listitem").count(), 2);
      assert.equal(await dialog.getByText("Mã sản phẩm: SP-TARGET", { exact: true }).count(), 1);
      assert.ok((await dialog.getByText("2 kết quả · Trang 1", { exact: true }).count()) === 1);
      await page.screenshot({ path: `.customer-runtime/promotion-product-picker-${width}.png`, fullPage: true });
      assert.ok(await dialog.evaluate(element => element.getBoundingClientRect().right <= innerWidth + 1));
      await search.fill("SP-TARGET");
      await search.press("Enter");
      await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-TARGET)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("listitem").count(), 1, "search by product ID");
      assert.equal(writes.length, 0, "Enter in lookup must not submit the voucher");
      await search.fill("SKU-TARGET");
      await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-TARGET)", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Mã giảm giá").inputValue(), "SP10");
      assert.equal(await page.getByRole("list", { name: "sản phẩm đã chọn", exact: true }).getByRole("listitem").count(), 2);
      assert.equal(writes.length, 0);
      await trigger.click();
      await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-TARGET)", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Chọn Chuột không dây (SKU-TARGET)", exact: true }).isDisabled(), true);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Mã giảm giá").inputValue(), "SP10");
      await trigger.click();
      await dialog.waitFor();
      await page.mouse.click(2, 2);
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.getByLabel("Mã giảm giá").inputValue(), "SP10");
      await trigger.click();
      await search.fill("Không tồn tại");
      await dialog.getByText("Không tìm thấy sản phẩm phù hợp.", { exact: true }).waitFor();
      await search.fill("Lỗi");
      await dialog.getByRole("alert").filter({ hasText: "Lỗi tìm sản phẩm thử nghiệm" }).waitFor();
      failSearch = false;
      await dialog.getByRole("button", { name: "Thử lại", exact: true }).click();
      await dialog.getByText("Không tìm thấy sản phẩm phù hợp.", { exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Đóng tìm sản phẩm", exact: true }).click();
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
      await page.getByRole("button", { name: "Bỏ Chuột không dây (SKU-SAVED)", exact: true }).click();
      assert.equal(await page.getByRole("list", { name: "sản phẩm đã chọn", exact: true }).getByRole("listitem").count(), 1);
      await page.getByRole("button", { name: "Lưu quy tắc", exact: true }).click();
      await page.getByRole("button", { name: "SP10", exact: true }).waitFor();
      assert.deepEqual(writes.at(-1).product_skus, ["SKU-TARGET"], "same-name products are saved by SKU, never ma_sp");
      assert.deepEqual(writes.at(-1).customer_ids, []);
      await page.getByRole("button", { name: "SP10", exact: true }).click();
      await page.waitForFunction(() => document.querySelector('input[id$="-selected"]')?.value === "Chuột không dây");
      assert.ok(lookups.includes("SKU-TARGET"));
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log("PASS: product ellipsis lookup, exact saved-SKU resolution, name/product ID/SKU search, pagination, duplicate prevention, remove/save/reopen, modal dismissal and error retry on desktop/mobile. Fixture API only.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
