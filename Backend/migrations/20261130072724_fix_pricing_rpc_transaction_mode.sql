-- PostgREST runs STABLE RPCs in READ ONLY transactions even for POST.
-- Pricing reads call pricing_actor -> warehouse_actor -> staff_actor, which
-- locks the active account/employee with FOR SHARE. Keep that authorization
-- lock and allow it in the RPC transaction. These functions still only read
-- business data; no receipt snapshot, stock or selling price is updated.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

alter function public.pricing_context_v1(text, text) volatile;
alter function public.receipt_pricing_preview_v1(text, integer) volatile;

-- ALTER FUNCTION preserves bodies, SECURITY INVOKER and service-only grants.
notify pgrst, 'reload schema';
commit;
