// All API requests are intercepted. Imports only mutate in-browser fixture state.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Excel = require('exceljs');
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.PHUB_STAFF_TEST_URL || 'http://localhost:3002';
const column = (name, type = 'varchar', extra = {}) => ({name,type,required:false,generated:false,immutable:false,system:false,default:null,choices:null,...extra});
const customerColumns = [column('ma_kh','varchar',{required:true,immutable:true}), column('ten_kh','varchar',{required:true}), column('sdt'), column('tinh_thanh_md')];
const invoice = {ma_hoadon:'HD-TEST-1',ma_donhang:'DH-TEST-1',thoi_gian_lap:'2026-12-01T03:00:00Z',ten_nguoi_mua:'Nguyễn Thị Hà',dia_chi_nguoi_mua:'Hà Nội',ma_so_thue:null,
  tong_tien_giam:'100000.00',tong_tien_truoc_thue:'1000000.00',tong_tien_thue:'100000.00',tong_tien_sau_thue:'1100000.00',nguoi_lap:'NV1',nguon_lap:'QUAN_TRI'};
const detail = {order_id:'DH-TEST-1',order:{ma_donhang:'DH-TEST-1',trang_thai:'XAC_NHAN'},customer:null,employee:null,invoice,
  lines:[{ma_ct_donhang:1,ma_donhang:'DH-TEST-1',sku:'SP1',ten_sp_luc_ban:'Bàn phím tiếng Việt',so_luong:1,don_vi:'Cái',ma_kho_xuat:2,don_gia:'1100000.00',giam_gia:'0.00',giam_gia_voucher:'100000.00',tien_thue:'100000.00',thanh_tien:'1100000.00'}],
  payments:[],voucher_uses:[],history:[],financial:{invoice_id:'HD-TEST-1',invoice_status:'DA_LAP',payment_status:'CHUA_THU',total:'1100000.00',collected:'0.00',refunded:'0.00',paid:'0.00',remaining:'1100000.00'}};
const receipt = {ma_phieu_nhap:1,ma_phieu_code:'PN-TEST-1',trang_thai:'DA_NHAP',ma_ncc:1,ma_kho:2,ngay_tao:'2026-12-01T03:00:00Z',ngay_nhap:'2026-12-01T04:00:00Z',nguoi_tao:'NV1',nguoi_xac_nhan:'NV1',supplier_name:'Nhà cung cấp thử',ghi_chu:'Kiểm tra bản in'};
const receiptDetail = {receipt,version:'a'.repeat(64),lines:[{sku:'SP1',product_name:'Bàn phím tiếng Việt',quantity:2,unit_price:'100.25',unit:'Cái'}]};
const resources = [
  {name:'customers',title:'Khách hàng',keys:['ma_kh'],writable:true,columns:customerColumns},
  {name:'invoices',title:'Hóa đơn',keys:['ma_hoadon'],writable:false,columns:Object.keys(invoice).map(name=>column(name,name.startsWith('tong_tien')?'decimal(18,2)':'varchar'))},
  {name:'receipts',title:'Phiếu nhập',keys:['ma_phieu_nhap'],writable:false,columns:Object.keys(receipt).map(name=>column(name,name==='ma_phieu_nhap'?'int':'varchar'))},
];
const customers = [{ma_kh:'KH1',ten_kh:'Khách HCM',tinh_thanh_md:'Hồ Chí Minh',sdt:'0900000001'}, {ma_kh:'KH2',ten_kh:'Khách Hà Nội',tinh_thanh_md:'Hà Nội',sdt:'0900000002'}, {ma_kh:'KH3',ten_kh:'Khách Đà Nẵng',tinh_thanh_md:'Đà Nẵng',sdt:'0900000003'}];
async function spreadsheet(rows) { const book=new Excel.Workbook(),sheet=book.addWorksheet('Du lieu');sheet.addRow(['ma_kh','ten_kh','sdt','tinh_thanh_md']);rows.forEach(row=>sheet.addRow(row));return Buffer.from(await book.xlsx.writeBuffer()); }

