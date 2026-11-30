-- Extend coded rules inside one promotion. Historical amounts are never rewritten.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public."VOUCHER"
  add column if not exists pham_vi_san_pham varchar not null default 'THEO_LOAI',
  add column if not exists doi_tuong_ap_dung varchar not null default 'TAT_CA',
  add column if not exists so_thang_xet_hang integer;
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public."VOUCHER"'::regclass and conname='voucher_rule_targeting') then
    alter table public."VOUCHER" add constraint voucher_rule_targeting check (
      pham_vi_san_pham in ('THEO_LOAI','SAN_PHAM')
      and doi_tuong_ap_dung in ('TAT_CA','HANG_KHACH','CA_NHAN')
      and (so_thang_xet_hang is null or so_thang_xet_hang between 1 and 120)
      and (pham_vi_san_pham <> 'SAN_PHAM' or ma_loai_sp_ap_dung is null));
  end if;
end $$;

create table if not exists public."HANG_KHACH_HANG" (
  ma_hang varchar primary key, ten_hang varchar not null,
  chi_tieu_toi_thieu numeric(18,2) not null default 0 check(chi_tieu_toi_thieu>=0),
  trang_thai integer not null default 1 check(trang_thai in (0,1,2))
);
create unique index if not exists customer_tier_active_threshold on public."HANG_KHACH_HANG"(chi_tieu_toi_thieu) where trang_thai=1;
insert into public."HANG_KHACH_HANG"(ma_hang,ten_hang,chi_tieu_toi_thieu)
  values('THUONG','Khách thường',0),('THAN_THIET','Khách thân thiết',5000000),('VIP','Khách VIP',20000000)
  on conflict do nothing;
create table if not exists public."KHUYEN_MAI_SAN_PHAM" (
  ma_voucher integer not null references public."VOUCHER"(ma_voucher) on delete cascade,
  sku varchar not null references public."SAN_PHAM"(sku), primary key(ma_voucher,sku)
);
create table if not exists public."KHUYEN_MAI_HANG_KHACH" (
  ma_voucher integer not null references public."VOUCHER"(ma_voucher) on delete cascade,
  ma_hang varchar not null references public."HANG_KHACH_HANG"(ma_hang), primary key(ma_voucher,ma_hang)
);
create table if not exists public."KHUYEN_MAI_KHACH_HANG" (
  ma_voucher integer not null references public."VOUCHER"(ma_voucher) on delete cascade,
  ma_kh varchar not null references public."KHACH_HANG"(ma_kh), primary key(ma_voucher,ma_kh)
);
create index if not exists promotion_customer_lookup on public."KHUYEN_MAI_KHACH_HANG"(ma_kh,ma_voucher);
create index if not exists promotion_product_lookup on public."KHUYEN_MAI_SAN_PHAM"(sku,ma_voucher);
create index if not exists promotion_tier_lookup on public."KHUYEN_MAI_HANG_KHACH"(ma_hang,ma_voucher);
create index if not exists customer_completed_spending on public."DON_HANG"(ma_kh,thoi_gian_hoan_thanh) where trang_thai='HOAN_THANH';
create index if not exists promotion_usage_count on public."SU_DUNG_VOUCHER"(ma_voucher,ma_donhang);

alter table public."HANG_KHACH_HANG" enable row level security;
alter table public."KHUYEN_MAI_SAN_PHAM" enable row level security;
alter table public."KHUYEN_MAI_HANG_KHACH" enable row level security;
alter table public."KHUYEN_MAI_KHACH_HANG" enable row level security;
revoke all on public."HANG_KHACH_HANG",public."KHUYEN_MAI_SAN_PHAM",public."KHUYEN_MAI_HANG_KHACH",public."KHUYEN_MAI_KHACH_HANG" from public,anon,authenticated;
grant all on public."HANG_KHACH_HANG",public."KHUYEN_MAI_SAN_PHAM",public."KHUYEN_MAI_HANG_KHACH",public."KHUYEN_MAI_KHACH_HANG" to service_role;

