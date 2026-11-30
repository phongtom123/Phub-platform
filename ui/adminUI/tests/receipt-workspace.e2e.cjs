// Browser-only HTTP fixtures. No real receipts, prices or stock are modified.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PHUB_STAFF_TEST_URL || 'http://localhost:3002';
const column = name => ({ name, type: name === 'ma_phieu_nhap' ? 'int' : 'varchar', required: false,
  generated: false, immutable: true, choices: name === 'trang_thai' ? ['NHAP','DA_NHAP','HUY'] : null, system: false, default: null });
const rows = [1,2].map(id => ({ma_phieu_nhap:id,ma_phieu_code:`PN-TEST-${id}`,ma_ncc:1,ma_kho:2,
  ngay_tao:'2026-11-30T03:00:00Z',ngay_nhap:null,trang_thai:'NHAP',nguoi_tao:'NV1',nguoi_xac_nhan:null,ghi_chu:`Phiếu ${id}`}));
const resources = [{name:'receipts',title:'Phiếu nhập',keys:['ma_phieu_nhap'],writable:false,
  columns:Object.keys(rows[0]).map(column)}];
let secondPrice='100.25';
const snapshot = id => ({receipt:{...rows[id-1],supplier_name:'Nhà cung cấp thử nghiệm'},version:'a'.repeat(64),
  lines:[{sku:`SKU-${id}`,product_name:`Sản phẩm phiếu ${id}`,quantity:3,unit_price:id===2?secondPrice:'100.25',unit:'Cái'},
    {sku:`EXTRA-${id}`,product_name:'Phụ kiện',quantity:2,unit_price:'0.10',unit:'Cái'}]});