(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.PHUB_CHROMIUM_EXECUTABLE});
 try {
  const page=await browser.newPage({viewport:{width:1600,height:1000}});page.setDefaultTimeout(20000);
  const errors=[],unexpected=[],writes=[],seenFilters=[];
  const output=process.env.PHUB_DOCUMENT_TEST_DIR || path.join(os.tmpdir(),'phub-document-tests');fs.mkdirSync(output,{recursive:true});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error'&&message.text().includes('same key'))errors.push(message.text());});
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==new URL(base).origin) return route.abort();
   if(!url.pathname.startsWith('/api/')) return route.continue();
   const endpoint=url.pathname.replace('/api/backend/','');
   const reply=(body,status=200)=>route.fulfill({status,json:body});
   if(endpoint==='auth/me') return reply({account_id:'STAFF',username:'staff',name:'Nhân viên',role:'NHAN_VIEN',employee_id:'NV1',warehouse_id:2});
   if(endpoint==='data/resources') return reply(resources);
   if(endpoint==='admin/operations/read/settings') return reply({store_name:'PHUB',store_address:'Thành phố Hồ Chí Minh',store_phone:'0900000000'});
   if(endpoint==='admin/orders/DH-TEST-1/detail') return reply(detail);
   if(endpoint==='warehouse/receipts/1') return reply(receiptDetail);
   if(endpoint==='data/customers/import') {
    assert.equal(request.method(),'POST');const body=request.postDataJSON();writes.push(body);
    assert.ok(body.rows.every(row=>!customers.some(customer=>customer.ma_kh===row.ma_kh)));
    customers.push(...body.rows);return reply({data:body.rows,imported:body.rows.length},201);
   }
   if(endpoint.startsWith('data/')) {
    const resource=endpoint.slice(5),filters=JSON.parse(url.searchParams.get('filters')||'{}');seenFilters.push({resource,filters});
    let rows=resource==='customers'?customers:resource==='invoices'?[invoice]:resource==='receipts'?[receipt]:[];
    const cities=filters.tinh_thanh_md__in;if(cities)rows=rows.filter(row=>cities.includes(row.tinh_thanh_md));
    const key=url.searchParams.get('key');if(key){const fields=resources.find(item=>item.name===resource)?.keys||[];const values=JSON.parse(key);rows=rows.filter(row=>fields.every((field,index)=>row[field]===values[index]));}
    const pageNo=Number(url.searchParams.get('page')||1),size=Number(url.searchParams.get('page_size')||20);
    return reply({data:rows.slice((pageNo-1)*size,pageNo*size),total:rows.length,page:pageNo,page_size:size,filters,customer_accounts:{},receipt_totals:{'1':'200.50'},...(url.searchParams.get('order_id')?{order_id:url.searchParams.get('order_id')}:{})});
   }
   unexpected.push(`${request.method()} ${endpoint}`);return reply({detail:'Unexpected fixture request'},404);
  });
  await page.goto(`${base}/data/customers`);
  await page.getByText('Khách HCM',{exact:true}).first().waitFor();
  await page.locator('details.operation-history > summary').first().click();
  await page.getByRole('checkbox',{name:'Hồ Chí Minh',exact:true}).check();
  await page.getByRole('checkbox',{name:'Hà Nội',exact:true}).check();
  await page.screenshot({path:path.join(output,'advanced-filters.png')});
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1,{},{timeout:3000});
  await page.setViewportSize({width:1600,height:1000});
  await page.getByRole('button',{name:'Áp dụng thành phố',exact:true}).click();
  await page.waitForFunction(()=>location.search.includes('tinh_thanh_md'));
  await page.getByText('Khách Hà Nội',{exact:true}).first().waitFor();
  assert.equal(await page.getByText('Khách Đà Nẵng',{exact:true}).count(),0);
  assert.ok(seenFilters.some(entry=>entry.filters.tinh_thanh_md__in?.length===2));
  await page.goto(`${base}/data/customers`);
  await page.getByRole('button',{name:'Nhập Excel',exact:true}).click();
  const templateDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Tải mẫu Excel',exact:true}).click();
  const template=await templateDownload;assert.ok(template.suggestedFilename().endsWith('.xlsx'));
  const upload=page.locator('input[type=file]');
  await upload.setInputFiles({name:'invalid.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await spreadsheet([['NEW1','', '0901234567','Hà Nội']])});
  await page.getByText(/1 dòng lỗi/).waitFor();assert.equal(await page.getByRole('button',{name:'Lưu 1 dòng',exact:true}).isDisabled(),true);assert.equal(writes.length,0);
  await upload.setInputFiles({name:'valid.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:await spreadsheet([['NEW1','Khách từ Excel','0901234567','Hà Nội']])});
  await page.getByText(/0 dòng lỗi/).waitFor();await page.getByRole('button',{name:'Lưu 1 dòng',exact:true}).click();
  await page.getByText('Đã nhập 1 dòng từ Excel.',{exact:true}).waitFor();assert.equal(writes.length,1);assert.equal(writes[0].rows[0].sdt,'0901234567');
  const exportDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Xuất Excel theo bộ lọc',exact:true}).click();
  const exported=await exportDownload,book=new Excel.Workbook();await book.xlsx.readFile(await exported.path());assert.equal(book.worksheets[0].rowCount,5);
  await page.goto(`${base}/data/invoices`);
  await page.getByRole('region',{name:'Chi tiết hóa đơn và thanh toán',exact:true}).getByRole('heading',{name:'HD-TEST-1',exact:true}).waitFor();
  await page.locator('details.operation-history > summary').first().click();
  await page.getByLabel('Phép so sánh',{exact:true}).selectOption('gt');await page.getByLabel('Số tiền lọc',{exact:true}).fill('5000000');
  const filteredResponse=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/backend/data/invoices'&&JSON.parse(url.searchParams.get('filters')||'{}').tong_tien_sau_thue__gt==='5000000';});
  await page.getByRole('button',{name:'Thêm điều kiện',exact:true}).click();await filteredResponse;
  await page.waitForFunction(()=>decodeURIComponent(location.search).includes('tong_tien_sau_thue__gt'));
  assert.ok(seenFilters.some(entry=>entry.filters.tong_tien_sau_thue__gt==='5000000'),JSON.stringify(seenFilters));
  const filtersPanel=page.locator('[data-list-filters]');
  if(!await filtersPanel.evaluate(node=>node.open))await filtersPanel.locator('summary').click();
  await filtersPanel.getByRole('button',{name:/Bỏ Tổng sau thuế/}).waitFor();
  await filtersPanel.screenshot({path:path.join(output,'invoice-filters.png')});
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1,{},{timeout:3000});
  await page.setViewportSize({width:1600,height:1000});
  const toolbar=page.getByRole('group',{name:'In và tải hóa đơn',exact:true});
  const printBox=await toolbar.getByRole('button',{name:'In / lưu hóa đơn PDF',exact:true}).boundingBox();
  const pdfBox=await toolbar.getByRole('button',{name:'Tải PDF hóa đơn',exact:true}).boundingBox();
  assert.ok(Math.abs(printBox.y-pdfBox.y)<=1,'Print and PDF actions share one compact row');
  assert.ok((await toolbar.boundingBox()).height<=40,'The action toolbar must not add blank rows');
  const paymentBox=await page.getByRole('heading',{name:'Thanh toán',exact:true}).boundingBox();
  assert.ok((await toolbar.boundingBox()).y+36<=paymentBox.y,'Print and PDF actions sit above the payment section');
  await page.getByRole('region',{name:'Chi tiết hóa đơn và thanh toán',exact:true}).screenshot({path:path.join(output,'invoice-toolbar.png')});
  const [invoiceFile]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.getByRole('button',{name:'Tải PDF hóa đơn',exact:true}).click()]);
  await invoiceFile.saveAs(path.join(output,'invoice.pdf'));assert.equal(fs.readFileSync(await invoiceFile.path()).subarray(0,5).toString(),'%PDF-');
  await page.goto(`${base}/data/receipts`);await page.getByRole('heading',{name:'PN-TEST-1',exact:true}).waitFor();
  const [receiptFile]=await Promise.all([page.waitForEvent('download',{timeout:60000}),page.getByRole('button',{name:'Tải PDF phiếu nhập',exact:true}).click()]);
  await receiptFile.saveAs(path.join(output,'receipt.pdf'));assert.equal(fs.readFileSync(await receiptFile.path()).subarray(0,5).toString(),'%PDF-');
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1,{},{timeout:3000});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  console.log(JSON.stringify({passed:true,imports:writes.length,pdfDirectory:output,coverage:['city OR','numeric comparison','Excel template/preview/import/export','invoice PDF','receipt PDF','mobile']}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
