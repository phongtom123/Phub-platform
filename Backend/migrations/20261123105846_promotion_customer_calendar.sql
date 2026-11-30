-- Calendar spending windows for customer tiers. Existing rolling windows keep
-- their semantics; no order, payment, invoice or existing targeting is rewritten.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
alter table public."VOUCHER"
  add column if not exists kieu_ky_xet_hang varchar not null default 'GAN_NHAT',
  add column if not exists xet_hang_tu_luc timestamptz,
  add column if not exists xet_hang_den_luc timestamptz,
  add column if not exists gio_xet_hang_tu varchar,
  add column if not exists gio_xet_hang_den varchar;

do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public."VOUCHER"'::regclass and conname='voucher_customer_calendar') then
    alter table public."VOUCHER" add constraint voucher_customer_calendar check (
      (kieu_ky_xet_hang='GAN_NHAT' and xet_hang_tu_luc is null and xet_hang_den_luc is null
        and gio_xet_hang_tu is null and gio_xet_hang_den is null)
      or (kieu_ky_xet_hang in ('QUY','THANG','NGAY','KHUNG_GIO') and so_thang_xet_hang is null
        and xet_hang_tu_luc is not null and xet_hang_den_luc is not null and xet_hang_den_luc>xet_hang_tu_luc
        and (xet_hang_tu_luc at time zone 'Asia/Ho_Chi_Minh')::time='00:00:00'::time
        and (xet_hang_den_luc at time zone 'Asia/Ho_Chi_Minh')::time='00:00:00'::time
        and (kieu_ky_xet_hang not in ('QUY','THANG') or (
          (xet_hang_tu_luc at time zone 'Asia/Ho_Chi_Minh')=date_trunc(
            case when kieu_ky_xet_hang='QUY' then 'quarter' else 'month' end,xet_hang_tu_luc at time zone 'Asia/Ho_Chi_Minh')
          and (xet_hang_den_luc at time zone 'Asia/Ho_Chi_Minh')=(xet_hang_tu_luc at time zone 'Asia/Ho_Chi_Minh')+
            case when kieu_ky_xet_hang='QUY' then interval '3 months' else interval '1 month' end))
        and ((kieu_ky_xet_hang='KHUNG_GIO' and gio_xet_hang_tu is not null and gio_xet_hang_den is not null
          and gio_xet_hang_tu ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and gio_xet_hang_den ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and gio_xet_hang_tu<gio_xet_hang_den)
          or (kieu_ky_xet_hang<>'KHUNG_GIO' and gio_xet_hang_tu is null and gio_xet_hang_den is null)))
    );
  end if;
end $$;

create or replace function customer_order_private.customer_spending_period_v1(p_customer text,p_voucher integer)
returns numeric language plpgsql stable security invoker set search_path='' set timezone='UTC' as $$
declare v public."VOUCHER"%rowtype; result numeric;
begin
  select * into v from public."VOUCHER" where ma_voucher=p_voucher;
  if not found then return 0; end if;
  if v.kieu_ky_xet_hang='GAN_NHAT' then
    return customer_order_private.customer_spending_v1(p_customer,v.so_thang_xet_hang);
  end if;
  select round(coalesce(sum(h.tong_tien_truoc_thue * least(1::numeric,
    greatest(0::numeric,p.net_paid)/nullif(h.tong_tien_sau_thue,0))),0),2) into result
  from public."DON_HANG" d join public."HOA_DON" h using(ma_donhang)
  cross join lateral (
    select coalesce(sum(case t.loai_giao_dich when 'THU' then t.so_tien when 'HOAN_TIEN' then -t.so_tien else 0 end),0) net_paid
    from public."THANH_TOAN" t where t.ma_donhang=d.ma_donhang
      and t.trang_thai='THANH_CONG' and not coalesce(t.la_bypass,false)
  ) p
  where d.ma_kh=p_customer and d.trang_thai='HOAN_THANH'
    and d.thoi_gian_hoan_thanh>=v.xet_hang_tu_luc and d.thoi_gian_hoan_thanh<v.xet_hang_den_luc
    and (v.kieu_ky_xet_hang<>'KHUNG_GIO' or (
      (d.thoi_gian_hoan_thanh at time zone 'Asia/Ho_Chi_Minh')::time>=v.gio_xet_hang_tu::time
      and (d.thoi_gian_hoan_thanh at time zone 'Asia/Ho_Chi_Minh')::time<v.gio_xet_hang_den::time));
  return result;
