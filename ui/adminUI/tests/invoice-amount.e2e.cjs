// Real browser, fixture APIs only. Never writes to Supabase.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PHUB_ADMIN_URL || 'http://127.0.0.1:3000';

function report(params) {
  const panel = params.get('period') === 'month';
  const empty = !panel || params.get('start') === '2026-10-01';
  const doubled = params.get('start') === '2026-11-03';
  const amount = empty ? '0.00' : doubled ? '2200000.00' : '1100000.00';
  return {
    range: { start: params.get('start'), end: params.get('end'), period_type: params.get('period') },
    product_summary: { total_products: 0, active_products: 0, paused_products: 0, hidden_products: 0,
      total_categories: 0, physical_units: 0, held_units: 0, available_units: 0, out_of_stock_products: 0,
      low_stock_products: 0, low_stock_threshold: 5, inventory_value: '0.00' },
    invoice_summary: { total_invoices: empty ? 0 : 2, valid_invoices: empty ? 0 : 1, cancelled_invoices: empty ? 0 : 1,
      total_amount: amount, pre_tax_amount: empty ? '0.00' : doubled ? '2000000.00' : '1000000.00',
      tax_amount: empty ? '0.00' : doubled ? '200000.00' : '100000.00', discount_amount: '0.00',
      avg_invoice_value: amount, collected_amount: empty ? '0.00' : '220000.00',
      outstanding_amount: empty ? '0.00' : doubled ? '1980000.00' : '880000.00',
      paid_invoices: 0, partial_invoices: empty ? 0 : 1, unpaid_invoices: 0, items_sold: empty ? 0 : 1 },
    invoice_status: [], payment_methods: [], sales_channels: [], invoice_sources: [],
    timeline: panel ? [{ period: params.get('start').slice(0, 7), label: `Tháng ${Number(params.get('start').slice(5, 7))}/${params.get('start').slice(0, 4)}`,
      invoice_count: empty ? 0 : 1, items_sold: empty ? 0 : 1, total: amount,
      pre_tax: empty ? '0.00' : doubled ? '2000000.00' : '1000000.00',
      tax: empty ? '0.00' : doubled ? '200000.00' : '100000.00', collected: empty ? '0.00' : '220000.00' }] : [],
    categories: [], top_products: [], slow_products: [], low_stock_products: [], price_ranges: [], top_brands: [],
  };
}

