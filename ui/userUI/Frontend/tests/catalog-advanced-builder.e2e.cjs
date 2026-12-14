// Public catalog fixtures only. No account, order, inventory or payment writes.
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");
const base = process.env.PHUB_USER_TEST_URL || "http://localhost:3001";
const category = { id: "COMP", name: "Linh kiện", children: [{ id: "CPU", name: "Bộ vi xử lý" }] };
const products = ["AMD Ryzen 5", "Intel Core i5", "AMD Laptop", "Intel Xeon"].map((name, index) => ({
  id: `P${index + 1}`, sku: `SKU-${index + 1}`, name, price: "2000000.00", currency: "VND",
  category: { id: "COMP", name: "Linh kiện" }, subcategory: { id: "CPU", name: "Bộ vi xử lý" }, brand: "Build",
  description: null, unit: "Cái", warranty_months: 12, images: [], specifications: [], specifications_text: null, is_active: true,
}));

// Small independent fixture interpreter for text boolean expressions. It does not import the UI helper.
function matchesQuery(query, product) {
  if (!query.trim()) return true;
  const tokens = query.match(/"(?:\\.|[^"\\])*"|[()]|[^\s()]+/g) || [];
  let index = 0;
  const peek = () => tokens[index]?.toUpperCase();
  function atom() {
    if (peek() === "NOT") { index++; const inner = atom(); return !inner; }
    if (peek() === "(") { index++; const inner = or(); assert.equal(tokens[index++], ")"); return inner; }
    const token = tokens[index++];
    assert.ok(token, "The query sent to the API must contain complete conditions");
    const price = /^(?:price|gia|giá)(>=|<=)(\d+(?:\.\d+)?)$/i.exec(token);
    if (price) return price[1] === ">=" ? Number(product.price) >= Number(price[2]) : Number(product.price) <= Number(price[2]);
    const text = token.startsWith('"') ? JSON.parse(token) : token;
    return `${product.name} ${product.sku}`.toLocaleLowerCase().includes(text.toLocaleLowerCase());
  }
  function and() { let result = atom(); while (index < tokens.length && peek() !== "OR" && peek() !== ")") { if (peek() === "AND") index++; const right = atom(); result = result && right; } return result; }
  function or() { let result = and(); while (peek() === "OR") { index++; const right = and(); result = result || right; } return result; }
  const result = or(); assert.equal(index, tokens.length, "All search tokens must be consumed"); return result;
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE || process.env.PHUB_CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(20000);
    const calls = [], writes = [], errors = [], unexpected = [];
    const output = process.env.PHUB_BUILDER_SCREENSHOT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "phub-catalog-builder-"));
    fs.mkdirSync(output, { recursive: true });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" && message.text().includes("same key")) errors.push(message.text()); });
    await page.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url()), endpoint = url.pathname;
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!endpoint.startsWith("/api/")) return route.continue();
      if (request.method() !== "GET") { writes.push(`${request.method()} ${endpoint}`); return route.fulfill({ status: 405, json: { error: { message: "This fixture forbids writes" } } }); }
      const ok = json => route.fulfill({ json });
      if (endpoint.endsWith("/auth/me") || endpoint.endsWith("/customer/me")) return route.fulfill({ status: 401, json: { error: { message: "Guest" } } });
      if (endpoint === "/api/catalog/categories") return ok({ items: [category] });
      if (endpoint === "/api/catalog/brands") return ok({ items: [{ name: "Build" }] });
      if (endpoint === "/api/catalog/facets") return ok({ specs: [], brands: [{ value: "Build", label: "Build", count: 4 }], total: 4 });
      if (endpoint === "/api/catalog/products") {
        const params = url.searchParams, q = params.get("q") || "";
        const items = products.filter(product => matchesQuery(q, product));
        calls.push({ params: new URLSearchParams(params), ids: items.map(product => product.id) });
        const current = Number(params.get("page") || 1), size = Number(params.get("page_size") || 20);
        return ok({ items: current === 1 ? items : [], pagination: { page: current, page_size: size, total: items.length, total_pages: items.length ? Math.ceil(items.length / size) : 0 } });
      }
      if (endpoint === "/api/catalog/purchase-states") return ok({ items: url.searchParams.getAll("sku").map(sku => ({ id: products.find(product => product.sku === sku)?.id || sku, sku, is_active: true, available_quantity: 10 })) });
      if (endpoint.endsWith("/availability")) { const id = endpoint.split("/").at(-2), product = products.find(product => product.id === id); return ok({ id, sku: product?.sku || id, quantity: Number(url.searchParams.get("quantity") || 1), available: true, is_active: true }); }
      unexpected.push(endpoint); return route.fulfill({ status: 404, json: { error: { message: "Unexpected fixture API" } } });
    });

    const panel = page.locator("[data-catalog-advanced-search]");
    const form = panel.getByRole("form", { name: "Tìm kiếm nâng cao sản phẩm", exact: true });
    const input = number => form.getByLabel(`Từ khóa điều kiện ${number}`, { exact: true });
    const kind = number => form.getByLabel(`Loại điều kiện ${number}`, { exact: true });
    const mode = () => form.getByLabel("Cách kết hợp điều kiện", { exact: true });
    const apply = () => form.getByRole("button", { name: "Áp dụng tìm kiếm", exact: true });
    async function open(expectBuilder = true) { await panel.waitFor(); if (!await panel.evaluate(node => node.open)) await panel.locator("summary").click(); if (expectBuilder) await form.waitFor(); }
    async function submitAndWait(test) {
      const response = page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === "/api/catalog/products" && test(url.searchParams); });
      await apply().click(); await response;
    }
    const preserved = { category_id: "COMP", subcategory_id: "CPU", brand: "Build", min_price: "1000000", max_price: "9000000", stock_status: "in-stock", sort: "price-desc" };
    const start = new URLSearchParams({ ...preserved, page: "3", page_size: "20" });
    await page.goto(`${base}/main/product?${start}`);
    await panel.locator("summary").waitFor();
    const summaryText = await panel.locator("summary").innerText();
    for (const operator of ["AND", "OR", "NOT"]) assert.ok(summaryText.includes(operator), `The collapsed builder advertises ${operator}`);
    const filterBar = page.getByLabel("Bộ lọc sản phẩm theo loại", { exact: true });
    await filterBar.getByRole("button", { name: /^Mức giá/ }).click();
    const pricePopup = filterBar.getByRole("region", { name: "Lọc Mức giá", exact: true });
    await pricePopup.getByLabel("Giá từ", { exact: true }).fill("1500000");
    await page.keyboard.press("Escape");
    preserved.min_price = "1500000";
    assert.equal(new URL(page.url()).searchParams.get("min_price"), "1000000", "The ordinary price filter is still a draft before advanced Apply");
    await open();
    await mode().selectOption("OR");
    await input(1).fill("AMD");
    await form.getByRole("button", { name: "Thêm điều kiện", exact: true }).click(); await input(2).fill("Intel");
    await form.getByRole("button", { name: "Thêm điều kiện", exact: true }).click(); await kind(3).selectOption("exclude"); await input(3).fill("Laptop");
    const beforeDraft = calls.length;
    await page.waitForTimeout(350);
    assert.equal(calls.length, beforeDraft, "Editing advanced rows does not query products before Apply");
    await panel.screenshot({ path: path.join(output, "advanced-builder-desktop.png") });
    await submitAndWait(params => params.get("q")?.includes("OR") && params.get("q")?.includes("NOT"));
    const mixed = new URL(page.url()).searchParams.get("q");
    assert.match(mixed, /OR/); assert.match(mixed, /AND NOT/);
    assert.equal(new URL(page.url()).searchParams.get("page"), "1");
    for (const [key, value] of Object.entries(preserved)) assert.equal(new URL(page.url()).searchParams.get(key), value, `${key} must survive advanced search`);
    const mixedCall = calls.findLast(call => call.params.get("q") === mixed);
    assert.equal(mixedCall.params.get("advanced"), "true"); assert.deepEqual(mixedCall.ids, ["P1", "P2", "P4"]);
    await page.locator('[aria-label="Catalog products"]').getByText("Intel Core i5", { exact: true }).waitFor();
    assert.equal(await page.locator('[aria-label="Catalog products"]').getByText("AMD Laptop", { exact: true }).count(), 0);

    await open();
    assert.equal(await mode().inputValue(), "OR"); assert.equal(await input(3).inputValue(), "Laptop"); assert.equal(await kind(3).inputValue(), "exclude");
    await form.getByRole("button", { name: "Xóa điều kiện 3", exact: true }).click();
    await submitAndWait(params => !!params.get("q")?.includes("OR") && !params.get("q")?.includes("NOT"));
    const withoutNot = new URL(page.url()).searchParams.get("q");
    await page.goBack(); await page.waitForURL(url => url.searchParams.get("q") === mixed); await open();
    assert.equal(await input(3).inputValue(), "Laptop"); assert.equal(await kind(3).inputValue(), "exclude");
    await page.goForward(); await page.waitForURL(url => url.searchParams.get("q") === withoutNot); await open();
    assert.equal(await form.getByRole("textbox").count(), 2);
    await mode().selectOption("AND"); await submitAndWait(params => !!params.get("q")?.includes("AND") && !params.get("q")?.includes("NOT"));
    assert.deepEqual(calls.at(-1).ids, [], "AND requires both phrases rather than either phrase");

    await open(); await form.getByRole("button", { name: "Xóa tìm kiếm nâng cao", exact: true }).click();
    await page.waitForURL(url => !url.searchParams.has("q")); await open();
    await kind(1).selectOption("exclude"); await input(1).fill("Laptop");
    const keyboardResponse = page.waitForResponse(response => { const url = new URL(response.url()); return url.pathname === "/api/catalog/products" && url.searchParams.get("q")?.startsWith("NOT "); });
    await input(1).press("Enter"); await keyboardResponse;
    assert.deepEqual(calls.at(-1).ids, ["P1", "P2", "P4"], "A NOT-only search still excludes matching products");
    await open();
    const beforeInvalid = calls.length, priorQuery = new URL(page.url()).searchParams.get("q");
    await input(1).fill("x".repeat(100));
    if (await apply().isEnabled()) await apply().click();
    await form.getByRole("alert").waitFor();
    assert.equal(calls.length, beforeInvalid, "Oversized expressions do not reach the API");
    assert.equal(new URL(page.url()).searchParams.get("q"), priorQuery, "Invalid edits keep the applied expression");

    const customQuery = "AMD OR (Intel AND price>=1000000)";
    await page.goto(`${base}/main/product?${new URLSearchParams({ ...preserved, q: customQuery })}`); await open(false);
    await panel.getByRole("button", { name: "Tạo bộ điều kiện mới", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("q"), customQuery, "An unsupported hand-written expression must not be rewritten on open");
    await panel.getByRole("button", { name: "Tạo bộ điều kiện mới", exact: true }).click();
    assert.equal(await input(1).inputValue(), ""); assert.equal(new URL(page.url()).searchParams.get("q"), customQuery);
    await input(1).fill("Intel"); await submitAndWait(params => params.get("q") === '"Intel"');
    await page.reload(); await open(); assert.equal(await input(1).inputValue(), "Intel", "A refreshed URL restores the visual condition");
    await page.setViewportSize({ width: 390, height: 844 }); await open();
    await input(1).fill("AMD");
    await form.getByRole("button", { name: "Thêm điều kiện", exact: true }).click(); await kind(2).selectOption("exclude"); await input(2).fill("Laptop");
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, {}, { timeout: 3000 });
    const mobileBox = await panel.boundingBox(); assert.ok(mobileBox.x >= 0 && mobileBox.x + mobileBox.width <= 391);
    await panel.screenshot({ path: path.join(output, "advanced-builder-mobile.png") });
    await submitAndWait(params => !!params.get("q")?.includes('"AMD"') && !!params.get("q")?.includes("NOT"));
    assert.equal(new URL(page.url()).searchParams.get("brand"), "Build");
    assert.deepEqual(writes, []); assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
    console.log(JSON.stringify({ passed: true, screenshots: output, coverage: ["AND", "OR with global NOT", "NOT only", "add/remove", "draft-only edits", "filters and staged price preserved", "page reset", "history", "refresh", "invalid length", "custom expression preservation", "keyboard", "mobile"] }));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
