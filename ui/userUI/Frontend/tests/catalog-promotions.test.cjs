const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(relPath, deps = {}) {
  const source = fs.readFileSync(path.join(__dirname, "../src", relPath), "utf8");
  const scope = { exports: {}, require: (id) => deps[id] };
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(compiled, scope);
  return scope.exports;
}

const money = loadTs("lib/shopping/money.ts");
const voucher = loadTs("lib/shopping/voucher.ts", { "./money": money });
const promotions = loadTs("lib/catalog/promotions.ts", {
  "@/lib/shopping/money": money,
  "@/lib/shopping/voucher": voucher,
});

const { resolveProductPrice, bestVoucherForCart } = promotions;

function sampleVoucher(overrides = {}) {
  return {
    code: "SALE10",
    category_id: null,
    product_skus: null,
    audience_label: null,
    discount_type: "PHAN_TRAM",
    discount_value: "10.00",
    minimum_order: "0.00",
    maximum_discount: null,
    starts_at: "2026-12-01T00:00:00+07:00",
    expires_at: "2026-12-31T23:59:59+07:00",
    unavailable_reason: null,
    ...overrides,
  };
}

test("guest preserves backend public promotion display", () => {
  const publicPromo = {
    discountedPrice: "10690000.00",
    discountAmount: "300000.00",
    discountPercent: 3,
    voucherCode: "SALE300K",
    promotionId: 1,
    promotionName: "Giảm cuối năm",
    discountType: "SO_TIEN",
    scope: "PRODUCT",
  };
  const resolved = resolveProductPrice(
    { sku: "SKU1", categoryId: "L_DESKTOP", listedPrice: "10990000.00", amount: 10690000, originalAmount: 10990000, discountPercent: 3, promotion: publicPromo },
    null,
  );
  assert.equal(resolved.amount, 10690000);
  assert.equal(resolved.originalAmount, 10990000);
  assert.equal(resolved.discountPercent, 3);
  assert.equal(resolved.promotion.voucherCode, "SALE300K");
});

test("authenticated personal/tier voucher overrides smaller public discount and preserves best single rule", () => {
  const publicPromo = {
    discountedPrice: "9500000.00",
    discountAmount: "500000.00",
    discountPercent: 5,
    voucherCode: "PUBLIC5",
    promotionId: 1,
    promotionName: "Giảm chung",
    discountType: "PHAN_TRAM",
    scope: "ALL",
  };
  const vouchers = [
    sampleVoucher({ code: "PUBLIC5", discount_value: "5.00" }),
    sampleVoucher({ code: "VIP20", discount_value: "20.00", maximum_discount: "1500000.00", audience_label: "Ưu đãi theo hạng khách hàng" }),
    sampleVoucher({ code: "OTHER_SKU", product_skus: ["OTHER"], discount_type: "SO_TIEN", discount_value: "5000000.00" }),
  ];
  const resolved = resolveProductPrice(
    { sku: "SKU1", categoryId: "L_DESKTOP", listedPrice: "10000000.00", amount: 9500000, originalAmount: 10000000, discountPercent: 5, promotion: publicPromo },
    vouchers,
  );
  assert.equal(resolved.amount, 8500000);
  assert.equal(resolved.originalAmount, 10000000);
  assert.equal(resolved.discountPercent, 15);
  assert.equal(resolved.promotion.voucherCode, "VIP20");
  assert.equal(resolved.promotion.audienceLabel, "Ưu đãi theo hạng khách hàng");
});

test("exhausted customer-limit public voucher is hidden for that customer and falls back cleanly", () => {
  const publicPromo = {
    discountedPrice: "9000000.00",
    discountAmount: "1000000.00",
    discountPercent: 10,
    voucherCode: "ONCE10",
    promotionId: 1,
    promotionName: "1 lượt mỗi khách",
    discountType: "PHAN_TRAM",
    scope: "ALL",
  };
  const exhaustedOnly = resolveProductPrice(
    { sku: "SKU1", categoryId: "L_DESKTOP", listedPrice: "10000000.00", amount: 9000000, originalAmount: 10000000, discountPercent: 10, promotion: publicPromo },
    [sampleVoucher({ code: "ONCE10", unavailable_reason: "CUSTOMER_LIMIT_REACHED" })],
  );
  assert.equal(exhaustedOnly.amount, 10000000);
  assert.equal(exhaustedOnly.originalAmount, undefined);
  assert.equal(exhaustedOnly.promotion, null);

  const withFallback = resolveProductPrice(
    { sku: "SKU1", categoryId: "L_DESKTOP", listedPrice: "10000000.00", amount: 9000000, originalAmount: 10000000, discountPercent: 10, promotion: publicPromo },
    [
      sampleVoucher({ code: "ONCE10", unavailable_reason: "CUSTOMER_LIMIT_REACHED" }),
      sampleVoucher({ code: "FALLBACK2", discount_value: "2.00" }),
    ],
  );
  assert.equal(withFallback.amount, 9800000);
  assert.equal(withFallback.originalAmount, 10000000);
  assert.equal(withFallback.discountPercent, 2);
  assert.equal(withFallback.promotion.voucherCode, "FALLBACK2");
});

test("tiny non-zero discount clamps percent to 1% and never shows 0%", () => {
  const resolved = resolveProductPrice(
    { sku: "SKU1", categoryId: "L_DESKTOP", listedPrice: "10000000.00", amount: 10000000 },
    [sampleVoucher({ code: "TINY", discount_type: "SO_TIEN", discount_value: "10000.00" })],
  );
  assert.equal(resolved.amount, 9990000);
  assert.equal(resolved.originalAmount, 10000000);
  assert.equal(resolved.discountPercent, 1);
});

test("bestVoucherForCart ranks eligible vouchers accurately across SKU, category, whole-order and exclusions", () => {
  const lines = [
    { sku: "SKU_PART", category_id: "L_LINHKIEN", unit_price: "2000000.00", quantity: 1, unavailable: false },
    { sku: "SKU_PC", category_id: "L_DESKTOP", unit_price: "10000000.00", quantity: 1, unavailable: false },
  ];
  const vouchers = [
    sampleVoucher({ code: "EXPIRED90", discount_value: "90.00", unavailable_reason: "EXPIRED" }),
    sampleVoucher({ code: "PART20", category_id: "L_LINHKIEN", discount_value: "20.00" }), // 400,000
    sampleVoucher({ code: "PC10", category_id: "L_DESKTOP", discount_value: "10.00", maximum_discount: "800000.00" }), // 800,000
    sampleVoucher({ code: "ALL5", discount_value: "5.00" }), // 600,000
    sampleVoucher({ code: "HIGH_MIN", discount_type: "SO_TIEN", discount_value: "2000000.00", minimum_order: "20000000.00" }),
  ];

  assert.equal(bestVoucherForCart(vouchers, lines), "PC10");
  assert.equal(bestVoucherForCart(vouchers, lines, new Set(["PC10"])), "ALL5");
  assert.equal(bestVoucherForCart(vouchers, lines, new Set(["PC10", "ALL5", "PART20"])), null);
});