(async () => {
  const browser = await chromium.launch({ headless: true,
    ...(process.env.PHUB_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE } : {}) });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, timezoneId: 'America/Los_Angeles' });
    page.setDefaultTimeout(15000);
    await page.clock.setFixedTime(new Date('2026-12-13T05:00:00Z'));
    const requests = [], errors = [];
    let fail = false, holdOld = false, releaseOld;
    const oldResponse = new Promise(resolve => { releaseOld = resolve; });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/backend/**', async route => {
      assert.equal(route.request().method(), 'GET', 'Fixture test forbids writes');
      const url = new URL(route.request().url()), endpoint = url.pathname.replace('/api/backend/', ''), params = url.searchParams;
      if (endpoint === 'auth/me') return route.fulfill({ json: { account_id: 'A', username: 'admin', role: 'ADMIN', name: 'Admin Fixture', employee_id: 'NV1', warehouse_id: null, customer_id: null } });
      if (endpoint === 'data/resources') return route.fulfill({ json: [] });
      if (endpoint === 'crm/analytics/financial-overview') return route.fulfill({ json: {
        start: params.get('start'), end: params.get('end'), current_year: 2026,
        totals: { total_income: '0.00', invoiced_sales: '0.00', product_sales: '0.00', total_expense: '0.00', net_amount: '0.00', invoice_count: 0, receipt_count: 0 },
        yearly: [], by_employee: [], by_customer: [],
      } });
      if (endpoint === 'crm/analytics/product-invoice-insights') {
        requests.push(Object.fromEntries(params));
        if (params.get('period') === 'month' && fail) return route.fulfill({ status: 503, json: { detail: 'Không thể tính tổng hóa đơn lúc này.' } });
        if (params.get('period') === 'month' && params.get('start') === '2026-09-01' && holdOld) await oldResponse;
        return route.fulfill({ json: report(params) }).catch(() => {});
      }
      return route.fulfill({ json: { data: [], total: 0 } });
    });

    await page.goto(base + '/product-insights', { waitUntil: 'domcontentloaded' });
    const overview = page.getByRole('region', { name: 'Bảng tổng hợp thu chi và bán hàng nhiều năm', exact: true });
    await overview.getByRole('tab', { name: 'Thu − Chi nhiều năm' }).waitFor();
    await overview.locator('[aria-label="Chỉ số tổng hợp nhiều năm"]').waitFor();
    assert.equal(await overview.getByRole('tab').first().getAttribute('aria-selected'), 'true');
    assert.match(await overview.getByRole('tab').last().innerText(), /Theo khoảng ngày/);
    assert.equal(requests.some(request => request.period === 'month'), false, 'Inactive date tab must not add a heavy analytics request on initial load');
    await overview.getByRole('tab', { name: 'Theo khoảng ngày', exact: true }).click();
    const panel = overview.getByRole('tabpanel', { name: 'Theo khoảng ngày', exact: true });
    const start = panel.getByLabel('Từ ngày', { exact: true });
    const end = panel.getByLabel('Đến ngày', { exact: true });
    const total = panel.getByRole('group', { name: 'Tổng tiền hóa đơn (sau thuế)', exact: true }).locator('strong');
    const invoiceCount = panel.getByRole('group', { name: 'Hóa đơn hợp lệ', exact: true }).locator('strong');
    const panelRequests = () => requests.filter(request => request.period === 'month');
    const waitTotal = async expected => {
      await panel.getByText(expected, { exact: true }).first().waitFor();
    };
    const fillRange = async (first, last) => {
      await start.fill(first);
      await page.keyboard.press('Escape');
      await end.fill(last);
      await page.keyboard.press('Escape');
    };
    const selectRange = async (first, last) => {
      const requested = page.waitForRequest(request => {
        const url = new URL(request.url());
        return url.pathname.endsWith('/product-invoice-insights') && url.searchParams.get('period') === 'month'
          && url.searchParams.get('start') === first && url.searchParams.get('end') === last;
      });
      await fillRange(first, last);
      await requested;
    };

    await waitTotal('1.100.000 đ');
    assert.equal(await panel.getByRole('button', { name: 'Thống kê', exact: true }).count(), 0, 'No manual statistics button');
    assert.equal(await start.inputValue(), '2026-01-01');
    assert.equal(await end.inputValue(), '2026-12-13');
    assert.equal(await start.getAttribute('max'), '2026-12-13');
    assert.equal(await end.getAttribute('max'), '2026-12-13');
    assert.equal(await invoiceCount.innerText(), '1', 'Show valid count, excluding cancelled invoice');
    assert.equal(await panel.getByRole('group', { name: 'Tiền đã thu', exact: true }).locator('strong').innerText(), '220.000 đ');
    assert.equal(await panel.getByRole('group', { name: 'Tiền còn phải thu', exact: true }).locator('strong').innerText(), '880.000 đ');
    assert.deepEqual(await panel.getByRole('table').locator('thead th').allTextContents(), ['Thời gian', 'Hóa đơn', 'Trước thuế', 'Thuế', 'Tổng sau thuế']);
    assert.equal(await overview.getByRole('tab').count(), 5, 'Date range is part of the existing report tabs');
    await panel.getByRole('img', { name: 'Tổng tiền hóa đơn theo tháng trong khoảng ngày đã chọn' }).waitFor();

    const beforeDraft = panelRequests().length;
    const automaticRequest = page.waitForRequest(request => request.url().includes('product-invoice-insights')
      && request.url().includes('period=month') && request.url().includes('start=2026-11-01') && request.url().includes('end=2026-11-02'));
    await start.fill('2026-11-01');
    assert.equal(await end.evaluate(input => document.activeElement === input), true, 'Start selection moves focus to end date');
    await page.keyboard.press('Escape');
    await end.fill('2026-11-02');
    await page.keyboard.press('Escape');
    await automaticRequest;
    await waitTotal('1.100.000 đ');
    assert.ok(panelRequests().length > beforeDraft, 'Selecting valid dates automatically queries');
    assert.deepEqual(panelRequests().at(-1), { period: 'month', start: '2026-11-01', end: '2026-11-02' });
    assert.match(await panel.innerText(), /Từ 01\/11\/2026 đến 02\/11\/2026/);
    assert.equal(await page.getByRole('group', { name: 'Bộ lọc thời gian', exact: true }).getByLabel('Chọn năm').inputValue(), '2026');

    const downloadPromise = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Xuất Excel', exact: true }).click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'hoa-don-2026-11-01-2026-11-02.xlsx');
    const Excel = require('exceljs');
    const workbook = new Excel.Workbook();
    await workbook.xlsx.readFile(await download.path());
    const pdfDownloadPromise = page.waitForEvent('download', { timeout: 60000 });
    await panel.getByRole('button', { name: 'Tải PDF', exact: true }).click();
    const pdfDownload = await pdfDownloadPromise;
    assert.ok(pdfDownload.suggestedFilename().endsWith('.pdf'));
    assert.equal(fs.readFileSync(await pdfDownload.path()).subarray(0, 5).toString(), '%PDF-');
    const sheet = workbook.worksheets[0];
    assert.equal(sheet.getCell('A' + sheet.rowCount).text, 'Tổng');
    assert.equal(sheet.getCell('B' + sheet.rowCount).value, 1);
    assert.equal(sheet.getCell('C' + sheet.rowCount).value, 1000000);
    assert.equal(sheet.getCell('D' + sheet.rowCount).value, 100000);
    assert.equal(sheet.getCell('E' + sheet.rowCount).value, 1100000, 'Export keeps full amount rather than compact display');

    for (const name of ['Thu − Chi nhiều năm', 'Tiền bán SP theo quý', 'Theo nhân viên', 'Theo khách hàng']) {
      const tab = overview.getByRole('tab', { name });
      await tab.click();
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      assert.equal(await panel.isVisible(), false);
    }
    const reopened = page.waitForRequest(request => request.url().includes('product-invoice-insights')
      && request.url().includes('period=month') && request.url().includes('start=2026-11-01'));
    await overview.getByRole('tab', { name: 'Theo khoảng ngày', exact: true }).click();
    await reopened;
    await waitTotal('1.100.000 đ');
    assert.equal(await start.inputValue(), '2026-11-01', 'Switching tabs preserves the selected range');
    assert.equal(await end.inputValue(), '2026-11-02');

    const yearFilter = page.getByRole('group', { name: 'Bộ lọc thời gian', exact: true }).getByLabel('Chọn năm');
    const beforeYearChange = panelRequests().length;
    await yearFilter.selectOption('2025');
    await page.getByRole('heading', { name: 'Top 10 sản phẩm theo quý · năm 2025', exact: true }).waitFor();
    assert.equal(await start.inputValue(), '2026-11-01');
    assert.equal(await end.inputValue(), '2026-11-02');
    assert.equal(panelRequests().length, beforeYearChange, 'Other report filters do not change the custom invoice range');
    await yearFilter.selectOption('2026');

    const refreshRequest = page.waitForRequest(request => request.url().includes('product-invoice-insights') && request.url().includes('start=2026-11-01'));
    await page.getByRole('button', { name: 'Làm mới', exact: true }).click();
    await refreshRequest;
    await waitTotal('1.100.000 đ');
    assert.equal(await start.inputValue(), '2026-11-01', 'Global refresh preserves custom dates');

    await panel.getByRole('button', { name: 'Xóa ngày bắt đầu', exact: true }).click();
    await panel.getByRole('button', { name: 'Xóa ngày kết thúc', exact: true }).click();
    const beforeInvalid = panelRequests().length;
    assert.match(await panel.getByRole('alert').innerText(), /đầy đủ ngày hợp lệ/);
    await fillRange('2026-11-10', '2026-11-01');
    assert.match(await panel.getByRole('alert').innerText(), /Ngày bắt đầu/);
    await fillRange('2026-12-14', '2026-12-14');
    assert.match(await panel.getByRole('alert').innerText(), /tương lai/);
    await page.waitForTimeout(550);
    assert.equal(panelRequests().length, beforeInvalid, 'Invalid dates must not reach API');

    holdOld = true;
    const oldRequest = page.waitForRequest(request => request.url().includes('product-invoice-insights') && request.url().includes('start=2026-09-01'));
    await fillRange('2026-09-01', '2026-09-02');
    await oldRequest;
    assert.equal(await panel.getByRole('table').count(), 0, 'Previous totals are hidden while a new range is loading');
    assert.equal(await total.innerText(), '—', 'Summary cards must also hide old totals while loading');
    await selectRange('2026-11-03', '2026-11-04');
    await waitTotal('2.200.000 đ');
    releaseOld();
    await page.waitForTimeout(250);
    assert.equal(await total.innerText(), '2.200.000 đ', 'Late response cannot overwrite latest date range');

    await selectRange('2026-10-01', '2026-10-01');
    await waitTotal('0 đ');
    assert.equal(await invoiceCount.innerText(), '0');

    fail = true;
    await selectRange('2026-11-05', '2026-11-06');
    await panel.getByRole('alert').waitFor();
    assert.match(await panel.getByRole('alert').innerText(), /Không thể tính tổng/);
    assert.equal(await panel.getByRole('table').count(), 0, 'Failure hides old successful totals');
    fail = false;
    await panel.getByRole('button', { name: 'Thử lại', exact: true }).click();
    await waitTotal('1.100.000 đ');

    if (process.env.PHUB_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.PHUB_SCREENSHOT_DIR, { recursive: true });
      await overview.screenshot({ path: path.join(process.env.PHUB_SCREENSHOT_DIR, 'invoice-amount-desktop.png'), style: '.topbar, nextjs-portal { visibility: hidden !important; }' });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await panel.scrollIntoViewIfNeeded();
    assert.equal(await overview.evaluate(element => element.scrollWidth <= element.clientWidth), true, 'No horizontal scrolling in the integrated report');
    if (process.env.PHUB_SCREENSHOT_DIR) await overview.screenshot({ path: path.join(process.env.PHUB_SCREENSHOT_DIR, 'invoice-amount-mobile.png'), style: '.topbar, nextjs-portal { visibility: hidden !important; }' });
    assert.deepEqual(errors, []);
    console.log('invoice-amount e2e: passed (automatic date updates, invalid dates blocked, integrated tabs, Excel, stale response, retry, refresh, mobile)');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