end $$;

create or replace function customer_order_private.customer_tier_for_rule_v1(p_customer text,p_voucher integer)
returns text language sql stable security invoker set search_path='' as $$
  select ma_hang from public."HANG_KHACH_HANG" where trang_thai=1
    and chi_tieu_toi_thieu<=customer_order_private.customer_spending_period_v1(p_customer,p_voucher)
  order by chi_tieu_toi_thieu desc,ma_hang limit 1;
$$;

do $upgrade$
declare source text; anchor text; signature text;
begin
  signature:='customer_order_private.voucher_customer_eligible_v1(integer,text)';
  source:=pg_get_functiondef(signature::regprocedure);
  if strpos(source,'customer_tier_for_rule_v1')=0 then
    anchor:='customer_order_private.customer_tier_v1(p_customer,v.so_thang_xet_hang)';
    if strpos(source,anchor)=0 then raise exception 'Missing tier eligibility anchor'; end if;
    execute replace(source,anchor,'customer_order_private.customer_tier_for_rule_v1(p_customer,v.ma_voucher)');
  end if;
  signature:='public.staff_promotion_rule_save_v1(text,integer,jsonb)';
  source:=pg_get_functiondef(signature::regprocedure);
  if strpos(source,'kieu_ky_xet_hang')=0 then
    anchor:='v.doi_tuong_ap_dung:=coalesce(v.doi_tuong_ap_dung,''TAT_CA'');';
    if strpos(source,anchor)=0 then raise exception 'Missing rule defaults anchor'; end if;
    source:=replace(source,anchor,anchor||E'\n  v.kieu_ky_xet_hang:=coalesce(v.kieu_ky_xet_hang,''GAN_NHAT'');');
    anchor:='doi_tuong_ap_dung,so_thang_xet_hang)';
    if strpos(source,anchor)=0 then raise exception 'Missing insert columns anchor'; end if;
    source:=replace(source,anchor,'doi_tuong_ap_dung,so_thang_xet_hang,kieu_ky_xet_hang,xet_hang_tu_luc,xet_hang_den_luc,gio_xet_hang_tu,gio_xet_hang_den)');
    anchor:='v.doi_tuong_ap_dung,v.so_thang_xet_hang) returning';
    if strpos(source,anchor)=0 then raise exception 'Missing insert values anchor'; end if;
    source:=replace(source,anchor,'v.doi_tuong_ap_dung,v.so_thang_xet_hang,v.kieu_ky_xet_hang,v.xet_hang_tu_luc,v.xet_hang_den_luc,v.gio_xet_hang_tu,v.gio_xet_hang_den) returning');
    anchor:='so_thang_xet_hang=v.so_thang_xet_hang where ma_voucher=id;';
    if strpos(source,anchor)=0 then raise exception 'Missing rule update anchor'; end if;
    source:=replace(source,anchor,'so_thang_xet_hang=v.so_thang_xet_hang,kieu_ky_xet_hang=v.kieu_ky_xet_hang,xet_hang_tu_luc=v.xet_hang_tu_luc,xet_hang_den_luc=v.xet_hang_den_luc,gio_xet_hang_tu=v.gio_xet_hang_tu,gio_xet_hang_den=v.gio_xet_hang_den where ma_voucher=id;');
    execute source;
  end if;
end $upgrade$;

revoke all on function customer_order_private.customer_spending_period_v1(text,integer),
  customer_order_private.customer_tier_for_rule_v1(text,integer) from public,anon,authenticated;
grant execute on function customer_order_private.customer_spending_period_v1(text,integer),
  customer_order_private.customer_tier_for_rule_v1(text,integer) to service_role;
notify pgrst,'reload schema';
commit;