-- Net paid merchandise before VAT. Incomplete/unpaid/demo orders do not qualify.
-- Refunds reduce qualifying merchandise proportionally to the invoice gross.
create or replace function customer_order_private.customer_spending_v1(p_customer text,p_months integer)
returns numeric language sql stable security invoker set search_path='' set timezone='UTC' as $$
  select round(coalesce(sum(h.tong_tien_truoc_thue * least(1::numeric,
    greatest(0::numeric,p.net_paid) / nullif(h.tong_tien_sau_thue,0))),0),2)
  from public."DON_HANG" d join public."HOA_DON" h using(ma_donhang)
  cross join lateral (
    select coalesce(sum(case t.loai_giao_dich when 'THU' then t.so_tien when 'HOAN_TIEN' then -t.so_tien else 0 end),0) net_paid
    from public."THANH_TOAN" t where t.ma_donhang=d.ma_donhang
      and t.trang_thai='THANH_CONG' and not coalesce(t.la_bypass,false)
  ) p
  where d.ma_kh=p_customer and d.trang_thai='HOAN_THANH'
    and (p_months is null or d.thoi_gian_hoan_thanh >= timezone('UTC',statement_timestamp())-make_interval(months=>p_months));
$$;

create or replace function customer_order_private.customer_tier_v1(p_customer text,p_months integer)
returns text language sql stable security invoker set search_path='' as $$
  select ma_hang from public."HANG_KHACH_HANG"
  where trang_thai=1 and chi_tieu_toi_thieu<=customer_order_private.customer_spending_v1(p_customer,p_months)
  order by chi_tieu_toi_thieu desc,ma_hang limit 1;
$$;

create or replace function customer_order_private.voucher_customer_eligible_v1(p_voucher integer,p_customer text)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce((select case v.doi_tuong_ap_dung
    when 'TAT_CA' then true
    when 'CA_NHAN' then exists(select 1 from public."KHUYEN_MAI_KHACH_HANG" k where k.ma_voucher=v.ma_voucher and k.ma_kh=p_customer)
    when 'HANG_KHACH' then exists(select 1 from public."KHUYEN_MAI_HANG_KHACH" k where k.ma_voucher=v.ma_voucher
      and k.ma_hang=customer_order_private.customer_tier_v1(p_customer,v.so_thang_xet_hang))
    else false end from public."VOUCHER" v where v.ma_voucher=p_voucher
      and exists(select 1 from public."KHACH_HANG" c where c.ma_kh=p_customer and c.luu_tru_luc is null)),false);
$$;