(async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.PHUB_CHROMIUM_EXECUTABLE});
  try {
    const page = await browser.newPage({viewport:{width:1920,height:1000}});
    const unexpected=[], errors=[], commands=[];
    let failSecond=false;
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==new URL(base).origin) return route.abort();
      if(!url.pathname.startsWith('/api/')) return route.continue();
      const reply=body=>route.fulfill({status:200,json:body});
      if(url.pathname.endsWith('/auth/me')) return reply({account_id:'STAFF',username:'staff',name:'Nhân viên',role:'NHAN_VIEN',warehouse_id:2});
      if(url.pathname.endsWith('/data/resources')) return reply(resources);
      if(url.pathname.endsWith('/data/receipts')) {
        const q=url.searchParams.get('q');
        return reply({data:q==='empty'?[]:rows,total:q==='empty'?0:rows.length,page:1,page_size:20,filters:{},receipt_totals:{1:'300.95',2:secondPrice==='100.25'?'300.95':'600.95'}});
      }
      if(url.pathname.endsWith('/data/receipt-lines')) {
        const filters=JSON.parse(url.searchParams.get('filters'));
        const data=snapshot(filters.ma_phieu_nhap).lines.map(line=>({ma_phieu_nhap:filters.ma_phieu_nhap,sku:line.sku,so_luong_nhap:line.quantity,gia_nhap:line.unit_price}));
        return reply({data,total:data.length,page:1,page_size:100,filters});
      }
      const detail=url.pathname.match(/\/warehouse\/receipts\/(\d+)$/);
      if(detail) {
        if(failSecond&&detail[1]==='2') return route.fulfill({status:503,json:{detail:'Lỗi tải phiếu thử nghiệm'}});
        return reply(snapshot(Number(detail[1])));
      }
      if(url.pathname.endsWith('/admin/operations/receipts')) {
        const command=route.request().postDataJSON(); commands.push(command);
        assert.equal(command.action,'confirm'); assert.deepEqual(command.data,{});
        assert.ok(route.request().headers()['idempotency-key']);
        rows[Number(command.record_id)-1].trang_thai='DA_NHAP';
        return reply({data:[rows[Number(command.record_id)-1]],replayed:false});
      }
      unexpected.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({status:404,json:{detail:'Unexpected fixture request'}});
    });
    const panel=page.getByRole('region',{name:'Chi tiết nhập hàng',exact:true});
    const list=page.getByRole('region',{name:'Danh sách phiếu nhập hàng',exact:true});
    await page.goto(`${base}/data/receipts`);
    await panel.getByRole('heading',{name:'PN-TEST-1',exact:true}).waitFor();
    await panel.getByText('Sản phẩm phiếu 1',{exact:true}).waitFor();
    assert.match(await panel.getByLabel('Tổng thành tiền nhập hàng',{exact:true}).innerText(),/300,95/);
    await list.getByRole('columnheader',{name:'Tổng tiền',exact:true}).waitFor();
    for(const code of ['PN-TEST-1','PN-TEST-2']) {
      assert.match(await list.getByRole('row').filter({hasText:code}).innerText(),/300,95/,'Totals also appear for receipts not selected yet');
    }
    const items=panel.getByRole('table'), total=panel.getByLabel('Tổng thành tiền nhập hàng',{exact:true});
    assert.ok(await items.evaluate((element,label)=>Boolean(element.compareDocumentPosition(document.querySelector(`[aria-label="${label}"]`)) & Node.DOCUMENT_POSITION_FOLLOWING),'Tổng thành tiền nhập hàng'),'Receipt total follows the product detail table');
    const itemBounds=await items.boundingBox(), totalBounds=await total.boundingBox();
    assert.ok(totalBounds.y>=itemBounds.y+itemBounds.height,'Total is visually below product details');
    assert.equal(await panel.getByText('Giá bán theo phiếu nhập',{exact:true}).count(),0);
    await page.getByRole('link',{name:'Nhập hàng',exact:true}).first().waitFor();
    const width=page.getByRole('separator',{name:'Điều chỉnh độ rộng chi tiết phiếu nhập hàng',exact:true});
    await width.focus(); const before=Number(await width.getAttribute('aria-valuenow')); await page.keyboard.press('ArrowLeft');
    assert.equal(Number(await width.getAttribute('aria-valuenow')),before+2);
    const height=page.getByRole('separator',{name:'Điều chỉnh chiều cao khung phiếu nhập hàng',exact:true});
    await height.focus(); const beforeHeight=Number(await height.getAttribute('aria-valuenow')); await page.keyboard.press('ArrowDown');
    assert.equal(Number(await height.getAttribute('aria-valuenow')),beforeHeight+40);
    if(process.env.PHUB_RECEIPT_SCREENSHOT) await page.screenshot({path:process.env.PHUB_RECEIPT_SCREENSHOT,fullPage:true});
    await panel.getByRole('button',{name:'Chỉnh sản phẩm trong phiếu',exact:true}).click();
    await panel.getByRole('button',{name:'Đóng',exact:true}).waitFor();
    assert.equal(await list.getByRole('button',{name:'PN-TEST-2',exact:true}).isDisabled(),true,'Keep the active receipt while editing');
    await panel.getByRole('button',{name:'Đóng',exact:true}).click();

    failSecond=true;
    await list.getByRole('button',{name:'PN-TEST-2',exact:true}).click();
    await panel.getByRole('alert').filter({hasText:'Lỗi tải phiếu thử nghiệm'}).waitFor();
    assert.equal(await panel.getByText('Sản phẩm phiếu 1',{exact:true}).count(),0,'Never show another receipt on failure');
    failSecond=false;
    secondPrice='200.25'; // Another editor changed the price since the list was loaded.
    await panel.getByRole('button',{name:'Thử lại',exact:true}).click();
    await panel.getByText('Sản phẩm phiếu 2',{exact:true}).waitFor();
    assert.match(await panel.getByLabel('Tổng thành tiền nhập hàng',{exact:true}).innerText(),/600,95/);
    assert.match(await list.getByRole('row').filter({hasText:'PN-TEST-2'}).innerText(),/600,95/,'Fresh detail totals update the list too');
    page.once('dialog',dialog=>dialog.accept());
    await panel.getByRole('button',{name:'Xác nhận nhập kho',exact:true}).click();
    await list.locator('tr').filter({hasText:'PN-TEST-2'}).getByText('Đã nhập',{exact:true}).waitFor();
    assert.equal(commands.length,1);
    await panel.getByText('Đã xử lý thành công.',{exact:true}).waitFor();
    assert.equal(await panel.getByRole('button',{name:'Xác nhận nhập kho',exact:true}).count(),0);

    await page.goto(`${base}/data/receipts?key=${encodeURIComponent('[2]')}`);
    await panel.getByText('Sản phẩm phiếu 2',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});
    await panel.getByRole('heading',{name:'PN-TEST-2',exact:true}).waitFor();
    assert.equal(await width.isVisible(),false);
    // The horizontal rail measures its new width in ResizeObserver after the viewport changes.
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=window.innerWidth+1);
    if(process.env.PHUB_RECEIPT_MOBILE_SCREENSHOT) await page.screenshot({path:process.env.PHUB_RECEIPT_MOBILE_SCREENSHOT,fullPage:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Mobile page must not overflow');
    assert.deepEqual(errors,[]); assert.deepEqual(unexpected,[]);
    console.log('PASS: first selection, receipt totals, resizing, error/retry, inline confirmation, deep links and mobile layout. No database writes.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
