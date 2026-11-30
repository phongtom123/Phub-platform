-- Receiving records purchase costs and stock only. Product selling prices are
-- maintained explicitly by staff. Keep all historical pricing inputs intact.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

-- Stops automatic sale-price writes from every receipt-confirmation entrypoint,
-- including older application versions that still set the pricing flag.
drop trigger if exists confirm_receipt_prices on public."PHIEU_NHAP";

do $upgrade$
declare
 definition text;
 old_guard text := $guard$ if p_action='confirm' then
  if p_body->>'pricing_version' is distinct from public.receipt_pricing_preview_v1(p_actor,p_id)->>'version' then raise exception 'PRICING_CHANGED'; end if;
  perform set_config('phub.apply_receipt_prices','on',true);
 end if;$guard$;
 marker text := '-- Sale prices are maintained directly on products, independently of receiving.';
begin
 old_guard := replace(old_guard, E'\r\n', E'\n');
 definition := replace(pg_get_functiondef('public.priced_receipt_v1(text,text,text,uuid,integer,jsonb)'::regprocedure), E'\r\n', E'\n');
 if strpos(definition, old_guard) > 0 then
  execute replace(definition, old_guard, marker);
 elsif strpos(definition, marker) = 0 then
  raise exception 'Unexpected receipt pricing function; no changes applied';
 end if;
end $upgrade$;

-- Retain stock locks, state/version guards, idempotency and snapshot freezing.
-- No price, quantity, receipt or historical snapshot is changed by this upgrade.
notify pgrst, 'reload schema';
commit;
