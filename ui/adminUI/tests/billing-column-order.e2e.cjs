const assert = require("node:assert/strict");
const { chromium } = require(process.env.PHUB_PLAYWRIGHT_MODULE || "playwright");

const base = process.env.PHUB_STAFF_TEST_URL || "http://localhost:3002";
const column = (name, type = "varchar") => ({
  name, type, required: false, generated: false, immutable: true,
  choices: null, system: false, default: null,
});

const resources = [
  {
    name: "invoices", title: "Hóa đơn", keys: ["ma_hoadon"], writable: false,
    // Mirrors the new schema: deadline fields were added before the identifiers.
    columns: [
      column("han_thanh_toan", "timestamptz"), column("huy_qua_han_luc", "timestamptz"),
      column("ma_hoadon"), column("ma_donhang"), column("thoi_gian_lap", "datetime"),
      column("ten_nguoi_mua"), column("ma_so_thue"), column("dia_chi_nguoi_mua"),
      column("tong_tien_giam", "decimal(18,2)"), column("tong_tien_truoc_thue", "decimal(18,2)"),
      column("tong_tien_thue", "decimal(18,2)"), column("tong_tien_sau_thue", "decimal(18,2)"),
      column("nguoi_lap"), column("nguon_lap"), column("ma_tk_lap"),
    ],
  },
  {
    name: "payments", title: "Thanh toán", keys: ["ma_thanh_toan"], writable: false,
    columns: [
      column("thoi_gian", "datetime"), column("la_bypass", "boolean"), column("ma_tk_ghi_nhan"),
      column("ma_thanh_toan", "int"), column("ma_donhang"), column("so_tien", "decimal(18,2)"),
      column("loai_giao_dich"), column("phuong_thuc"), column("trang_thai"), column("ma_giao_dich"),
    ],
  },
];

