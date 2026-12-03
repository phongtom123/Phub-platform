// Read-only quote fixtures: no orders, invoices, payments or database edits.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PHUB_PLAYWRIGHT_MODULE||'playwright');
const base=process.env.PHUB_USER_TEST_URL||'http://localhost:3001';
const profile={customer_id:'VOUCHER-TEST',name:'Voucher Test',phone:'0901234567',address_line:'Test address',province:'Test city',ward:'Test ward',payment_bypass_enabled:false};
const product={id:'P',sku:'S',name:'Voucher product',price:'2000000.00',currency:'VND',category:{id:'L_LINHKIEN',name:'Linh kiện máy tính'},subcategory:{id:'SC',name:'Sub'},brand:null,description:null,unit:'Cái',warranty_months:12,images:[],specifications:[]};
function quote(code=null){
 const discount=code==='COMP20'?'400000.00':code==='PICK250'?'250000.00':code?'100000.00':'0.00';
 const total=code==='COMP20'?'1600000.00':code==='PICK250'?'1750000.00':code?'1900000.00':'2000000.00';
 return {currency:'VND',tax_application:'invoice',shipping_status:'not_quoted',voucher_code:code,subtotal:'2000000.00',discount_total:discount,tax_total:'0.00',total,
  items:[{sku:'S',warehouse_id:1,category_id:'L_LINHKIEN',name:product.name,unit:product.unit,quantity:1,unit_price:product.price,gross_total:product.price,discount,tax_rate:'10.00',tax_amount:'0.00',line_total:total}]};
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.PHUB_CHROMIUM_PATH||undefined,args:['--disable-features=LocalNetworkAccessChecks']});
 let release;
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],codes=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem('phub-cart-v1:VOUCHER-TEST',JSON.stringify([{product_id:'P',sku:'S',quantity:1,selected:true}])));
  let mode='accepted',hold=false,scoped=false;
  await page.route('**/api/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   if(path.endsWith('/checkout/quote')){
    assert.equal(request.method(),'POST');
    const code=request.postDataJSON().voucher_code;codes.push(code);
    if(!code)return route.fulfill({json:quote()});
    const outcome=mode;
    if(hold)await new Promise(resolve=>release=resolve);
    try{
     if(outcome==='invalid')return await route.fulfill({status:409,json:{error:{code:'VOUCHER_NOT_AVAILABLE',message:'Mã giảm giá không khả dụng hoặc đã hết hạn.'}}});
     return await route.fulfill({json:quote(outcome==='mismatch'?'OTHER':code)});
    }catch(error){if(!request.failure())throw error;}
    return;
   }
   assert.equal(request.method(),'GET','Voucher validation must not create business records');
   if(path.endsWith('/auth/me'))return route.fulfill({json:{account_id:'ACCOUNT',role:'KHACH_HANG',customer_id:profile.customer_id,name:profile.name,username:'test',employee_id:null,warehouse_id:null}});
   if(path.endsWith('/customer/me'))return route.fulfill({json:profile});
   if(path.endsWith('/customer/vouchers'))return route.fulfill({json:{currency:'VND',items:[
    ...(scoped ? [
     {code:'SKU_MATCH',product_skus:['S'],audience_label:'Ưu đãi dành riêng cho bạn',discount_type:'SO_TIEN',discount_value:'100000.00',minimum_order:'0.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
     {code:'SKU_OTHER',product_skus:['OTHER'],discount_type:'SO_TIEN',discount_value:'100000.00',minimum_order:'0.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
     {code:'COMP20',category_id:'L_LINHKIEN',discount_type:'PHAN_TRAM',discount_value:'20.00',minimum_order:'1000000.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
     {code:'COMP_MIN',category_id:'L_LINHKIEN',discount_type:'SO_TIEN',discount_value:'500000.00',minimum_order:'3000000.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
     {code:'PC_ONLY',category_id:'L_DESKTOP',discount_type:'SO_TIEN',discount_value:'500000.00',minimum_order:'0.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
    ] : []),
    {code:'PICK100',discount_type:'SO_TIEN',discount_value:'100000.00',minimum_order:'1000000.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
    {code:'OLD',discount_type:'SO_TIEN',discount_value:'100000.00',minimum_order:'0.00',maximum_discount:null,starts_at:'2026-10-01T00:00:00+07:00',expires_at:'2026-10-31T23:59:59+07:00',unavailable_reason:'EXPIRED'},
    {code:'BIG',discount_type:'PHAN_TRAM',discount_value:'10.00',minimum_order:'5000000.00',maximum_discount:'500000.00',starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
    {code:'CAP50',discount_type:'PHAN_TRAM',discount_value:'50.00',minimum_order:'0.00',maximum_discount:'50000.00',starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
    {code:'PICK250',discount_type:'SO_TIEN',discount_value:'250000.00',minimum_order:'0.00',maximum_discount:null,starts_at:'2026-11-01T00:00:00+07:00',expires_at:'2026-11-30T23:59:59+07:00',unavailable_reason:null},
   ]}});
   if(path.endsWith('/customer/addresses'))return route.fulfill({json:{items:[{id:'00000000-0000-4000-8000-000000000001',...profile,is_default:true}],item:null}});
   if(path.endsWith('/products/P'))return route.fulfill({json:product});
   if(path.endsWith('/availability'))return route.fulfill({json:{items:[{sku:'S',available_quantity:10}],tax_rate:'10.00',currency:'VND'}});
   return route.fulfill({json:{items:[]}});
  });
  await page.goto(base+'/checkout',{waitUntil:'domcontentloaded'});
  const input=page.getByRole('textbox',{name:'Mã giảm giá',exact:true}),apply=page.getByRole('button',{name:'Áp dụng',exact:true});
  const place=page.getByRole('button',{name:'Đặt hàng',exact:true}),remove=page.getByRole('button',{name:'Bỏ mã',exact:true});
  await input.waitFor();await apply.waitFor();
  // Auto-selects the highest eligible discount (PICK250) on load
  await page.getByText('✓ Đã áp dụng mã: PICK250',{exact:true}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Đặt hàng'&&!b.disabled));
  mode='invalid';hold=true;
  await input.fill(' seed100k ');await apply.click();
  await page.getByText('Đang kiểm tra mã: SEED100K…',{exact:true}).waitFor();
  assert.equal(await page.getByText(/✓ Đã áp dụng mã:/).count(),0);assert.ok(await place.isDisabled());
  release();
  await page.locator('aside').getByRole('alert').getByText(/Mã giảm giá không khả dụng hoặc đã hết hạn/).waitFor();
  await page.getByText('Chưa áp dụng mã: SEED100K',{exact:true}).waitFor();
  assert.equal(await page.getByText(/✓ Đã áp dụng mã:/).count(),0);assert.ok(await place.isDisabled());
  mode='accepted';hold=false;await apply.click();
  await page.getByText('✓ Đã áp dụng mã: SEED100K',{exact:true}).waitFor();
  assert.ok(await place.isEnabled());assert.match(await page.locator('aside').innerText(),/2\.090\.000/);
  assert.match(await page.locator('aside article').filter({hasText:'Voucher product'}).innerText(),/Voucher giảm.*100\.000/s,'discount is shown on the affected product');
  assert.ok(codes.filter(code=>code==='SEED100K').length>=2,'same code can be retried after a rejection');
  mode='mismatch';await input.fill('SECOND');await apply.click();
  await page.locator('aside').getByRole('alert').getByText(/Chưa xác nhận được mã giảm giá/).waitFor();
  assert.equal(await page.getByText(/✓ Đã áp dụng mã:/).count(),0);assert.ok(await place.isDisabled());
  await remove.click();await page.locator('aside').getByRole('alert').waitFor({state:'detached'});
  mode='accepted';hold=true;await input.fill('LATE');await apply.click();
  await page.getByText('Đang kiểm tra mã: LATE…',{exact:true}).waitFor();
  await remove.click();release();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Đặt hàng'&&!b.disabled));
  assert.equal(await page.getByText(/✓ Đã áp dụng mã:/).count(),0,'late response cannot reapply a removed code');
  const picker=page.getByRole('region',{name:'Chọn mã giảm giá'});
  assert.deepEqual(await picker.getByRole('article').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),
    ['Mã PICK250','Mã PICK100','Mã CAP50','Mã BIG','Mã OLD'], 'Eligible codes rank by actual capped discount; minimum-unmet and expired codes follow');
  assert.ok(await picker.getByRole('button',{name:'Chọn mã OLD',exact:true}).isDisabled());
  assert.ok(await picker.getByRole('button',{name:'Chọn mã BIG',exact:true}).isDisabled());
  await picker.getByText('Cần mua thêm',{exact:false}).waitFor();
  mode='accepted';hold=false;
  await picker.getByRole('button',{name:'Chọn mã PICK100',exact:true}).click();
  await page.getByText('✓ Đã áp dụng mã: PICK100',{exact:true}).waitFor();
  assert.equal(await input.inputValue(),'PICK100');
  assert.ok(await picker.getByRole('button',{name:'Chọn mã PICK100',exact:true}).isDisabled());
  scoped=true;await page.reload({waitUntil:'domcontentloaded'});
  // After reload, auto-selects best scoped discount (COMP20 = 400k)
  await page.getByText('✓ Đã áp dụng mã: COMP20',{exact:true}).waitFor();
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Đặt hàng'&&!b.disabled));
  assert.equal(await picker.getByRole('article').first().getAttribute('aria-label'),'Mã COMP20');
  assert.ok(await picker.getByRole('button',{name:'Chọn mã COMP20',exact:true}).isDisabled());
  assert.ok(await picker.getByRole('button',{name:'Chọn mã PC_ONLY',exact:true}).isDisabled());
  assert.ok(await picker.getByRole('button',{name:'Chọn mã SKU_OTHER',exact:true}).isDisabled());
  assert.ok(await picker.getByRole('button',{name:'Chọn mã SKU_MATCH',exact:true}).isEnabled());
  await picker.getByRole('article',{name:'Mã SKU_MATCH',exact:true}).getByText('Ưu đãi dành riêng cho bạn',{exact:true}).waitFor();
  assert.ok(await picker.getByRole('button',{name:'Chọn mã COMP_MIN',exact:true}).isDisabled());
  await picker.getByText('Không có sản phẩm thuộc phạm vi áp dụng',{exact:true}).first().waitFor();
  await picker.getByRole('article',{name:'Mã COMP_MIN',exact:true}).getByText(/trong loại sản phẩm này/).waitFor();
  assert.match(await page.locator('aside').innerText(),/1\.760\.000/);
  await picker.getByRole('button',{name:'Chọn mã SKU_MATCH',exact:true}).click();
  await page.getByText('✓ Đã áp dụng mã: SKU_MATCH',{exact:true}).waitFor();
  await page.screenshot({path:require('node:path').join(require('node:os').tmpdir(),'phub-checkout-vouchers.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);
  console.log('PASS: pending/rejected codes never claim success; confirmed discounts, same-code retry, mismatched voucher rejection and cancellation of stale quotes');
 }finally{release?.();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
