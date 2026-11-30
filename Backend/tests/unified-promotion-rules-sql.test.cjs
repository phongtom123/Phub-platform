// Real PostgreSQL engine in RAM. Never loads .env or touches a hosted database.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require(process.env.PHUB_PGLITE_MODULE || '@electric-sql/pglite');
const migrations = path.resolve(__dirname, '../migrations');
const migration = '20261123095410_unified_promotion_rules.sql';
const calendarMigration = '20261123105846_promotion_customer_calendar.sql';
const chain = [
  '001_initial_schema.sql', '20261004_customer_orders.sql', '20261006_customer_checkout.sql',
  '20261023_customer_support.sql', '20261028132157_admin_operations.sql',
  '20261028142727_canonical_employee_role_and_account_rpc.sql',
  '20261102071529_customer_demo_payments.sql', '20261102080347_automatic_checkout_invoice.sql',
  '20261102081903_bypass_business_payments.sql', '20261102130239_stock_based_cart_quantity.sql',
  '20261102140733_multi_warehouse_customer_checkout.sql', '20261102145332_checkout_total_warehouse_stock.sql',
  '20261102151044_reserve_stock_after_invoice_or_payment.sql',
  '20261104071915_unpaid_invoice_deadline_24h.sql', '20261104073822_payment_deadline_read_compatibility.sql',
  '20261104075616_customer_store_pickup.sql', '20261109135628_customer_voucher_choices.sql',
  '20261117134210_voucher_product_categories.sql', '20261117140011_voucher_fulfillment_scope.sql', migration, calendarMigration,
];