-- Reuse the same allocation in quote, online order and counter sale.
create or replace function customer_order_private.voucher_category_scope_v1(p_lines jsonb,p_voucher integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  voucher public."VOUCHER"%rowtype; item record; eligible numeric; discount numeric:=0;
  cumulative numeric:=0; assigned numeric:=0; next_discount numeric; items jsonb:='[]';
begin
  if p_voucher is not null then
    select * into voucher from public."VOUCHER" where ma_voucher=p_voucher;
    if not found then raise exception 'VOUCHER_NOT_AVAILABLE'; end if;
  end if;
  select coalesce(sum((l.value->>'gross_total')::numeric) filter(where
    case when voucher.pham_vi_san_pham='SAN_PHAM' then exists(
      select 1 from public."KHUYEN_MAI_SAN_PHAM" s where s.ma_voucher=p_voucher and s.sku=p.sku)
    else voucher.ma_loai_sp_ap_dung is null or p.ma_loai_sp=voucher.ma_loai_sp_ap_dung end),0)
  into eligible from jsonb_array_elements(p_lines) l(value) join public."SAN_PHAM" p on p.sku=l.value->>'sku';
  if p_voucher is not null then
    if eligible<=0 or eligible<voucher.gia_tri_don_toi_thieu then raise exception 'VOUCHER_MINIMUM_NOT_MET'; end if;
    discount:=case voucher.loai_giam when 'PHAN_TRAM' then round(eligible*voucher.gia_tri_giam/100,2) else round(voucher.gia_tri_giam,2) end;
    if voucher.loai_giam='PHAN_TRAM' and voucher.giam_toi_da is not null then discount:=least(discount,voucher.giam_toi_da); end if;
    discount:=least(discount,eligible);
  end if;
  for item in select l.value,p.ma_loai_sp,p.sku from jsonb_array_elements(p_lines) with ordinality l(value,ordinal)
      join public."SAN_PHAM" p on p.sku=l.value->>'sku' order by l.ordinal loop
    if (case when voucher.pham_vi_san_pham='SAN_PHAM' then exists(
      select 1 from public."KHUYEN_MAI_SAN_PHAM" s where s.ma_voucher=p_voucher and s.sku=item.sku)
      else voucher.ma_loai_sp_ap_dung is null or item.ma_loai_sp=voucher.ma_loai_sp_ap_dung end) then
      cumulative:=cumulative+(item.value->>'gross_total')::numeric;
    end if;
    next_discount:=case when eligible=0 then 0 else round(discount*cumulative/eligible,2) end;
    items:=items||jsonb_build_array(item.value||jsonb_build_object('category_id',item.ma_loai_sp,
      'discount',(next_discount-assigned)::numeric(18,2)::text,'tax_rate','10.00','tax_amount','0.00',
      'line_total',((item.value->>'gross_total')::numeric-next_discount+assigned)::numeric(18,2)::text));
    assigned:=next_discount;
  end loop;
  return jsonb_build_object('discount',discount::numeric(18,2)::text,'items',items);
end $$;

-- Preserve installed stock/invoice/idempotency code, add audience validation under
-- its existing voucher lock. Canceled uses still count, matching the documented policy.
do $upgrade$
declare signature text; source text; anchor text;
begin
  foreach signature in array array[
    'public.customer_checkout_v2(text,jsonb,uuid,boolean,text,text,numeric,text,integer,text,text)',
    'public.customer_checkout_multi_warehouse_v1(text,jsonb,uuid,boolean,text,text,numeric,text,integer,text,text)',
    'public.customer_checkout_fulfillment_v1(text,jsonb,uuid,boolean,text,text,numeric,text,integer,text,text)'
  ] loop
    source:=replace(pg_get_functiondef(signature::regprocedure),E'\r\n',E'\n');
    if strpos(source,'voucher_customer_eligible_v1')=0 then
      anchor:='v_voucher_id := v_voucher.ma_voucher;';
      if strpos(source,anchor)=0 then raise exception 'Missing voucher guard in %',signature; end if;
      source:=replace(source,anchor,anchor||E'\n        IF NOT customer_order_private.voucher_customer_eligible_v1(v_voucher_id,p_customer_id) THEN RAISE EXCEPTION ''VOUCHER_NOT_AVAILABLE''; END IF;');
    end if;
    source:=replace(source,' AND u.trang_thai=''DA_AP_DUNG''','');
    execute source;
  end loop;
  signature:='public.admin_operation_v1(text,text,text,uuid,text,jsonb)';
  source:=pg_get_functiondef(signature::regprocedure);
  if strpos(source,'voucher_customer_eligible_v1')=0 then
    anchor:='voucher_id:=voucher.ma_voucher;';
    if strpos(source,anchor)=0 then raise exception 'Missing counter voucher guard'; end if;
    source:=replace(source,anchor,anchor||E'\n    if not customer_order_private.voucher_customer_eligible_v1(voucher_id,body->>''customer_id'') then raise exception ''VOUCHER_UNAVAILABLE''; end if;');
    execute source;
  end if;
  -- Older deployed backends retain their response shape, but must also hide
  -- private rules and use the same canceled-use policy.
  foreach signature in array array['public.customer_voucher_choices_v1(text,text)','public.customer_voucher_choices_v2(text,text)'] loop
    source:=pg_get_functiondef(signature::regprocedure);
    if strpos(source,'voucher_customer_eligible_v1')=0 then
      anchor:='where v.trang_thai=''HOAT_DONG'' and c.trang_thai=''HOAT_DONG''';
      if strpos(source,anchor)=0 then raise exception 'Missing legacy choices guard in %',signature; end if;
      source:=replace(source,anchor,anchor||' and customer_order_private.voucher_customer_eligible_v1(v.ma_voucher,p_customer_id)');
    end if;
    source:=replace(source,'where u.trang_thai=''DA_AP_DUNG'' group by u.ma_voucher','group by u.ma_voucher');
    execute source;
  end loop;
end $upgrade$;

create or replace function public.customer_voucher_choices_v3(p_customer_id text,p_timezone text default 'Asia/Ho_Chi_Minh')
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
  if not exists(select 1 from pg_catalog.pg_timezone_names where name=p_timezone) then
    return jsonb_build_object('error',jsonb_build_object('code','ORDER_CONFIGURATION_REQUIRED'));
  end if;
  if not exists(select 1 from public."KHACH_HANG" where ma_kh=p_customer_id and luu_tru_luc is null) then
    return jsonb_build_object('error',jsonb_build_object('code','AUTH_CUSTOMER_UNAVAILABLE'));
  end if;
  with usage as (
    select u.ma_voucher,count(*) total,count(*) filter(where d.ma_kh=p_customer_id) own
    from public."SU_DUNG_VOUCHER" u join public."DON_HANG" d using(ma_donhang) group by u.ma_voucher
  ), choices as (
    select v.ma_code code,v.ma_loai_sp_ap_dung category_id,v.loai_giam discount_type,
      v.gia_tri_giam::numeric(18,2)::text discount_value,v.gia_tri_don_toi_thieu::numeric(18,2)::text minimum_order,
      v.giam_toi_da::numeric(18,2)::text maximum_discount,
      c.ngay_bat_dau at time zone p_timezone starts_at,c.ngay_ket_thuc at time zone p_timezone expires_at,
      case when v.pham_vi_san_pham='SAN_PHAM' then coalesce((select jsonb_agg(s.sku order by s.sku)
        from public."KHUYEN_MAI_SAN_PHAM" s where s.ma_voucher=v.ma_voucher),'[]') else null end product_skus,
      case v.doi_tuong_ap_dung when 'CA_NHAN' then 'Ưu đãi dành riêng cho bạn'
        when 'HANG_KHACH' then 'Ưu đãi theo hạng khách hàng' else null end audience_label,
      case when timezone(p_timezone,statement_timestamp())<c.ngay_bat_dau then 'NOT_STARTED'
        when timezone(p_timezone,statement_timestamp())>c.ngay_ket_thuc then 'EXPIRED'
        when coalesce(u.total,0)>=v.gioi_han_tong_luot then 'LIMIT_REACHED'
        when coalesce(u.own,0)>=v.gioi_han_moi_khach then 'CUSTOMER_LIMIT_REACHED' else null end unavailable_reason
    from public."VOUCHER" v join public."CHUONG_TRINH_KHUYEN_MAI" c using(ma_ctkm) left join usage u using(ma_voucher)
    where v.trang_thai='HOAT_DONG' and c.trang_thai='HOAT_DONG'
      and customer_order_private.voucher_customer_eligible_v1(v.ma_voucher,p_customer_id)
  ), limited as (select * from choices order by unavailable_reason is not null,expires_at desc,code limit 50)
  select coalesce(jsonb_agg(to_jsonb(limited) order by unavailable_reason is not null,expires_at desc,code),'[]') into result from limited;
  return jsonb_build_object('items',result);
end $$;

create or replace function customer_order_private.promotion_staff_allowed_v1(p_account text)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public."TAI_KHOAN" a join public."NHAN_VIEN" n using(ma_nhan_vien)
    where a.ma_tk=p_account and a.trang_thai=1 and n.trang_thai=1 and n.loai_nhan_vien='NHAN_VIEN');
