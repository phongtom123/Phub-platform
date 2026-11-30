// Mocked staff API only: no hosted voucher, customer, order or payment writes.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PHUB_STAFF_TEST_URL || 'http://localhost:3103';
const col = (name, extra = {}) => ({ name, type: 'varchar', required: false, generated: false, immutable: false, system: false, default: null, choices: null, ...extra });
const row = { ma_voucher: 1, ma_ctkm: 7, ma_code: 'PRIVATE10', loai_giam: 'PHAN_TRAM', gia_tri_giam: '10.00', giam_toi_da: null,
  gia_tri_don_toi_thieu: '0.00', gioi_han_tong_luot: null, gioi_han_moi_khach: 1, trang_thai: 'HOAT_DONG',
  ma_loai_sp_ap_dung: null, pham_vi_san_pham: 'THEO_LOAI', doi_tuong_ap_dung: 'TAT_CA', so_thang_xet_hang: null };
const meta = [
  { name: 'vouchers', title: 'Voucher', keys: ['ma_voucher'], writable: true, columns: Object.keys(row).map(name => col(name, { ...(name.startsWith('ma_') && ['ma_voucher', 'ma_ctkm'].includes(name) ? { type: 'int' } : {}), generated: name === 'ma_voucher' })) },
  { name: 'promotions', title: 'Khuyến mãi', keys: ['ma_ctkm'], writable: true, columns: [col('ma_ctkm', { type: 'int' }), col('ten_chuong_trinh')] },
  { name: 'customer-tiers', title: 'Hạng khách', keys: ['ma_hang'], writable: true, columns: [col('ma_hang'), col('ten_hang'), col('chi_tieu_toi_thieu', { type: 'decimal(18,2)' })] },
];
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_PATH || undefined,
    args: ['--disable-features=LocalNetworkAccessChecks', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] });
  try {
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport }), errors = [], writes = [];
      page.on('pageerror', error => errors.push(error.message));
      let saved = { voucher: { ...row }, product_skus: [], customer_ids: [], tier_ids: [] }, fail = true;
      await page.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url()), pathname = url.pathname;
        const reply = json => route.fulfill({ json });
        if (pathname.endsWith('/auth/me')) return reply({ account_id: 'STAFF', username: 'staff', role: 'NHAN_VIEN', name: 'Staff', employee_id: 'NV', warehouse_id: 1 });
        if (pathname.endsWith('/data/resources')) return reply(meta);
        if (pathname.includes('/staff/promotions/rules')) {
          if (request.method() === 'GET') return reply(saved);
          writes.push({ method: request.method(), payload: request.postDataJSON() });
          if (fail) { fail = false; return route.fulfill({ status: 422, json: { detail: 'Không tìm thấy khách được chỉ định.' } }); }
          saved = { ...request.postDataJSON(), voucher: { ...request.postDataJSON().voucher, ma_voucher: 1 } };
          return reply(saved);
        }
        if (pathname.endsWith('/data/vouchers')) return reply({ data: [saved.voucher], total: 1, page: 1, page_size: 20 });
        const lists = {
          promotions: [{ ma_ctkm: 7, ten_chuong_trinh: 'Cuối năm' }],
          products: [{ ma_sp: 'P1', sku: 'S1', ten_sp: 'Linh kiện A' }, { ma_sp: 'P2', sku: 'S2', ten_sp: 'Linh kiện B' }],
          customers: [{ ma_kh: 'KH1', ten_kh: 'Nguyễn Văn A' }],
          'customer-tiers': [{ ma_hang: 'VIP', ten_hang: 'Khách VIP', chi_tieu_toi_thieu: '20000000.00', trang_thai: 1 }],
        };
        const resource = pathname.split('/').at(-1);
        return reply({ data: lists[resource] || [], total: lists[resource]?.length || 0, page: 1, page_size: 50,
          ...(url.searchParams.has('filters') ? { filters: JSON.parse(url.searchParams.get('filters')) } : {}) });
      });
      await page.goto(base + '/data/vouchers?new=1&filters=' + encodeURIComponent(JSON.stringify({ ma_ctkm: 7 })), { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Lưu quy tắc', exact: true }).waitFor();
      assert.equal(await page.getByRole('combobox', { name: 'Chọn chương trình', exact: true }).inputValue(), '7');
      await page.getByLabel('Mã giảm giá *', { exact: true }).fill('PRIVATE10');
      await page.getByLabel('Phạm vi áp dụng', { exact: true }).selectOption('SAN_PHAM');
      await page.getByRole('button', { name: 'Tìm và chọn sản phẩm', exact: true }).click();
      await page.getByRole('dialog', { name: 'Tìm và chọn sản phẩm', exact: true }).getByRole('button', { name: 'Chọn Linh kiện A (S1)', exact: true }).click();
      await page.getByLabel('Tiền hàng phù hợp tối thiểu (đ)', { exact: true }).fill('3000000.00');
      await page.getByLabel('Áp dụng cho', { exact: true }).selectOption('CA_NHAN');
      await page.getByRole('button', { name: 'Tìm và chọn khách hàng', exact: true }).click();
      await page.getByRole('dialog', { name: 'Tìm và chọn khách hàng', exact: true }).getByRole('button', { name: 'Chọn Nguyễn Văn A (KH1)', exact: true }).click();
      await page.getByRole('button', { name: 'Lưu quy tắc', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'Không tìm thấy khách được chỉ định.' }).waitFor();
      assert.equal(await page.getByLabel('Mã giảm giá *', { exact: true }).inputValue(), 'PRIVATE10', 'Failed save retains draft');
      await page.getByRole('button', { name: 'Lưu quy tắc', exact: true }).click();
      await page.waitForURL(url => url.searchParams.has('key') && !url.searchParams.has('new'));
      assert.deepEqual(writes.at(-1).payload.product_skus, ['S1']);
      assert.deepEqual(writes.at(-1).payload.customer_ids, ['KH1']);
      assert.equal(writes.at(-1).payload.voucher.gia_tri_don_toi_thieu, '3000000.00');
      await page.getByRole('region', { name: 'Điều kiện khuyến mãi chi tiết' }).getByText('KH1', { exact: true }).waitFor();
      await page.goto(base + '/data/vouchers?key=%5B1%5D&edit=1', { waitUntil: 'domcontentloaded' });
      await page.getByLabel('Áp dụng cho', { exact: true }).selectOption('HANG_KHACH');
      await page.getByLabel('Kỳ xét chi tiêu', { exact: true }).selectOption('GAN_NHAT');
      await page.getByLabel('Kỳ xét chi tiêu (tháng)', { exact: true }).fill('12');
      await page.getByRole('combobox', { name: 'Thêm hạng khách', exact: true }).selectOption('VIP');
      await page.getByRole('button', { name: 'Lưu quy tắc', exact: true }).click();
      await page.waitForURL(url => !url.searchParams.has('edit'));
      assert.equal(writes.at(-1).method, 'PUT');
      assert.deepEqual(writes.at(-1).payload.customer_ids, [], 'Switching audience clears former recipients in the same write');
      assert.deepEqual(writes.at(-1).payload.tier_ids, ['VIP']);
      assert.equal(writes.at(-1).payload.voucher.so_thang_xet_hang, 12);
      const calendarCases=[
        {mode:'QUY',start:'2026-04-01',end:'2026-07-01'},
        {mode:'THANG',start:'2024-02-01',end:'2024-03-01'},
        {mode:'NGAY',start:'2026-11-15',end:'2026-11-16'},
        {mode:'KHUNG_GIO',start:'2026-11-01',end:'2026-12-01'},
      ];
      for(const item of calendarCases){
        await page.goto(base+'/data/vouchers?key=%5B1%5D&edit=1',{waitUntil:'domcontentloaded'});
        await page.getByLabel('Kỳ xét chi tiêu',{exact:true}).selectOption(item.mode);
        if(item.mode==='QUY'){
          await page.getByLabel('Năm xét chi tiêu',{exact:true}).fill('2026');
          await page.getByLabel('Quý xét chi tiêu',{exact:true}).selectOption('2');
        }else if(item.mode==='THANG') await page.getByLabel('Tháng xét chi tiêu',{exact:true}).fill('2024-02');
        else{
          await page.getByLabel('Từ ngày',{exact:true}).fill(item.start);
          await page.getByLabel('Đến hết ngày',{exact:true}).fill(item.mode==='NGAY'?'2026-11-15':'2026-11-30');
          if(item.mode==='KHUNG_GIO'){
            await page.getByLabel('Từ giờ',{exact:true}).fill('17:00');
            await page.getByLabel('Đến giờ',{exact:true}).fill('08:00');
            const count=writes.length;
            await page.getByRole('button',{name:'Lưu quy tắc',exact:true}).click();
            await page.getByRole('alert').filter({hasText:'Giờ kết thúc phải sau giờ bắt đầu'}).waitFor();
            assert.equal(writes.length,count,'Invalid hours are rejected before any write');
            await page.getByLabel('Từ giờ',{exact:true}).fill('08:00');
            await page.getByLabel('Đến giờ',{exact:true}).fill('12:00');
          }
        }
        await page.getByRole('button',{name:'Lưu quy tắc',exact:true}).click();
        await page.waitForURL(url=>!url.searchParams.has('edit'));
        const value=writes.at(-1).payload.voucher;
        assert.equal(value.kieu_ky_xet_hang,item.mode);
        assert.equal(value.so_thang_xet_hang,null,'Explicit calendar clears rolling window');
        assert.equal(value.xet_hang_tu_luc,item.start+'T00:00:00+07:00');
        assert.equal(value.xet_hang_den_luc,item.end+'T00:00:00+07:00');
        if(item.mode==='KHUNG_GIO')assert.equal(value.gio_xet_hang_den,'12:00');
      }
      await page.goto(base+'/data/vouchers?key=%5B1%5D&edit=1',{waitUntil:'domcontentloaded'});
      assert.equal(await page.getByLabel('Từ giờ',{exact:true}).inputValue(),'08:00','Hour settings survive reloading');
      await page.getByLabel('Kỳ xét chi tiêu',{exact:true}).selectOption('TOAN_BO');
      await page.getByRole('button',{name:'Lưu quy tắc',exact:true}).click();
      await page.waitForURL(url=>!url.searchParams.has('edit'));
      for(const field of ['xet_hang_tu_luc','xet_hang_den_luc','gio_xet_hang_tu','gio_xet_hang_den'])assert.equal(writes.at(-1).payload.voucher[field],null);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log('PASS: unified rule editor, SKU/individual/tier selections, rolling/quarter/month/day/hour periods, atomic payloads, retained failed drafts, details and mobile. Mock API writes only.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
