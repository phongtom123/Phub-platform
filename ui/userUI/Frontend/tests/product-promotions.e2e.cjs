// Browser fixtures only: verifies discounted prices across Home, Catalog Grid/List,
// Mobile Catalog, Quick Preview, Header Search, Product Detail, Cart & Checkout without DB writes.
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");

const base = process.env.PHUB_USER_TEST_URL || "http://localhost:3001";
const profile = {
  customer_id: "PROMO-KH01",
  name: "Khách Khuyến Mãi",
  phone: "0901234567",
  address_line: "123 Lê Lợi",
  province: "TP. Hồ Chí Minh",
  ward: "Phường Bến Nghé",
  payment_bypass_enabled: false,
};

const discountedProduct = {
  id: "SP_SALE",
  sku: "SKU_SALE",
  name: "PC Gaming PHUB Sale Pro",
  category: { id: "L_DESKTOP", name: "Máy tính để bàn & PC Gaming" },
  subcategory: { id: "PC_GAMING", name: "PC Gaming" },
  brand: "PHUB",
  price: "10990000.00",
  currency: "VND",
  description: "PC cấu hình cao đang khuyến mãi",
  unit: "Bộ",
  warranty_months: 24,
  images: [],
  specifications: [{ label: "RAM", value: "32 GB" }],
  specifications_text: "RAM: 32 GB",
  is_active: true,
  promotion: {
    discounted_price: "10690000.00",
    discount_amount: "300000.00",
    discount_percent: 3,
    voucher_code: "GIAM300K",
    promotion_id: 1,
    promotion_name: "Ưu đãi cuối năm",
    discount_type: "SO_TIEN",
    scope: "PRODUCT",
  },
};

const regularProduct = {
  id: "SP_REGULAR",
  sku: "SKU_REGULAR",
  name: "Chuột Văn Phòng Cơ Bản",
  category: { id: "L_LINHKIEN", name: "Linh kiện máy tính" },
  subcategory: { id: "MOUSE", name: "Chuột" },
  brand: "PHUB",
  price: "250000.00",
  currency: "VND",
  description: "Sản phẩm giá niêm yết không khuyến mãi",
  unit: "Cái",
  warranty_months: 12,
  images: [],
  specifications: [],
  specifications_text: null,
  is_active: true,
  promotion: null,
};

const catalogItems = [discountedProduct, regularProduct];

function buildQuote(code) {
  const discount = code === "VIP1M" ? "1000000.00" : code === "GIAM300K" ? "300000.00" : "0.00";
  const total = code === "VIP1M" ? "9990000.00" : code === "GIAM300K" ? "10690000.00" : "10990000.00";
  return {
    currency: "VND",
    tax_application: "invoice",
    shipping_status: "not_quoted",
    voucher_code: code,
    subtotal: "10990000.00",
    discount_total: discount,
    tax_total: "0.00",
    total,
    items: [
      {
        sku: "SKU_SALE",
        category_id: "L_DESKTOP",
        warehouse_id: 1,
        name: discountedProduct.name,
        unit: discountedProduct.unit,
        quantity: 1,
        unit_price: "10990000.00",
        gross_total: "10990000.00",
        discount,
        tax_rate: "10.00",
        tax_amount: "0.00",
        line_total: total,
      },
    ],
  };
}

