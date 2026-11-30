const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('../node_modules/typescript');
const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/lib/promotion-period.ts'),'utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
}).outputText;
const sandbox={exports:{}};vm.runInNewContext(code,sandbox);
const {calendarPeriod,localPeriodDate,shiftPeriodDay,spendingPeriodLabel}=sandbox.exports;
test('quarter is an exact calendar quarter across the year boundary',()=>{
 const value=calendarPeriod('QUY','2026-11-23');
 assert.equal(value.xet_hang_tu_luc,'2026-10-01T00:00:00+07:00');
 assert.equal(value.xet_hang_den_luc,'2027-01-01T00:00:00+07:00');
 assert.equal(value.so_thang_xet_hang,null);
});
test('calendar month includes leap day and rolls December into January',()=>{
 assert.equal(calendarPeriod('THANG','2024-02-15').xet_hang_den_luc,'2024-03-01T00:00:00+07:00');
 assert.equal(calendarPeriod('THANG','2026-12-15').xet_hang_den_luc,'2027-01-01T00:00:00+07:00');
});
test('selected final day is inclusive in UI and exclusive in storage',()=>{
 const value=calendarPeriod('NGAY','2026-11-23','2026-11-23');
 assert.equal(value.xet_hang_den_luc,'2026-11-24T00:00:00+07:00');
 assert.equal(shiftPeriodDay('2024-02-28',1),'2024-02-29');
 assert.match(spendingPeriodLabel(value),/23\/11\/2026/);
 assert.doesNotMatch(spendingPeriodLabel(value),/24\/11\/2026/);
});
test('UTC instants reload as Vietnam calendar dates regardless of host zone',()=>{
 assert.equal(localPeriodDate('2026-11-22T17:00:00Z'),'2026-11-23');
 assert.equal(localPeriodDate('2026-11-23T00:00:00+07:00'),'2026-11-23');
 assert.equal(localPeriodDate(null),'');
});
test('daily hours are distinct from the selected date window',()=>{
 const value=calendarPeriod('KHUNG_GIO','2026-11-01','2026-11-30');
 assert.equal(value.gio_xet_hang_tu,'08:00');
 assert.equal(value.gio_xet_hang_den,'17:00');
 assert.match(spendingPeriodLabel(value),/08:00–17:00 mỗi ngày/);
});
test('returning to rolling or all-time mode clears calendar and hour conditions',()=>{
 const value=calendarPeriod('GAN_NHAT');
 for(const key of ['xet_hang_tu_luc','xet_hang_den_luc','gio_xet_hang_tu','gio_xet_hang_den'])assert.equal(value[key],null);
 assert.equal(spendingPeriodLabel(value),'Toàn thời gian');
 assert.equal(spendingPeriodLabel({...value,so_thang_xet_hang:12}),'12 tháng gần nhất');
});
