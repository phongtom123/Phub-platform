const assert = require("node:assert/strict");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.PHUB_STAFF_TEST_URL || "http://localhost:3002";
const column = (name, type = "varchar", extra = {}) => ({ name, type, required: false, generated: false, immutable: false, system: false, default: null, choices: null, ...extra });
const columns = [column("ma_ctkm", "int", { generated: true, immutable: true }), column("ten_chuong_trinh", "varchar", { required: true }),
  column("mo_ta", "text"), column("ma_media_banner", "uuid"), column("ngay_bat_dau", "datetime", { required: true }), column("ngay_ket_thuc", "datetime", { required: true }),
  column("trang_thai", "varchar", { required: true, default: "NHAP", choices: ["NHAP", "HOAT_DONG", "TAM_DUNG", "KET_THUC"] }),
  column("nguoi_tao", "varchar", { system: true }), column("ngay_tao", "datetime", { system: true })];

// Every API is intercepted. These checks never write to the running database.
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [], writes = [], unexpected = [];
    page.on("pageerror", error => errors.push(error.message));
    let failSave = false, failList = false, empty = false, uploads = 0, wrongScope = false, wrongProgram = false;
    let holdProgramSave = null, holdRuleSave = null, releaseProgramSave = () => {}, releaseRuleSave = () => {};
    let holdRuleRead = null, releaseRuleRead = () => {};
    const voucherReads = [];
    const mediaId = "00000000-0000-4000-8000-000000000001";
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=", "base64");
    let programs = [1, 2].map(id => ({ ma_ctkm: id, ten_chuong_trinh: `Chương trình ${id}`, trang_thai: "HOAT_DONG", mo_ta: `Mô tả ${id}`, ma_media_banner: null,
      ngay_bat_dau: "2026-11-01T00:00:00+07:00", ngay_ket_thuc: "2026-12-31T23:59:00+07:00", nguoi_tao: "AD-TEST", ngay_tao: "2026-11-01T08:00:00+07:00" }));
    const rule = { voucher: { ma_voucher: 9, ma_ctkm: 1, ma_code: "UUDAI10", loai_giam: "PHAN_TRAM", gia_tri_giam: "10.00", giam_toi_da: null,
      gia_tri_don_toi_thieu: "0.00", gioi_han_tong_luot: null, gioi_han_moi_khach: 1, trang_thai: "HOAT_DONG", ma_loai_sp_ap_dung: null,
      pham_vi_san_pham: "THEO_LOAI", doi_tuong_ap_dung: "TAT_CA" }, product_skus: [], customer_ids: [], tier_ids: [] };
    const otherVouchers = [
      ...Array.from({ length: 12 }, (_, i) => ({ ...rule.voucher, ma_voucher: 100 + i, ma_code: `SANPHAM${i + 1}`, pham_vi_san_pham: i === 0 ? "THEO_LOAI" : "SAN_PHAM", ma_loai_sp_ap_dung: i === 0 ? "L_LINHKIEN" : null })),
      { ...rule.voucher, ma_voucher: 120, ma_code: "HANGVIP", doi_tuong_ap_dung: "HANG_KHACH" },
      { ...rule.voucher, ma_voucher: 121, ma_code: "KHACHRIENG", doi_tuong_ap_dung: "CA_NHAN" },
      { ...rule.voucher, ma_voucher: 122, ma_code: "KETHOP", pham_vi_san_pham: "SAN_PHAM", doi_tuong_ap_dung: "CA_NHAN" },
      { ...rule.voucher, ma_voucher: 123, ma_ctkm: 2, ma_code: "CHUONGTRINH2" },
    ];
    await page.route("**/*", async route => {
      const url = new URL(route.request().url()), method = route.request().method();
      if (url.origin !== new URL(base).origin) return route.abort();
      if (url.pathname === "/banner-fixture.png") return route.fulfill({ contentType: "image/png", body: png });
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const reply = (body, status = 200) => route.fulfill({ status, json: body });
      if (url.pathname.endsWith("/auth/me")) return reply({ account_id: "NV-TEST", username: "staff", name: "Nhân viên thử nghiệm", role: "NHAN_VIEN", warehouse_id: 1 });
      if (url.pathname.endsWith("/data/resources")) return reply([
        { name: "promotions", title: "Khuyến mãi", keys: ["ma_ctkm"], columns, writable: true },
        { name: "vouchers", title: "Voucher", keys: ["ma_voucher"], columns: [], writable: true },
      ]);
      if (url.pathname.includes("/admin/media/images")) {
        if (method === "POST") uploads++;
        return reply({ media_id: mediaId, url: `${base}/banner-fixture.png` });
      }
      if (url.pathname.endsWith("/data/promotions")) {
        if (method === "POST" || method === "PATCH") {
          const body = route.request().postDataJSON(); writes.push({ method, body, key: url.searchParams.get("key") });
          if (holdProgramSave) await holdProgramSave;
          if (failSave) return reply({ detail: "Không thể lưu thử nghiệm" }, 500);
          if (method === "POST") {
            const row = { ...programs[0], ...body, ma_ctkm: 3 }; programs.push(row); return reply({ data: [row] });
          }
          const id = JSON.parse(url.searchParams.get("key"))[0];
          programs = programs.map(row => row.ma_ctkm === id ? { ...row, ...body } : row);
          return reply({ data: programs.filter(row => row.ma_ctkm === id) });
        }
        if (failList) return reply({ detail: "Không tải được danh sách thử nghiệm" }, 503);
        const key = url.searchParams.get("key"), q = url.searchParams.get("q") || "";
        const filters = JSON.parse(url.searchParams.get("filters") || "{}");
        const data = empty ? [] : programs.filter(row => (!key || row.ma_ctkm === JSON.parse(key)[0]) && (!q || row.ten_chuong_trinh.includes(q)) && (!filters.trang_thai || row.trang_thai === filters.trang_thai));
        return reply({ data, total: data.length, page: 1, page_size: 20, filters: JSON.parse(url.searchParams.get("filters") || "{}") });
      }
      if (url.pathname.endsWith("/data/vouchers")) {
        const filters = JSON.parse(url.searchParams.get("filters") || "{}");
        voucherReads.push({ filters, q: url.searchParams.get("q"), page: url.searchParams.get("page") });
        const currentPage = Number(url.searchParams.get("page") || 1), size = Number(url.searchParams.get("page_size") || 10), search = url.searchParams.get("q") || "";
        const rows = [rule.voucher, ...otherVouchers].filter(row => String(row.ma_ctkm) === String(filters.ma_ctkm) && row.ma_code.includes(search)).filter(row => {
          if (filters.pham_vi_khuyen_mai === "HOA_DON") return row.pham_vi_san_pham === "THEO_LOAI" && row.ma_loai_sp_ap_dung == null;
          if (filters.pham_vi_khuyen_mai === "SAN_PHAM") return row.pham_vi_san_pham === "SAN_PHAM" || row.ma_loai_sp_ap_dung != null;
          if (filters.pham_vi_khuyen_mai === "KHACH_HANG") return ["HANG_KHACH", "CA_NHAN"].includes(row.doi_tuong_ap_dung);
          return true;
        });
        return reply({ data: wrongProgram ? [{ ...rule.voucher, ma_ctkm: 2 }] : wrongScope ? [rule.voucher] : rows.slice((currentPage - 1) * size, currentPage * size), total: rows.length, page: currentPage, page_size: size, filters });
      }
      if (url.pathname.includes("/staff/promotions/rules")) {
        if (method === "GET" && holdRuleRead) await holdRuleRead;
        if (method !== "GET") { const body = route.request().postDataJSON(); writes.push({ method, rule: body }); if (holdRuleSave) await holdRuleSave; Object.assign(rule, body); rule.voucher.ma_voucher = method === "POST" ? 10 : 9; }
        try { return await reply(rule); } catch (error) { if (!route.request().failure()) throw error; }
        return;
      }
      unexpected.push(`${method} ${url.pathname}`);
      return reply({ data: [], total: 0, page: 1, page_size: 20 });
    });

    await page.goto(`${base}/data/promotions`);
    const list = page.getByRole("region", { name: "Danh sách chương trình khuyến mãi", exact: true });
    const detail = page.getByRole("region", { name: "Thông tin chương trình khuyến mãi", exact: true });
    await detail.getByRole("heading", { name: "Chương trình 1", exact: true }).waitFor({ timeout: 12000 }).catch(async error => {
      console.error(await page.locator("body").innerText(), errors, unexpected);
      throw error;
    });
    assert.deepEqual(await list.getByRole("columnheader").allTextContents(), ["Mã chương trình", "Tên chương trình", "Trạng thái"]);
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.ok((await detail.boundingBox()).x > (await list.boundingBox()).x);
    await list.getByRole("button", { name: "Chương trình 2", exact: true }).click();
    await detail.getByRole("heading", { name: "Chương trình 2", exact: true }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/data/promotions");
    await detail.getByRole("tab", { name: "Thông tin chương trình", exact: true }).click();
    assert.equal(await detail.getByLabel("Mô tả").inputValue(), "Mô tả 2");
    await detail.getByLabel("Mô tả").fill("Mô tả đã sửa");
    assert.equal(await list.getByRole("button", { name: "Chương trình 1", exact: true }).isDisabled(), true);
    failSave = true;
    await detail.getByRole("button", { name: "Lưu chương trình", exact: true }).click();
    await detail.getByRole("alert").filter({ hasText: "Không thể lưu thử nghiệm" }).waitFor();
    assert.equal(await detail.getByLabel("Mô tả").inputValue(), "Mô tả đã sửa", "failed save keeps the draft");
    failSave = false;
    await detail.getByRole("button", { name: "Lưu chương trình", exact: true }).click();
    await detail.getByRole("status").filter({ hasText: "Đã lưu chương trình" }).waitFor();
    assert.deepEqual(writes.at(-1), { method: "PATCH", body: { mo_ta: "Mô tả đã sửa" }, key: "[2]" });
    await detail.getByLabel("Tên chương trình").fill("Tên chưa lưu");
    await detail.getByRole("button", { name: "Hủy thay đổi" }).click();
    assert.equal(await detail.getByLabel("Tên chương trình").inputValue(), "Chương trình 2");
    await detail.getByLabel("Chọn banner khuyến mãi").setInputFiles({ name: "banner.png", mimeType: "image/png", buffer: png });
    failSave = true;
    await detail.getByRole("button", { name: "Lưu chương trình", exact: true }).click();
    await detail.getByRole("alert").filter({ hasText: "Không thể lưu thử nghiệm" }).waitFor();
    failSave = false;
    await detail.getByRole("button", { name: "Lưu chương trình", exact: true }).click();
    await detail.getByRole("status").filter({ hasText: "Đã lưu chương trình" }).waitFor();
    assert.equal(uploads, 1, "retrying a failed program save reuses its uploaded banner");
    assert.deepEqual(writes.at(-1).body, { ma_media_banner: mediaId });

    const separator = page.getByRole("separator", { name: "Điều chỉnh độ rộng chi tiết khuyến mãi" });
    const handle = await separator.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 70); await page.mouse.down();
    await page.mouse.move(handle.x - 90, handle.y + 70, { steps: 8 }); await page.mouse.up();
    assert.ok(Number(await separator.getAttribute("aria-valuenow")) > 60);
    await separator.focus(); await page.keyboard.press("ArrowRight");
    const storedWidth = await separator.getAttribute("aria-valuenow");
    const height = page.getByRole("separator", { name: "Điều chỉnh chiều cao khung khuyến mãi" });
    await height.focus(); await page.keyboard.press("ArrowUp");
    const storedHeight = await height.getAttribute("aria-valuenow");
    await page.reload(); await detail.getByRole("heading", { name: "Chương trình 2", exact: true }).waitFor();
    assert.equal(await separator.getAttribute("aria-valuenow"), storedWidth);
    assert.equal(await height.getAttribute("aria-valuenow"), storedHeight);
    await separator.dblclick(); assert.equal(await separator.getAttribute("aria-valuenow"), "60");
    await page.setViewportSize({ width: 1280, height: 900 });
    await separator.focus(); await page.keyboard.press("End");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "maximal resize keeps scrolling inside the list on smaller desktops");
    await separator.dblclick();
    await page.setViewportSize({ width: 1600, height: 1000 });

    await page.getByRole("button", { name: "+ Thêm chương trình" }).click();
    await detail.getByRole("heading", { name: "Chương trình khuyến mãi mới" }).waitFor();
    assert.equal(await detail.getByLabel("Tên chương trình").inputValue(), "", "creation starts with empty fields");
    await detail.getByLabel("Tên chương trình").fill("Chương trình mới");
    await detail.getByRole("button", { name: "Hủy thay đổi" }).click();
    await detail.getByRole("heading", { name: "Chương trình 2", exact: true }).waitFor();
    const writesBeforeOutside = writes.length;
    await page.getByRole("button", { name: "+ Thêm chương trình" }).click();
    await detail.getByLabel("Tên chương trình").fill("Nháp hủy bằng bấm ngoài");
    await detail.getByRole("heading", { name: "Chương trình khuyến mãi mới" }).click();
    assert.equal(await detail.getByLabel("Tên chương trình").inputValue(), "Nháp hủy bằng bấm ngoài", "clicking inside the panel preserves the draft");
    const creatingHandle = await separator.boundingBox();
    await page.mouse.move(creatingHandle.x + creatingHandle.width / 2, creatingHandle.y + 80); await page.mouse.down();
    await page.mouse.move(creatingHandle.x - 20, creatingHandle.y + 80); await page.mouse.up();
    assert.equal(await detail.getByRole("heading", { name: "Chương trình khuyến mãi mới" }).count(), 1, "resizing does not discard a creation form");
    const outsideRow = await list.getByRole("button", { name: "Chương trình 1", exact: true }).boundingBox();
    await page.mouse.click(outsideRow.x + outsideRow.width / 2, outsideRow.y + outsideRow.height / 2);
    await detail.getByRole("heading", { name: "Chương trình 2", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.has("new"), false);
    assert.equal(writes.length, writesBeforeOutside, "outside cancellation never saves a program");
    await page.getByRole("button", { name: "+ Thêm chương trình" }).click();
    assert.equal(await detail.getByLabel("Tên chương trình").inputValue(), "", "cancelled creation drafts do not return");
    const outsideFilter = await page.getByLabel("Lọc trạng thái chương trình").boundingBox();
    await page.mouse.click(outsideFilter.x + outsideFilter.width / 2, outsideFilter.y + outsideFilter.height / 2);
    await detail.getByRole("heading", { name: "Chương trình 2", exact: true }).waitFor();
    await page.getByRole("button", { name: "+ Thêm chương trình" }).click();
    const lockedProductTab = detail.getByRole("tab", { name: "Sản phẩm", exact: true });
    assert.equal(await lockedProductTab.isDisabled(), true);
    const lockedProductBox = await lockedProductTab.boundingBox();
    await page.mouse.click(lockedProductBox.x + lockedProductBox.width / 2, lockedProductBox.y + lockedProductBox.height / 2);
    await detail.getByRole("heading", { name: "Chương trình 2", exact: true }).waitFor();
    assert.equal(await detail.getByRole("tab", { name: "Tất cả voucher", exact: true }).getAttribute("aria-selected"), "true", "a dimmed tab cancels creation without switching tabs");
    assert.equal(writes.length, writesBeforeOutside);
    await page.getByRole("button", { name: "+ Thêm chương trình" }).click();
    await detail.getByLabel("Tên chương trình").fill("Chương trình mới");
    await detail.getByLabel("Ngày bắt đầu").fill("2026-11-30T08:00");
    await detail.getByLabel("Ngày kết thúc").fill("2026-12-30T18:00");
    holdProgramSave = new Promise(resolve => { releaseProgramSave = resolve; });
    await detail.getByRole("button", { name: "Lưu chương trình", exact: true }).click();
    await detail.getByRole("button", { name: "Đang lưu…", exact: true }).waitFor();
    const savingProgramTab = await detail.getByRole("tab", { name: "Hóa đơn", exact: true }).boundingBox();
    await page.mouse.click(savingProgramTab.x + savingProgramTab.width / 2, savingProgramTab.y + savingProgramTab.height / 2);
    await page.mouse.click(outsideRow.x + outsideRow.width / 2, outsideRow.y + outsideRow.height / 2);
    assert.equal(await detail.getByRole("heading", { name: "Chương trình khuyến mãi mới" }).count(), 1, "outside clicks cannot dismiss an in-flight program save");
    releaseProgramSave(); holdProgramSave = null;
    await detail.getByRole("heading", { name: "Chương trình mới", exact: true }).waitFor();
    assert.equal(writes.filter(write => write.method === "POST").length, 1);
    assert.equal(writes.at(-1).body.ngay_bat_dau, "2026-11-30T01:00:00.000Z");
    assert.equal(await list.getByRole("columnheader").count(), 3, "creation keeps the list mounted");

    await list.getByRole("button", { name: "Chương trình 1", exact: true }).click();
    const writesBeforeExistingCancel = writes.length;
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("KHONG_LUU_MA_CU");
    const existingLockedTab = detail.getByRole("tab", { name: "Sản phẩm", exact: true });
    assert.equal(await existingLockedTab.isDisabled(), true);
    const existingLockedTabBox = await existingLockedTab.boundingBox();
    await page.mouse.click(existingLockedTabBox.x + existingLockedTabBox.width / 2, existingLockedTabBox.y + existingLockedTabBox.height / 2);
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).waitFor();
    assert.equal(await detail.getByRole("tab", { name: "Tất cả voucher", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(writes.length, writesBeforeExistingCancel, "dimmed-tab cancellation does not update an existing voucher");
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).click();
    assert.equal(await detail.getByLabel("Mã giảm giá").inputValue(), "UUDAI10", "reopening an existing voucher restores saved values");
    const existingOutsideRow = await list.getByRole("button", { name: "Chương trình 2", exact: true }).boundingBox();
    await page.mouse.click(existingOutsideRow.x + existingOutsideRow.width / 2, existingOutsideRow.y + existingOutsideRow.height / 2);
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).waitFor();
    assert.equal(await detail.getByRole("heading", { name: "Chương trình 1", exact: true }).count(), 1, "exiting an existing voucher consumes the outside click");
    holdRuleRead = new Promise(resolve => { releaseRuleRead = resolve; });
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).click();
    await detail.getByRole("status").filter({ hasText: "Đang tải quy tắc" }).waitFor();
    await page.mouse.click(existingOutsideRow.x + existingOutsideRow.width / 2, existingOutsideRow.y + existingOutsideRow.height / 2);
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).waitFor();
    releaseRuleRead(); holdRuleRead = null;
    assert.equal(writes.length, writesBeforeExistingCancel, "exiting during a rule read does not write data");
    await detail.getByRole("button", { name: "UUDAI10", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("UUDAI15");
    holdRuleSave = new Promise(resolve => { releaseRuleSave = resolve; });
    await detail.getByRole("button", { name: "Lưu quy tắc", exact: true }).click();
    await detail.getByRole("button", { name: "Đang lưu…", exact: true }).waitFor();
    await page.mouse.click(existingLockedTabBox.x + existingLockedTabBox.width / 2, existingLockedTabBox.y + existingLockedTabBox.height / 2);
    assert.equal(await detail.getByLabel("Mã giảm giá").inputValue(), "UUDAI15", "a dimmed-tab click cannot abort an existing voucher save");
    releaseRuleSave(); holdRuleSave = null;
    await detail.getByRole("status").filter({ hasText: "Đã lưu quy tắc" }).waitFor();
    assert.equal(writes.at(-1).rule.voucher.ma_ctkm, 1);
    assert.equal(writes.at(-1).rule.voucher.ma_code, "UUDAI15");
    assert.equal(new URL(page.url()).pathname, "/data/promotions");
    const writesBeforeRuleCancel = writes.length;
    await detail.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("HUYNGOAI");
    await detail.getByRole("heading", { name: "Chương trình 1", exact: true }).click();
    assert.equal(await detail.getByLabel("Mã giảm giá").inputValue(), "HUYNGOAI", "the rest of the same subform is inside the boundary");
    const outsideRuleRow = await list.getByRole("button", { name: "Chương trình 2", exact: true }).boundingBox();
    await page.mouse.click(outsideRuleRow.x + outsideRuleRow.width / 2, outsideRuleRow.y + outsideRuleRow.height / 2);
    await detail.getByRole("button", { name: "UUDAI15", exact: true }).waitFor();
    assert.equal(await detail.getByRole("heading", { name: "Chương trình 1", exact: true }).count(), 1, "cancellation consumes the click instead of selecting another program");
    assert.equal(writes.length, writesBeforeRuleCancel, "outside cancellation never saves a rule");
    await detail.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("HUYBANGTAB");
    const lockedInvoiceTab = detail.getByRole("tab", { name: "Hóa đơn", exact: true });
    assert.equal(await lockedInvoiceTab.isDisabled(), true);
    const lockedInvoiceBox = await lockedInvoiceTab.boundingBox();
    await page.mouse.click(lockedInvoiceBox.x + lockedInvoiceBox.width / 2, lockedInvoiceBox.y + lockedInvoiceBox.height / 2);
    await detail.getByRole("button", { name: "UUDAI15", exact: true }).waitFor();
    assert.equal(await detail.getByRole("tab", { name: "Tất cả voucher", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(await lockedInvoiceTab.isDisabled(), false);
    assert.equal(writes.length, writesBeforeRuleCancel, "dimmed-tab cancellation never saves a rule");
    await lockedInvoiceTab.click();
    assert.equal(await lockedInvoiceTab.getAttribute("aria-selected"), "true", "the next click switches the now-enabled tab");
    await detail.getByRole("button", { name: "UUDAI15", exact: true }).waitFor();
    await detail.getByRole("tab", { name: "Tất cả voucher", exact: true }).click();
    await detail.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("THEMMOI");
    await detail.getByRole("button", { name: "Hủy quy tắc" }).click();
    assert.equal(await detail.getByRole("button", { name: "UUDAI15", exact: true }).count(), 1);
    await detail.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("THEMMOI");
    holdRuleSave = new Promise(resolve => { releaseRuleSave = resolve; });
    await detail.getByRole("button", { name: "Lưu quy tắc", exact: true }).click();
    await detail.getByRole("button", { name: "Đang lưu…", exact: true }).waitFor();
    const savingRuleTab = await detail.getByRole("tab", { name: "Hóa đơn", exact: true }).boundingBox();
    await page.mouse.click(savingRuleTab.x + savingRuleTab.width / 2, savingRuleTab.y + savingRuleTab.height / 2);
    await page.mouse.click(outsideRuleRow.x + outsideRuleRow.width / 2, outsideRuleRow.y + outsideRuleRow.height / 2);
    assert.equal(await detail.getByLabel("Mã giảm giá").count(), 1, "outside clicks cannot dismiss an in-flight rule save");
    releaseRuleSave(); holdRuleSave = null;
    await detail.getByRole("button", { name: "THEMMOI", exact: true }).waitFor();
    assert.equal(writes.at(-1).method, "POST");
    assert.equal(writes.at(-1).rule.voucher.ma_ctkm, 1);
    assert.deepEqual(await detail.getByRole("tab").allTextContents(), ["Thông tin chương trình", "Tất cả voucher", "Hóa đơn", "Sản phẩm", "Khách hàng"]);
    const voucherPanel = detail.getByRole("region", { name: "Voucher của chương trình", exact: true });
    await detail.getByRole("tab", { name: "Hóa đơn", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "THEMMOI", exact: true }).waitFor();
    assert.equal(await voucherPanel.getByRole("button", { name: /^SANPHAM/ }).count(), 0);
    assert.equal(voucherReads.at(-1).filters.pham_vi_khuyen_mai, "HOA_DON");
    await detail.getByRole("tab", { name: "Sản phẩm", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "SANPHAM1", exact: true }).waitFor();
    assert.equal(await voucherPanel.locator("tbody tr").count(), 10);
    assert.equal(await voucherPanel.getByRole("button", { name: "THEMMOI", exact: true }).count(), 0);
    await voucherPanel.getByRole("button", { name: "Sau", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "SANPHAM11", exact: true }).waitFor();
    assert.equal(await voucherPanel.locator("tbody tr").count(), 3);
    assert.deepEqual(voucherReads.at(-1).filters, { ma_ctkm: 1, pham_vi_khuyen_mai: "SAN_PHAM" });
    await voucherPanel.getByLabel("Tìm mã voucher trong chương trình").fill("SANPHAM2");
    await voucherPanel.getByRole("button", { name: "Tìm kiếm", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "SANPHAM2", exact: true }).waitFor();
    assert.equal(await voucherPanel.locator("tbody tr").count(), 1);
    assert.equal(voucherReads.at(-1).page, "1");
    await detail.getByRole("tab", { name: "Khách hàng", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "HANGVIP", exact: true }).waitFor();
    assert.equal(await voucherPanel.locator("tbody tr").count(), 3);
    assert.equal(await voucherPanel.getByRole("button", { name: "KETHOP", exact: true }).count(), 1);
    assert.equal(await voucherPanel.getByLabel("Tìm mã voucher trong chương trình").inputValue(), "");
    await voucherPanel.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    assert.equal(await voucherPanel.getByLabel("Áp dụng cho", { exact: true }).inputValue(), "HANG_KHACH");
    assert.equal(await detail.getByRole("tab", { name: "Hóa đơn", exact: true }).isDisabled(), true, "changing tabs cannot discard an open rule form");
    await voucherPanel.getByRole("button", { name: "Hủy quy tắc", exact: true }).click();
    await detail.getByRole("tab", { name: "Sản phẩm", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "SANPHAM1", exact: true }).waitFor();
    await voucherPanel.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    assert.equal(await voucherPanel.getByLabel("Phạm vi áp dụng", { exact: true }).inputValue(), "SAN_PHAM");
    await voucherPanel.getByRole("button", { name: "Hủy quy tắc", exact: true }).click();
    wrongScope = true;
    await voucherPanel.getByRole("button", { name: "Làm mới voucher", exact: true }).click();
    await voucherPanel.getByRole("alert").filter({ hasText: "Backend chưa lọc đúng phạm vi" }).waitFor();
    assert.equal(await voucherPanel.locator("tbody tr").count(), 0);
    wrongScope = false; wrongProgram = true;
    await voucherPanel.getByRole("button", { name: "Thử lại", exact: true }).click();
    await voucherPanel.getByRole("alert").filter({ hasText: "Backend chưa lọc đúng chương trình" }).waitFor();
    wrongProgram = false;
    await detail.getByRole("tab", { name: "Tất cả voucher", exact: true }).click();
    await voucherPanel.getByRole("button", { name: "THEMMOI", exact: true }).waitFor();
    await detail.getByRole("tab", { name: "Tất cả voucher", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await detail.getByRole("tab", { name: "Hóa đơn", exact: true }).getAttribute("aria-selected"), "true");
    await detail.locator('[class*="drawerBody"]').evaluate(element => { element.scrollTop = 0; });
    await page.screenshot({ path: process.env.PHUB_PROMOTION_SCREENSHOT || ".customer-runtime/promotion-workspace-desktop.png", fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await detail.getByRole("heading", { name: "Chương trình 1", exact: true }).waitFor();
    assert.equal(await separator.isVisible(), false);
    await page.screenshot({ path: ".customer-runtime/promotion-workspace-mobile.png", fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `mobile has no page overflow: ${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('body *')].filter(element => element.getBoundingClientRect().right > innerWidth + 1 && element.getBoundingClientRect().width > 0).slice(0, 18).map(element => ({tag:element.tagName, cls:element.className, width:element.getBoundingClientRect().width, right:element.getBoundingClientRect().right}))))}`);
    const mobileWrites = writes.length;
    await page.getByRole("button", { name: "+ Thêm chương trình" }).click();
    await detail.getByLabel("Tên chương trình").fill("Nháp trên điện thoại");
    await page.getByLabel("Lọc trạng thái chương trình").scrollIntoViewIfNeeded();
    const mobileFilter = await page.getByLabel("Lọc trạng thái chương trình").boundingBox();
    await page.mouse.click(mobileFilter.x + mobileFilter.width / 2, mobileFilter.y + mobileFilter.height / 2);
    await detail.getByRole("heading", { name: "Chương trình 1", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.has("new"), false);
    await detail.getByRole("button", { name: "Thêm quy tắc", exact: true }).click();
    await detail.getByLabel("Mã giảm giá").fill("HUYMOBILE");
    await list.getByRole("columnheader", { name: "Mã chương trình", exact: true }).scrollIntoViewIfNeeded();
    const mobileListHeader = await list.getByRole("columnheader", { name: "Mã chương trình", exact: true }).boundingBox();
    await page.mouse.click(mobileListHeader.x + mobileListHeader.width / 2, mobileListHeader.y + mobileListHeader.height / 2);
    await detail.getByRole("button", { name: "THEMMOI", exact: true }).waitFor();
    assert.equal(writes.length, mobileWrites, "mobile outside cancellation does not save either form");
    empty = true;
    await page.getByRole("button", { name: "Làm mới", exact: true }).click();
    await list.getByText("Chưa có chương trình phù hợp.").waitFor();
    failList = true;
    await page.getByRole("button", { name: "Làm mới", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Không tải được danh sách thử nghiệm" }).first().waitFor();
    assert.deepEqual(errors, []);
    assert.ok(unexpected.every(path => path.startsWith("GET ")), `Unexpected writes: ${unexpected.join(", ")}`);
    console.log("PASS: scope tabs, scoped vouchers, inline CRUD, outside cancellation without click-through on desktop/mobile, retained in-flight saves, resize and mobile. All API writes used browser fixtures.");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