(async () => {
  const db = await PGlite.create();
  try {
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;grant usage on schema public to service_role;');
    for (const file of chain) {
      if (file.includes('voucher_choices')) await db.exec('alter table public."KHACH_HANG" add column luu_tru_luc timestamptz;');
      await db.exec(fs.readFileSync(path.join(migrations, file), 'utf8').replace(/\r\n/g, '\n'));
    }
    await db.exec(fs.readFileSync(path.join(migrations, migration), 'utf8'));
    await db.exec(fs.readFileSync(path.join(migrations, calendarMigration), 'utf8'));
    await db.exec(`
      insert into public."KHO"(ma_kho,ten_kho,dia_chi) values(1,'One','Test'),(2,'Two','Test');
      insert into public."NHAN_VIEN"(ma_nhan_vien,loai_nhan_vien,ho_ten,ma_kho) values('NV','NHAN_VIEN','Staff',1),('ADMIN','ADMIN','Admin',null);
      insert into public."KHACH_HANG"(ma_kh,ten_kh) values('KH','Customer'),('OTHER','Other'),('OLD','Historical');
      insert into public."TAI_KHOAN"(ma_tk,ten_tai_khoan,mat_khau_hash,ma_nhan_vien) values('STAFF','staff','disabled','NV'),('ADMIN','admin','disabled','ADMIN');
      insert into public."LOAI_SP"(ma_loai_sp,ten_loai_sp) values('L_LINHKIEN','Components'),('L_DESKTOP','PC');
      insert into public."LOAI_SP_CON"(ma_loai_sp_con,ma_loai_sp,ten_loai_sp_con) values('C','L_LINHKIEN','CPU'),('P','L_DESKTOP','Gaming');
      insert into public."SAN_PHAM"(ma_sp,sku,ten_sp,ma_loai_sp,ma_loai_sp_con,gia_ban_hien_tai) values
        ('SP1','S1','Component','L_LINHKIEN','C',2000000),('SP2','S2','Component2','L_LINHKIEN','C',1000000),('SP3','PC','PC','L_DESKTOP','P',10000000);
      insert into public."TON_KHO"(ma_kho,sku,so_luong_ton) select w,sku,case when w=1 and sku='S1' then 1 else 100 end from generate_series(1,2) w cross join public."SAN_PHAM";
      insert into public."CHUONG_TRINH_KHUYEN_MAI"(ma_ctkm,ten_chuong_trinh,ngay_bat_dau,ngay_ket_thuc,trang_thai,nguoi_tao,ngay_tao)
        values(1,'Unified',now()-interval '1 day',now()+interval '30 day','HOAT_DONG','NV',now());
      set role service_role;
    `);
    const call = async (name, args) => (await db.query(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) r`, args)).rows[0].r;
    const checkout = (customer, request, key = null, create = false) => call('public.' + (create ? 'customer_checkout_fulfillment_v1' : 'customer_quote_categories_v1'),
      [customer, JSON.stringify(request), key, create, 'reserve_on_order', 'exclusive', 10, 'VND', 1, 'invoice', 'Asia/Ho_Chi_Minh']);
    const lines = [{ sku: 'S1', quantity: 2 }, { sku: 'S2', quantity: 1 }, { sku: 'PC', quantity: 1 }];
    const quote = (code, customer = 'KH', items = lines) => checkout(customer, { items, voucher_code: code });
    const base = { ma_ctkm: 1, ma_code: 'RULE', loai_giam: 'PHAN_TRAM', gia_tri_giam: '10.00', giam_toi_da: null,
      gia_tri_don_toi_thieu: '0.00', gioi_han_tong_luot: null, gioi_han_moi_khach: 99, trang_thai: 'HOAT_DONG',
      ma_loai_sp_ap_dung: null, pham_vi_san_pham: 'THEO_LOAI', doi_tuong_ap_dung: 'TAT_CA', so_thang_xet_hang: null };
    const save = (voucher, targets = {}, id = null, account = 'STAFF') => call('public.staff_promotion_rule_save_v1', [account, id,
      JSON.stringify({ voucher: { ...base, ...voucher }, product_skus: [], customer_ids: [], tier_ids: [], ...targets })]);
    const choices = async customer => (await call('public.customer_voucher_choices_v3', [customer, 'Asia/Ho_Chi_Minh'])).items;
    const place = async (code = null, customer = 'KH', items = lines) => {
      const q = (await quote(code, customer, items)).quote; assert.ok(q, `Quote for ${code}`);
      const payload = { items: q.items.map(l => ({ sku: l.sku, quantity: l.quantity, warehouse_id: l.warehouse_id, expected_unit_price: l.unit_price })),
        voucher_code: code, expected_discount: q.discount_total, expected_total: q.total,
        recipient: { name: 'Test', phone: '0901234567', address_line: 'Test', ward: 'Test', province: 'Test' } };
      const key = randomUUID(), r = await checkout(customer, payload, key, true); assert.ok(r.order, JSON.stringify(r));
      return { r, payload, key };
    };
    assert.equal((await save({}, {}, null, 'ADMIN')).error.code, 'FORBIDDEN');
    const all = await save({ ma_code: 'ALL10' }); assert.ok(all.voucher, JSON.stringify(all));
    assert.equal((await quote('ALL10')).quote.discount_total, '1500000.00');
    const specific = await save({ ma_code: 'PRODUCT10', pham_vi_san_pham: 'SAN_PHAM', gia_tri_don_toi_thieu: '3000000.00' }, { product_skus: ['S1'] });
    const sid = specific.voucher.ma_voucher;
    const sq = (await quote('PRODUCT10')).quote;
    assert.equal(sq.discount_total, '400000.00');
    assert.equal(sq.items.find(l => l.sku === 'S2').discount, '0.00');
    assert.equal((await quote('PRODUCT10', 'KH', [{ sku: 'S1', quantity: 1 }, { sku: 'PC', quantity: 1 }])).error.code, 'VOUCHER_MINIMUM_NOT_MET');
    assert.deepEqual((await choices('KH')).find(v => v.code === 'PRODUCT10').product_skus, ['S1']);
    assert.equal((await save({ ma_code: 'EMPTY', pham_vi_san_pham: 'SAN_PHAM' })).error.code, 'VALIDATION_ERROR');
    const personal = await save({ ma_code: 'PRIVATE', doi_tuong_ap_dung: 'CA_NHAN' }, { customer_ids: ['KH'] });
    assert.ok(personal.voucher); assert.ok((await quote('PRIVATE')).quote);
    assert.equal((await quote('PRIVATE', 'OTHER')).error.code, 'VOUCHER_NOT_AVAILABLE');
    assert.ok(!(await choices('OTHER')).some(v => v.code === 'PRIVATE'), 'Do not disclose another recipient code');
    for (const version of ['v1', 'v2']) assert.ok(!(await call('public.customer_voucher_choices_' + version, ['OTHER', 'Asia/Ho_Chi_Minh'])).items.some(v => v.code === 'PRIVATE'), 'Legacy APIs also hide private codes');
    assert.ok((await choices('KH')).find(v => v.code === 'PRIVATE').audience_label);
    assert.ok((await choices('KH')).every(v => !('customer_ids' in v)), 'Private recipient IDs never reach customers');
    const stale = await save({ ma_code: 'STALE', doi_tuong_ap_dung: 'CA_NHAN' }, { customer_ids: ['KH'] });
    const staleQuote = (await quote('STALE')).quote;
    const stalePayload = { items: staleQuote.items.map(l => ({ sku: l.sku, quantity: l.quantity, warehouse_id: l.warehouse_id, expected_unit_price: l.unit_price })),
      voucher_code: 'STALE', expected_discount: staleQuote.discount_total, expected_total: staleQuote.total,
      recipient: { name: 'Test', phone: '0901234567', address_line: 'Test', ward: 'Test', province: 'Test' } };
    await save(stale.voucher, { customer_ids: ['OTHER'] }, stale.voucher.ma_voucher);
    const countBefore = (await db.query('select count(*)::int n from public."DON_HANG"')).rows[0].n;
    assert.equal((await checkout('KH', stalePayload, randomUUID(), true)).error.code, 'VOUCHER_NOT_AVAILABLE', 'Creation rechecks audience after quote');
    assert.equal((await db.query('select count(*)::int n from public."DON_HANG"')).rows[0].n, countBefore, 'Rejected order has no side effects');
    // Invalid replacement rolls back scalar fields and ALL target lists together.
    const before = await call('public.staff_promotion_rule_read_v1', ['STAFF', sid]);
    assert.equal((await save({ ...specific.voucher, ma_code: 'BROKEN' }, { product_skus: ['MISSING'] }, sid)).error.code, 'VALIDATION_ERROR');
    assert.deepEqual(await call('public.staff_promotion_rule_read_v1', ['STAFF', sid]), before);
    const tierRule = await save({ ma_code: 'VIP_ONLY', doi_tuong_ap_dung: 'HANG_KHACH' }, { tier_ids: ['VIP'] });
    assert.ok(tierRule.voucher);
    assert.equal((await quote('VIP_ONLY')).error.code, 'VOUCHER_NOT_AVAILABLE');
    const qualifying = await place(null, 'KH', [{ sku: 'PC', quantity: 2 }]);
    const qid = qualifying.r.order.id;
    assert.equal(await call('customer_order_private.customer_spending_v1', ['KH', null]), '0.00', 'Unfinished invoices do not qualify');
    await db.query('update public."DON_HANG" set trang_thai=\'HOAN_THANH\',thoi_gian_hoan_thanh=now() where ma_donhang=$1', [qid]);
    assert.equal(await call('customer_order_private.customer_spending_v1', ['KH', null]), '0.00', 'Unpaid completed invoices do not qualify');
    await db.query(`insert into public."THANH_TOAN"(ma_donhang,so_tien,loai_giao_dich,phuong_thuc,trang_thai,thoi_gian,la_bypass)
      values($1,22000000,'THU','TIEN_MAT','THANH_CONG',now(),false)`, [qid]);
    assert.equal(await call('customer_order_private.customer_spending_v1', ['KH', null]), '20000000.00');
    assert.equal(await call('customer_order_private.customer_tier_v1', ['KH', null]), 'VIP');
    await db.query('update public."THANH_TOAN" set la_bypass=true,ma_tk_ghi_nhan=\'STAFF\' where ma_donhang=$1', [qid]);
    assert.equal(await call('customer_order_private.customer_tier_v1', ['KH', null]), 'THUONG', 'Demo payments do not grant a spending tier');
    await db.query('update public."THANH_TOAN" set la_bypass=false where ma_donhang=$1', [qid]);
    assert.ok((await quote('VIP_ONLY')).quote);
    assert.ok(!(await choices('OTHER')).some(v => v.code === 'VIP_ONLY'));
    await db.query('update public."DON_HANG" set thoi_gian_hoan_thanh=now()-interval \'13 months\' where ma_donhang=$1', [qid]);
    assert.equal(await call('customer_order_private.customer_tier_v1', ['KH', 12]), 'THUONG');
    assert.equal(await call('customer_order_private.customer_tier_v1', ['KH', null]), 'VIP');
    await db.query(`insert into public."THANH_TOAN"(ma_donhang,so_tien,loai_giao_dich,phuong_thuc,trang_thai,thoi_gian,la_bypass)
      values($1,11000000,'HOAN_TIEN','TIEN_MAT','THANH_CONG',now(),false)`, [qid]);
    assert.equal(await call('customer_order_private.customer_spending_v1', ['KH', null]), '10000000.00');
    assert.equal(await call('customer_order_private.customer_tier_v1', ['KH', null]), 'THAN_THIET');
    assert.equal((await quote('VIP_ONLY')).error.code, 'VOUCHER_NOT_AVAILABLE', 'Refund removes VIP eligibility');
    const combined = await save({ ma_code: 'COMBINED', doi_tuong_ap_dung: 'HANG_KHACH', pham_vi_san_pham: 'SAN_PHAM', gia_tri_don_toi_thieu: '3000000.00' },
      { tier_ids: ['THAN_THIET'], product_skus: ['S1'] });
    const placed = await place('COMBINED');
    assert.equal(placed.r.order.discount_total, '400000.00');
    assert.equal((await checkout('KH', placed.payload, placed.key, true)).replayed, true);
    const snapshot = (await db.query('select tong_tien_giam::text discount,tong_tien_sau_thue::text total from public."HOA_DON" where ma_donhang=$1', [placed.r.order.id])).rows;
    assert.deepEqual(snapshot, [{ discount: '400000.00', total: '16060000.00' }]);
    const split = (await db.query('select count(*)::int n from public."CT_DON_HANG" where ma_donhang=$1 and sku=\'S1\'', [placed.r.order.id])).rows[0];
    assert.equal(split.n, 2, 'Product-specific discount preserves warehouse allocations');
    await save({ ...combined.voucher, gia_tri_giam: '20.00' }, { tier_ids: ['THAN_THIET'], product_skus: ['S1'] }, combined.voucher.ma_voucher);
    assert.deepEqual((await db.query('select tong_tien_giam::text discount,tong_tien_sau_thue::text total from public."HOA_DON" where ma_donhang=$1', [placed.r.order.id])).rows, snapshot, 'Rule edits do not rewrite invoices');
    // Counter sale checks exactly the same customer and product conditions.
    // The minimal historical fixture predates staff counter routing; its actor is ADMIN.
    const counter = (code, customer) => call('public.admin_operation_v1', ['ADMIN', 'orders', 'create', randomUUID(), null, JSON.stringify({ customer_id: customer, recipient: 'Test',
      voucher_code: code, lines: [{ sku: 'S1', quantity: 2, warehouse_id: 2, unit_price: '2000000.00' }] })]);
    await assert.rejects(counter('PRIVATE', 'OTHER'), /VOUCHER_UNAVAILABLE/);
    const counterGood = await counter('COMBINED', 'KH'); assert.ok(counterGood.data, JSON.stringify(counterGood));
    assert.equal((await db.query('select giam_gia_voucher::text d from public."CT_DON_HANG" where ma_donhang=$1', [counterGood.data[0].ma_donhang])).rows[0].d, '800000.00');
    const limited = await save({ ma_code: 'ONCE', gioi_han_tong_luot: 1 }); assert.ok(limited.voucher);
    const once = await place('ONCE', 'OTHER', [{ sku: 'PC', quantity: 1 }]);
    await db.query('update public."DON_HANG" set trang_thai=\'HUY\' where ma_donhang=$1', [once.r.order.id]);
    await db.query('update public."SU_DUNG_VOUCHER" set trang_thai=\'DA_HUY\',thoi_gian_huy=now() where ma_donhang=$1', [once.r.order.id]);
    assert.equal((await quote('ONCE')).error.code, 'VOUCHER_LIMIT_REACHED', 'Cancellation does not restore quota');
    assert.equal((await choices('KH')).find(v => v.code === 'ONCE').unavailable_reason, 'LIMIT_REACHED');
    // Fixed Vietnam calendar boundaries, independent of the machine's timezone.
    for (const completed of ['2026-03-31T23:59:59.999+07:00','2026-04-01T00:00:00+07:00',
      '2026-05-15T08:00:00+07:00','2026-05-15T12:00:00+07:00','2026-05-16T10:00:00+07:00',
      '2026-06-30T23:59:59.999+07:00','2026-07-01T00:00:00+07:00']) {
      const order = await place(null, 'OLD', [{sku:'PC',quantity:2}]);
      await db.query('update public."DON_HANG" set trang_thai=\'HOAN_THANH\',thoi_gian_hoan_thanh=$2 where ma_donhang=$1', [order.r.order.id, completed]);
      await db.query(`insert into public."THANH_TOAN"(ma_donhang,so_tien,loai_giao_dich,phuong_thuc,trang_thai,thoi_gian,la_bypass)
        values($1,22000000,'THU','TIEN_MAT','THANH_CONG',now(),false)`, [order.r.order.id]);
    }
    const window = (mode, start, end, hours={}) => ({kieu_ky_xet_hang:mode,xet_hang_tu_luc:start+'T00:00:00+07:00',xet_hang_den_luc:end+'T00:00:00+07:00',...hours});
    const rules = [
      ['QUARTER',window('QUY','2026-04-01','2026-07-01'),'100000000.00'],
      ['MONTH',window('THANG','2026-05-01','2026-06-01'),'60000000.00'],
      ['DAY',window('NGAY','2026-05-15','2026-05-16'),'40000000.00'],
      ['HOURS',window('KHUNG_GIO','2026-05-15','2026-05-17',{gio_xet_hang_tu:'08:00',gio_xet_hang_den:'12:00'}),'40000000.00'],
      ['ONE_SLOT',window('KHUNG_GIO','2026-05-15','2026-05-16',{gio_xet_hang_tu:'08:00',gio_xet_hang_den:'12:00'}),'20000000.00'],
      ['EMPTY_SLOT',window('KHUNG_GIO','2026-05-15','2026-05-16',{gio_xet_hang_tu:'12:01',gio_xet_hang_den:'13:00'}),'0.00'],
    ];
    const periodIds = {};
    for (const [code, period, spending] of rules) {
      const rule = await save({ma_code:code,doi_tuong_ap_dung:'HANG_KHACH',...period},{tier_ids:['VIP']});
      assert.ok(rule.voucher,JSON.stringify(rule)); periodIds[code]=rule.voucher.ma_voucher;
      assert.equal(await call('customer_order_private.customer_spending_period_v1',['OLD',rule.voucher.ma_voucher]),spending,code);
      const q = await quote(code,'OLD');
      assert.equal(Boolean(q.quote),spending!=='0.00',JSON.stringify(q));
    }
    const counterCalendar = await counter('ONE_SLOT','OLD'); assert.ok(counterCalendar.data,JSON.stringify(counterCalendar));
    await assert.rejects(counter('EMPTY_SLOT','OLD'),/VOUCHER_UNAVAILABLE/);
    const savedQuarter = await call('public.staff_promotion_rule_read_v1',['STAFF',periodIds.QUARTER]);
    for (const invalid of [
      window('QUY','2026-05-01','2026-08-01'), window('THANG','2026-05-01','2026-07-01'),
      window('NGAY','2026-05-17','2026-05-16'), window('KHUNG_GIO','2026-05-15','2026-05-16',{gio_xet_hang_tu:'17:00',gio_xet_hang_den:'08:00'}),
      window('KHUNG_GIO','2026-05-15','2026-05-16',{gio_xet_hang_tu:'25:00',gio_xet_hang_den:'26:00'}),
    ]) assert.equal((await save({...savedQuarter.voucher,...invalid},{tier_ids:['VIP']},periodIds.QUARTER)).error.code,'VALIDATION_ERROR');
    assert.deepEqual(await call('public.staff_promotion_rule_read_v1',['STAFF',periodIds.QUARTER]),savedQuarter,'Bad periods roll back the rule');
    const slotOrder = await place('ONE_SLOT','OLD',[{sku:'PC',quantity:1}]); assert.ok(slotOrder.r.order);
    await db.exec('reset role;set role anon');
    await assert.rejects(call('public.staff_promotion_rule_read_v1', ['STAFF', sid]), /permission denied/);
    await assert.rejects(db.query('select * from public."KHUYEN_MAI_KHACH_HANG"'), /permission denied/);
    await assert.rejects(call('customer_order_private.customer_spending_period_v1',['OLD',periodIds.DAY]),/permission denied/);
    console.log('PASS: migration replay; invoice/amount/SKU/customer conditions; private targeting; atomic saves; tiers/windows/payments/refunds; calendar quarters/months/days/hour boundaries in Vietnam; VAT/warehouses; counter parity; quota/cancellation; replay; history; permissions.');
  } finally { await db.close(); }
})().catch(error => { console.error(error.message, error.where ?? '', error.position ?? '', error.stack?.split('\n').slice(0, 3).join('\n')); process.exitCode = 1; });