async function setupRoutes(page, { authenticated, vouchers }) {
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const ok = (json) => route.fulfill({ json });

    if (pathname.endsWith("/auth/me")) {
      return authenticated
        ? ok({ account_id: "TK1", username: "promo", role: "KHACH_HANG", name: profile.name, customer_id: profile.customer_id, employee_id: null, warehouse_id: null })
        : route.fulfill({ status: 401, json: { error: { code: "AUTHENTICATION_REQUIRED", message: "Guest" } } });
    }
    if (pathname.endsWith("/customer/me")) {
      return authenticated
        ? ok(profile)
        : route.fulfill({ status: 401, json: { error: { code: "AUTHENTICATION_REQUIRED", message: "Guest" } } });
    }
    if (pathname.endsWith("/customer/vouchers")) {
      return ok({ currency: "VND", items: vouchers });
    }
    if (pathname.endsWith("/customer/addresses")) {
      return ok({ items: [{ id: "00000000-0000-4000-8000-000000000001", ...profile, is_default: true }], item: null });
    }
    if (pathname.endsWith("/checkout/quote")) {
      const code = request.postDataJSON().voucher_code || null;
      return ok(buildQuote(code));
    }
    if (pathname === "/api/catalog/categories") {
      return ok({
        items: [
          { id: "L_DESKTOP", name: "Máy tính để bàn & PC Gaming", children: [{ id: "PC_GAMING", name: "PC Gaming" }] },
          { id: "L_LINHKIEN", name: "Linh kiện máy tính", children: [{ id: "MOUSE", name: "Chuột" }] },
        ],
      });
    }
    if (pathname === "/api/catalog/brands") return ok({ items: [{ name: "PHUB" }] });
    if (pathname === "/api/catalog/colors") return ok({ items: [] });
    if (pathname === "/api/catalog/banners") return ok({ items: [] });
    if (pathname === "/api/catalog/facets") return ok({ specs: [], brands: [{ value: "PHUB", label: "PHUB", count: 2 }], total: 2 });
    if (pathname === "/api/catalog/purchase-states") {
      return ok({
        items: catalogItems
          .filter((item) => url.searchParams.getAll("sku").includes(item.sku))
          .map((item) => ({ id: item.id, sku: item.sku, is_active: true, available_quantity: 10 })),
      });
    }
    if (pathname === "/api/catalog/availability") {
      const wanted = url.searchParams.getAll("sku");
      return ok({
        items: catalogItems
          .filter((item) => !wanted.length || wanted.includes(item.sku))
          .map((item) => ({ sku: item.sku, available_quantity: 10 })),
        tax_rate: "10.00",
        currency: "VND",
      });
    }
    if (pathname === "/api/catalog/products") {
      const cat = url.searchParams.getAll("category_id");
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const filtered = catalogItems.filter(
        (item) => (!cat.length || cat.includes(item.category.id))
          && (!q || item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q)),
      );
      return ok({
        items: filtered,
        pagination: { page: 1, page_size: 20, total: filtered.length, total_pages: filtered.length ? 1 : 0 },
      });
    }
    const found = catalogItems.find((item) => pathname === `/api/catalog/products/${item.id}`);
    if (found) return ok(found);
    if (pathname.endsWith("/reviews")) {
      return ok({ data: [], total: 0, average: null, stars: [1, 2, 3, 4, 5].map((stars) => ({ stars, count: 0 })), page: 1, page_size: 20 });
    }
    if (pathname.endsWith("/availability")) {
      return ok({ id: "SP_SALE", sku: "SKU_SALE", quantity: 1, available: true, is_active: true });
    }
    return ok({ items: [] });
  });
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PHUB_CHROMIUM_PATH || undefined,
    channel: process.env.PHUB_CHROMIUM_PATH ? undefined : (process.env.PHUB_CHROMIUM_CHANNEL || "chrome"),
    args: ["--disable-features=LocalNetworkAccessChecks"],
  });

  try {
    // 1. Guest flow: Home, Catalog Grid, Catalog List, Quick Preview, Header Search, Mobile Catalog
    const guestContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await guestContext.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await setupRoutes(page, { authenticated: false, vouchers: [] });

    // Home page
    await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
    const homeSaleCard = page.locator("article").filter({ hasText: discountedProduct.name }).first();
    await homeSaleCard.waitFor();
    const homeSaleText = await homeSaleCard.innerText();
    assert.match(homeSaleText, /10\.690\.000/, "Home card shows discounted price");
    assert.match(homeSaleText, /10\.990\.000/, "Home card shows original price");
    assert.match(homeSaleText, /-3%/, "Home card shows discount percentage");
    const saleColor = await homeSaleCard.locator("strong").first().evaluate((el) => getComputedStyle(el).color);
    assert.equal(saleColor, "rgb(215, 0, 24)", "Discounted price renders in bold red #d70018");
    assert.equal(await homeSaleCard.locator("del").count(), 1, "Original price uses <del>");

    const homeRegularCard = page.locator("article").filter({ hasText: regularProduct.name }).first();
    await homeRegularCard.waitFor();
    assert.equal(await homeRegularCard.locator("del").count(), 0, "Regular product has no strikethrough price");
    assert.doesNotMatch(await homeRegularCard.innerText(), /-\d+%/, "Regular product has no percent badge");

    // Catalog Grid
    await page.goto(`${base}/main/product`, { waitUntil: "domcontentloaded" });
    const gridSaleCard = page.locator("article").filter({ hasText: discountedProduct.name }).first();
    await gridSaleCard.waitFor();
    assert.match(await gridSaleCard.innerText(), /10\.690\.000[\s\S]*10\.990\.000[\s\S]*-3%/);

    // Header Search Suggestions (single keyword triggers live suggestions dropdown)
    const searchInput = page.getByRole("searchbox", { name: /Tìm kiếm/i }).first();
    await searchInput.click();
    await searchInput.fill("PHUB");
    const suggestionRegion = page.getByRole("region", { name: "Sản phẩm đề xuất" });
    await suggestionRegion.waitFor();
    const suggestionText = await suggestionRegion.innerText();
    assert.match(suggestionText, /10\.690\.000/, "Search suggestion shows discounted price");
    assert.match(suggestionText, /10\.990\.000/, "Search suggestion shows original price");
    assert.match(suggestionText, /-3%/, "Search suggestion shows -3%");
    await searchInput.press("Escape");

    // Catalog List View + Quick Preview
    await page.goto(`${base}/main/product?view=list`, { waitUntil: "domcontentloaded" });
    const listSaleCard = page.locator("article").filter({ hasText: discountedProduct.name }).first();
    await listSaleCard.waitFor();
    assert.match(await listSaleCard.innerText(), /10\.690\.000[\s\S]*10\.990\.000[\s\S]*-3%/);
    await listSaleCard.getByRole("button", { name: `Ask about ${discountedProduct.name}` }).click();
    const previewDialog = page.locator("dialog[open]");
    await previewDialog.waitFor();
    assert.match(await previewDialog.innerText(), /10\.690\.000[\s\S]*10\.990\.000[\s\S]*-3%/);
    await previewDialog.getByRole("button", { name: /Đóng/i }).click();

    await page.screenshot({ path: path.join(os.tmpdir(), "phub-promotions-catalog-desktop.png"), fullPage: false });

    // Mobile Catalog (390x844)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/main/product`, { waitUntil: "domcontentloaded" });
    const mobileCard = page.locator("article").filter({ hasText: discountedProduct.name }).first();
    await mobileCard.waitFor();
    assert.match(await mobileCard.innerText(), /10\.690\.000[\s\S]*10\.990\.000[\s\S]*-3%/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Mobile catalog has no horizontal overflow");
    await page.screenshot({ path: path.join(os.tmpdir(), "phub-promotions-catalog-mobile.png"), fullPage: false });

    // Optional SSR Product Detail verification (desktop + mobile) when fixture backend serves SP_SALE
    if (process.env.PHUB_VERIFY_DETAIL_SSR === "1") {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${base}/main/product/SP_SALE`, { waitUntil: "domcontentloaded" });
      await page.locator("article").first().getByText("Ưu đãi cuối năm · Mã GIAM300K", { exact: true }).waitFor();
      const detailText = await page.locator("article").first().innerText();
      assert.match(detailText, /10\.690\.000[\s\S]*10\.990\.000[\s\S]*-3%/, "Desktop detail shows discounted price, strikethrough original price and -3%");
      await page.screenshot({ path: path.join(os.tmpdir(), "phub-promotions-detail-desktop.png"), fullPage: false });

      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("article").first().getByText("Ưu đãi cuối năm · Mã GIAM300K", { exact: true }).waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Mobile detail has no horizontal overflow");
      await page.screenshot({ path: path.join(os.tmpdir(), "phub-promotions-detail-mobile.png"), fullPage: false });
    }

    assert.deepEqual(errors, []);
    await guestContext.close();

    // 2. Authenticated flow: VIP override, exhausted public code, Cart auto-apply + remove + Checkout
    const authContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const authPage = await authContext.newPage();
    const authErrors = [];
    authPage.on("pageerror", (err) => authErrors.push(err.message));
    await authPage.addInitScript(() => {
      localStorage.setItem("phub-cart-v1:PROMO-KH01", JSON.stringify([{ product_id: "SP_SALE", sku: "SKU_SALE", quantity: 1, selected: true }]));
    });
    await setupRoutes(authPage, {
      authenticated: true,
      vouchers: [
        {
          code: "GIAM300K",
          product_skus: ["SKU_SALE"],
          category_id: null,
          audience_label: null,
          discount_type: "SO_TIEN",
          discount_value: "300000.00",
          minimum_order: "0.00",
          maximum_discount: null,
          starts_at: "2026-12-01T00:00:00+07:00",
          expires_at: "2026-12-31T23:59:59+07:00",
          unavailable_reason: null,
        },
        {
          code: "VIP1M",
          product_skus: null,
          category_id: "L_DESKTOP",
          audience_label: "Ưu đãi theo hạng khách hàng",
          discount_type: "SO_TIEN",
          discount_value: "1000000.00",
          minimum_order: "0.00",
          maximum_discount: null,
          starts_at: "2026-12-01T00:00:00+07:00",
          expires_at: "2026-12-31T23:59:59+07:00",
          unavailable_reason: null,
        },
      ],
    });

    // On Catalog, logged-in VIP customer sees VIP1M (9.990.000, -9%) instead of public 300K
    await authPage.goto(`${base}/main/product`, { waitUntil: "domcontentloaded" });
    const vipCard = authPage.locator("article").filter({ hasText: discountedProduct.name }).first();
    await vipCard.waitFor();
    await authPage.waitForFunction(() => document.body.innerText.includes("9.990.000"));
    assert.match(await vipCard.innerText(), /9\.990\.000[\s\S]*10\.990\.000[\s\S]*-9%/, "Authenticated VIP sees stronger tier discount on card");

    // On Cart, best voucher VIP1M is auto-applied so checkout matches product card price; customer can remove it
    await authPage.goto(`${base}/cart`, { waitUntil: "domcontentloaded" });
    await authPage.getByText("✓ Tự động áp dụng ưu đãi tốt nhất: VIP1M", { exact: true }).waitFor();
    assert.match(await authPage.locator("aside").innerText(), /1\.000\.000/, "Cart summary shows auto-applied 1,000,000 discount");
    await authPage.getByRole("button", { name: "Bỏ mã", exact: true }).click();
    await authPage.getByText("✓ Tự động áp dụng ưu đãi tốt nhất: VIP1M").waitFor({ state: "detached" });
    assert.equal(await authPage.getByText(/Giảm giá voucher/).count(), 0, "Removing auto voucher stays removed without re-applying");

    // Re-pick GIAM300K via VoucherPicker right in Cart and verify Checkout preserves it
    const cartPicker = authPage.getByRole("region", { name: "Chọn mã giảm giá" });
    await cartPicker.getByRole("button", { name: "Chọn mã GIAM300K", exact: true }).click();
    await authPage.getByText("✓ Đã áp dụng GIAM300K", { exact: true }).waitFor();
    await authPage.getByRole("button", { name: /Tiến hành đặt hàng/ }).click();
    await authPage.waitForURL("**/checkout");
    await authPage.getByText("✓ Đã áp dụng mã: GIAM300K", { exact: true }).waitFor();
    assert.match(await authPage.locator("aside").innerText(), /11\.759\.000/, "Checkout total = (10,990,000 - 300,000) * 1.1 VAT, no double discount");

    assert.deepEqual(authErrors, []);
    await authContext.close();

    // 3. Exhausted customer-limit hides public discount for that customer
    const exhaustedContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const exhaustedPage = await exhaustedContext.newPage();
    await setupRoutes(exhaustedPage, {
      authenticated: true,
      vouchers: [
        {
          code: "GIAM300K",
          product_skus: ["SKU_SALE"],
          category_id: null,
          audience_label: null,
          discount_type: "SO_TIEN",
          discount_value: "300000.00",
          minimum_order: "0.00",
          maximum_discount: null,
          starts_at: "2026-12-01T00:00:00+07:00",
          expires_at: "2026-12-31T23:59:59+07:00",
          unavailable_reason: "CUSTOMER_LIMIT_REACHED",
        },
      ],
    });
    await exhaustedPage.goto(`${base}/main/product`, { waitUntil: "domcontentloaded" });
    const exhaustedCard = exhaustedPage.locator("article").filter({ hasText: discountedProduct.name }).first();
    await exhaustedCard.waitFor();
    await exhaustedPage.waitForFunction(() => {
      const card = [...document.querySelectorAll("article")].find((node) => node.textContent.includes("PC Gaming PHUB Sale Pro"));
      return card && card.querySelectorAll("del").length === 0;
    });
    assert.doesNotMatch(await exhaustedCard.innerText(), /-3%/, "Exhausted public voucher is hidden for that customer");
    await exhaustedContext.close();

    console.log("PASS: discounted prices render cleanly across Home, Catalog Grid/List, Mobile, Quick Preview, Search Suggestions, VIP override, exhausted limit hide, Cart auto-apply & Checkout");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
