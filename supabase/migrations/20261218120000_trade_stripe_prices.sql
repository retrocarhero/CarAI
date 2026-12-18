-- ============================================================================
-- Car AI — Attach Founder-Approved Stripe Price IDs to B2B Trade Packages
-- Idempotent, additive update. Run AFTER 20261218000000_b2b_trade_platform.sql.
-- NOTE: stripe_price_id values are public Stripe identifiers (not secrets).
-- Access remains strictly restricted to manually APPROVED dealer organisations.
-- ============================================================================

update public.trade_packages
set stripe_price_id = 'price_1Uo3hHB91G9T2wg8cgcEZydK',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_payg_10';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hIB91G9T2wg8FrS5fLbN',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_payg_30';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hJB91G9T2wg8aOPTTxOv',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_payg_100';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hKB91G9T2wg8fGUjK4zn',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_sub_10';

update public.trade_packages
set stripe_price_id = 'price_1Uo3hLB91G9T2wg8VbkwEZdH',
    status = 'approved',
    is_purchasable = true,
    founder_approved_at = coalesce(founder_approved_at, now()),
    updated_at = now()
where id = 'trade_sub_30';

-- Enable live B2B billing once you have also set TRADE_LIVE_BILLING_ENABLED=true
-- in supabase/.env and pushed secrets (uncomment when ready to accept live card payments):
-- update public.trade_pricing_settings set live_billing_enabled = true, updated_at = now() where id = 1;