$$;

create or replace function public.staff_promotion_rule_read_v1(p_account_id text,p_voucher_id integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v public."VOUCHER"%rowtype;
begin
  if not customer_order_private.promotion_staff_allowed_v1(p_account_id) then
    return jsonb_build_object('error',jsonb_build_object('code','FORBIDDEN'));
  end if;
  select * into v from public."VOUCHER" where ma_voucher=p_voucher_id;
  if not found then return jsonb_build_object('error',jsonb_build_object('code','NOT_FOUND')); end if;
  return jsonb_build_object('voucher',to_jsonb(v)||jsonb_build_object(
    'gia_tri_giam',v.gia_tri_giam::numeric(18,2)::text,'giam_toi_da',v.giam_toi_da::numeric(18,2)::text,
    'gia_tri_don_toi_thieu',v.gia_tri_don_toi_thieu::numeric(18,2)::text),
    'product_skus',coalesce((select jsonb_agg(sku order by sku) from public."KHUYEN_MAI_SAN_PHAM" where ma_voucher=p_voucher_id),'[]'),
    'customer_ids',coalesce((select jsonb_agg(ma_kh order by ma_kh) from public."KHUYEN_MAI_KHACH_HANG" where ma_voucher=p_voucher_id),'[]'),
    'tier_ids',coalesce((select jsonb_agg(ma_hang order by ma_hang) from public."KHUYEN_MAI_HANG_KHACH" where ma_voucher=p_voucher_id),'[]'));
end $$;

create or replace function public.staff_promotion_rule_save_v1(p_account_id text,p_voucher_id integer,p_payload jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v public."VOUCHER"%rowtype; doc jsonb; key text; id integer; selected jsonb;
begin
  if not customer_order_private.promotion_staff_allowed_v1(p_account_id) then
    return jsonb_build_object('error',jsonb_build_object('code','FORBIDDEN'));
  end if;
  doc:=p_payload->'voucher';
  if jsonb_typeof(doc) is distinct from 'object' then raise exception 'VALIDATION_ERROR'; end if;
  foreach key in array array['product_skus','customer_ids','tier_ids'] loop
    selected:=p_payload->key;
    if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>100
      or exists(select 1 from jsonb_array_elements(selected) x where jsonb_typeof(x)<>'string' or length(btrim(x#>>'{}')) not between 1 and 100)
      or (select count(*)<>count(distinct x) from jsonb_array_elements_text(selected) x) then raise exception 'VALIDATION_ERROR'; end if;
  end loop;
  v:=jsonb_populate_record(null::public."VOUCHER",doc);
  v.pham_vi_san_pham:=coalesce(v.pham_vi_san_pham,'THEO_LOAI');
  v.doi_tuong_ap_dung:=coalesce(v.doi_tuong_ap_dung,'TAT_CA');
  if (v.pham_vi_san_pham='SAN_PHAM')<>(jsonb_array_length(p_payload->'product_skus')>0)
    or (v.doi_tuong_ap_dung='CA_NHAN')<>(jsonb_array_length(p_payload->'customer_ids')>0)
    or (v.doi_tuong_ap_dung='HANG_KHACH')<>(jsonb_array_length(p_payload->'tier_ids')>0)
    or exists(select 1 from jsonb_array_elements_text(p_payload->'customer_ids') x
      where not exists(select 1 from public."KHACH_HANG" c where c.ma_kh=x and c.luu_tru_luc is null))
    or exists(select 1 from jsonb_array_elements_text(p_payload->'tier_ids') x
      where not exists(select 1 from public."HANG_KHACH_HANG" h where h.ma_hang=x and h.trang_thai=1)) then raise exception 'VALIDATION_ERROR'; end if;
  if p_voucher_id is null then
    insert into public."VOUCHER"(ma_ctkm,ma_code,loai_giam,gia_tri_giam,giam_toi_da,gia_tri_don_toi_thieu,
      gioi_han_tong_luot,gioi_han_moi_khach,trang_thai,ngay_tao,ma_loai_sp_ap_dung,pham_vi_san_pham,doi_tuong_ap_dung,so_thang_xet_hang)
    values(v.ma_ctkm,upper(btrim(v.ma_code)),v.loai_giam,v.gia_tri_giam,v.giam_toi_da,coalesce(v.gia_tri_don_toi_thieu,0),
      v.gioi_han_tong_luot,coalesce(v.gioi_han_moi_khach,1),coalesce(v.trang_thai,'HOAT_DONG'),timezone('UTC',statement_timestamp()),
      v.ma_loai_sp_ap_dung,v.pham_vi_san_pham,v.doi_tuong_ap_dung,v.so_thang_xet_hang) returning ma_voucher into id;
  else
    perform 1 from public."VOUCHER" where ma_voucher=p_voucher_id for update;
    if not found then return jsonb_build_object('error',jsonb_build_object('code','NOT_FOUND')); end if;
    id:=p_voucher_id;
    update public."VOUCHER" set ma_ctkm=v.ma_ctkm,ma_code=upper(btrim(v.ma_code)),loai_giam=v.loai_giam,
      gia_tri_giam=v.gia_tri_giam,giam_toi_da=v.giam_toi_da,gia_tri_don_toi_thieu=coalesce(v.gia_tri_don_toi_thieu,0),
      gioi_han_tong_luot=v.gioi_han_tong_luot,gioi_han_moi_khach=coalesce(v.gioi_han_moi_khach,1),trang_thai=coalesce(v.trang_thai,'HOAT_DONG'),
      ma_loai_sp_ap_dung=v.ma_loai_sp_ap_dung,pham_vi_san_pham=v.pham_vi_san_pham,doi_tuong_ap_dung=v.doi_tuong_ap_dung,
      so_thang_xet_hang=v.so_thang_xet_hang where ma_voucher=id;
  end if;
  delete from public."KHUYEN_MAI_SAN_PHAM" where ma_voucher=id;
  delete from public."KHUYEN_MAI_KHACH_HANG" where ma_voucher=id;
  delete from public."KHUYEN_MAI_HANG_KHACH" where ma_voucher=id;
  insert into public."KHUYEN_MAI_SAN_PHAM" select id,x from jsonb_array_elements_text(p_payload->'product_skus') x;
  insert into public."KHUYEN_MAI_KHACH_HANG" select id,x from jsonb_array_elements_text(p_payload->'customer_ids') x;
  insert into public."KHUYEN_MAI_HANG_KHACH" select id,x from jsonb_array_elements_text(p_payload->'tier_ids') x;
  return public.staff_promotion_rule_read_v1(p_account_id,id);
exception
  when unique_violation then return jsonb_build_object('error',jsonb_build_object('code','DUPLICATE_CODE'));
  when check_violation or foreign_key_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    return jsonb_build_object('error',jsonb_build_object('code','VALIDATION_ERROR'));
  when raise_exception then
    if sqlerrm='VALIDATION_ERROR' then return jsonb_build_object('error',jsonb_build_object('code','VALIDATION_ERROR')); end if;
    raise;
end $$;

revoke all on function customer_order_private.customer_spending_v1(text,integer),
  customer_order_private.customer_tier_v1(text,integer),customer_order_private.voucher_customer_eligible_v1(integer,text),
  customer_order_private.promotion_staff_allowed_v1(text),public.customer_voucher_choices_v3(text,text),
  public.staff_promotion_rule_read_v1(text,integer),public.staff_promotion_rule_save_v1(text,integer,jsonb)
  from public,anon,authenticated;
grant execute on function customer_order_private.customer_spending_v1(text,integer),
  customer_order_private.customer_tier_v1(text,integer),customer_order_private.voucher_customer_eligible_v1(integer,text),
  customer_order_private.promotion_staff_allowed_v1(text),public.customer_voucher_choices_v3(text,text),
  public.staff_promotion_rule_read_v1(text,integer),public.staff_promotion_rule_save_v1(text,integer,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