const rows = {
  invoices: [{
    han_thanh_toan: "2026-11-10T00:00:00Z", huy_qua_han_luc: null,
    ma_hoadon: "HD-1", ma_donhang: "DH-1", thoi_gian_lap: "2026-11-09T00:00:00Z",
    ten_nguoi_mua: "Khách thử", ma_so_thue: null, dia_chi_nguoi_mua: "TP.HCM",
    tong_tien_giam: "0.00", tong_tien_truoc_thue: "100000.00", tong_tien_thue: "8000.00",
    tong_tien_sau_thue: "108000.00", nguoi_lap: null, nguon_lap: "TU_DONG", ma_tk_lap: "TK-1",
  }],
  payments: [{
    thoi_gian: "2026-11-09T00:05:00Z", la_bypass: false, ma_tk_ghi_nhan: null,
    ma_thanh_toan: 1, ma_donhang: "DH-1", so_tien: "108000.00", loai_giao_dich: "THU",
    phuong_thuc: "CHUYEN_KHOAN", trang_thai: "THANH_CONG", ma_giao_dich: "GD-1",
  }],
};
rows.invoices.push({...rows.invoices[0],ma_hoadon:'HD-2',ma_donhang:'DH-2',ten_nguoi_mua:'Khách thứ hai'});
rows.payments.push({...rows.payments[0],ma_thanh_toan:2,ma_donhang:'DH-2',trang_thai:'CHO_XU_LY'});
const orderDetail = orderId => ({
  order_id:orderId,order:{ma_donhang:orderId,trang_thai:'XAC_NHAN'},customer:null,employee:null,
  invoice:rows.invoices.find(row=>row.ma_donhang===orderId),payments:rows.payments.filter(row=>row.ma_donhang===orderId),
  lines:[{ma_ct_donhang:orderId==='DH-1'?1:2,ma_donhang:orderId,sku:'SKU-1',ten_sp_luc_ban:`Sản phẩm ${orderId}`,
    so_luong:1,don_gia:'100000.00',giam_gia:'0.00',giam_gia_voucher:'0.00',tien_thue:'8000.00',thanh_tien:'108000.00'}],
  voucher_uses:[],history:[],financial:{invoice_id:orderId==='DH-1'?'HD-1':'HD-2',invoice_status:'DA_LAP',
    payment_status:orderId==='DH-1'?'DA_THU_DU':'CHUA_THU',total:'108000.00',collected:orderId==='DH-1'?'108000.00':'0.00',
    refunded:'0.00',paid:orderId==='DH-1'?'108000.00':'0.00',remaining:orderId==='DH-1'?'0.00':'108000.00'},
});

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PHUB_CHROMIUM_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport: { width: 1800, height: 900 } });
    const pageErrors = [];
    let failSecond = false, lineReads = 0;
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      assert.equal(request.method(),'GET','Layout checks must never write to a real API');
      const reply = body => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname.endsWith("/auth/me")) return reply({
        account_id: "NV1", username: "staff", name: "Nhân viên", role: "NHAN_VIEN", warehouse_id: 1,
      });
      if (url.pathname.endsWith("/data/resources")) return reply(resources);
      if (url.pathname.endsWith("/admin/operations/read/settings")) return reply({ store_name: "PHUB", store_address: "", store_phone: "" });
      if(url.pathname.endsWith('/data/voucher-uses')) return reply({data:[],total:0,page:1,page_size:100,order_id:url.searchParams.get('order_id')});
      const detail=url.pathname.match(/\/admin\/orders\/(DH-[12])\/detail$/);
      if(detail) {
        if(detail[1]==='DH-2'&&failSecond) return route.fulfill({status:503,json:{detail:'Lỗi tải hóa đơn thử nghiệm'}});
        return reply(orderDetail(detail[1]));
      }
      if(url.pathname.endsWith('/data/order-lines')) lineReads++;
      if (url.pathname.endsWith("/data/order-lines")) return reply({
        data: [{ ma_ct_donhang: 1, ma_donhang: "DH-1", sku: "SKU-1", ten_sp_luc_ban: "Sản phẩm thử", so_luong: 1,
          don_gia: "100000.00", giam_gia: "0.00", giam_gia_voucher: "0.00", tien_thue: "8000.00", thanh_tien: "108000.00" }],
        total: 1, page: 1, page_size: 100, order_id: "DH-1",
      });
      const resource = resources.find(item => url.pathname.endsWith(`/data/${item.name}`));
      assert.ok(resource, `Unexpected API: ${url.pathname}`);
      const key=url.searchParams.get('key');
      const records=key?rows[resource.name].filter(row=>row[resource.keys[0]]===JSON.parse(key)[0]):rows[resource.name];
      return reply({ data: records, total: records.length, page: 1, page_size: 20 });
    });

    const headers = async resource => {
      await page.goto(`${base}/data/${resource}`);
      try {
        await page.locator("tbody tr").first().waitFor();
      } catch (error) {
        throw new Error(`${error.message}\nURL: ${page.url()}\nPage errors: ${pageErrors.join(" | ")}\nBody: ${(await page.locator("body").innerText()).slice(0, 2000)}`);
      }
      return page.getByRole('region',{name:resource==='invoices'?'Danh sách hóa đơn':'Danh sách giao dịch thanh toán',exact:true}).locator("thead th").allTextContents();
    };

    assert.deepEqual(await headers("invoices"), [
      "Hóa đơn / người mua", "Thời gian", "Số tiền",
    ]);
    const panel=page.getByRole('region',{name:'Chi tiết hóa đơn và thanh toán',exact:true});
    await panel.getByRole('heading',{name:'HD-1',exact:true}).waitFor();
    await panel.getByText('Sản phẩm DH-1',{exact:true}).waitFor();
    assert.equal(await panel.getByRole('heading',{name:'Lịch sử thu và hoàn tiền',exact:true}).count(),1);
    const list=page.getByRole('region',{name:'Danh sách hóa đơn',exact:true});
    assert.equal(await list.getByRole('button',{name:'HD-1',exact:true}).getAttribute('aria-current'),'true');
    const deadlineField = page.locator(".live-field").filter({ hasText: "Hạn thanh toán (đơn online)" });
    await deadlineField.waitFor();
    assert.match(await deadlineField.innerText(), /10\/11\/2026/);
    assert.ok(!(await deadlineField.innerText()).includes("2026-11-10T00:00:00Z"), "deadline must be shown as a local date, not a raw timestamp");
    const width=page.getByRole('separator',{name:'Điều chỉnh độ rộng chi tiết hóa đơn',exact:true});
    await width.focus(); const oldWidth=Number(await width.getAttribute('aria-valuenow')); await page.keyboard.press('ArrowLeft');
    assert.equal(Number(await width.getAttribute('aria-valuenow')),oldWidth+2);
    const height=page.getByRole('separator',{name:'Điều chỉnh chiều cao khung hóa đơn',exact:true});
    await height.focus(); const oldHeight=Number(await height.getAttribute('aria-valuenow')); await page.keyboard.press('ArrowDown');
    assert.equal(Number(await height.getAttribute('aria-valuenow')),oldHeight+40);
    if(process.env.PHUB_BILLING_SCREENSHOT) await page.screenshot({path:process.env.PHUB_BILLING_SCREENSHOT,fullPage:true});
    failSecond=true;
    await list.getByRole('button',{name:'HD-2',exact:true}).click();
    await panel.getByRole('alert').filter({hasText:'Lỗi tải hóa đơn thử nghiệm'}).waitFor();
    assert.equal(await panel.getByRole('heading',{name:'HD-1',exact:true}).count(),0,'Never show a previous invoice as the selected one');
    failSecond=false;
    await panel.getByRole('button',{name:'Thử lại',exact:true}).click();
    await panel.getByRole('heading',{name:'HD-2',exact:true}).waitFor();
    assert.deepEqual(await headers("payments"), [
      "Giao dịch / phương thức", "Thời gian", "Số tiền", "Trạng thái",
    ]);
    await panel.getByRole('heading',{name:'Giao dịch #1',exact:true}).waitFor();
    await panel.getByRole('heading',{name:'HD-1',exact:true}).waitFor();
    assert.equal(Number(await page.getByRole('separator',{name:'Điều chỉnh độ rộng chi tiết giao dịch thanh toán',exact:true}).getAttribute('aria-valuenow')),66,'Payment layout preference stays independent');
    await page.goto(`${base}/data/payments?key=${encodeURIComponent('[2]')}`);
    await panel.getByRole('heading',{name:'Giao dịch #2',exact:true}).waitFor();
    await panel.getByRole('heading',{name:'HD-2',exact:true}).waitFor();
    await page.setViewportSize({width:390,height:844});
    await panel.getByText('Sản phẩm DH-2',{exact:true}).waitFor();
    // The shell animates the sidebar/padding for 220ms at this breakpoint.
    await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1,{},{timeout:3000});
    const mobileFits=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
    if(!mobileFits) {
      if(process.env.PHUB_BILLING_SCREENSHOT) await page.screenshot({path:process.env.PHUB_BILLING_SCREENSHOT.replace('.png','-mobile.png'),fullPage:true});
      console.log(await page.evaluate(()=>Array.from(document.querySelectorAll('main,section,header,nav,div')).filter(node=>{
        const r=node.getBoundingClientRect();return r.width>innerWidth&&getComputedStyle(node).position!=='fixed';
      }).slice(0,15).map(node=>({tag:node.tagName,cls:node.className,width:Math.round(node.getBoundingClientRect().width)}))));
    }
    assert.ok(mobileFits,'Mobile layout must contain horizontal table scrolling');
    assert.equal(lineReads,0,'Invoice products use the bundled detail, without duplicate line requests');
    assert.deepEqual(pageErrors,[]);
    console.log("PASS: invoice/payment split panes, first selection, linked records, deadlines, totals, resize, error/retry, deep link and mobile; no writes or duplicate product reads.");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
