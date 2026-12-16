# PlateIntel / Car AI — Product Roadmap (All Phase 4 Differentiators Shipped)

All 8 strategic differentiators and launch upgrades are now implemented across the React/Android app, Supabase Edge Functions, and Postgres migrations.

---

## Shipped Differentiators & Upgrades

1. **Unified Chronological "Life Story" Timeline**
   - `src/components/VehicleTimeline.tsx` — merges DVLA registration, DVSA MOT & mileage progression, V5C/keeper/colour/plate changes, Experian AutoCheck events, SalvageGuide lots, and dated historical adverts/auctions into one filterable timeline with quick-flip alerts.
2. **True-Cost Valuation + "Max Safe Offer" & 1-Tap WhatsApp Negotiator**
   - `src/components/ValuationOfferCard.tsx` — live Auto Trader Retail/Private/Part-Ex/Trade valuations via One Auto API, toggleable UK repair/advisory/write-off deductions, live Max Safe Offer (£), Deal Verdict, and 1-tap WhatsApp/Copy negotiation script.
3. **Complete Official UK Provenance Bundle (Experian AutoCheck)**
   - `supabase/functions/vehicle-provenance/index.ts`, `src/components/ProvenanceCard.tsx`, `supabase/migrations/20261215120000_vehicle_provenance_cache.sql` — Outstanding Finance, Stolen (PNC), MIAFTR Insurance Write-Off, Scrap/Import/Export, Keepers, Plate & Colour changes with Sandbox Mode safeguard.
4. **Decoupled ~2-Second Fast `top_3_checks`**
   - `supabase/functions/vehicle-quick-checks/index.ts` — fires immediately after DVLA/MOT returns so actionable technician priorities populate in ~2s while deep OSINT & Vision OCR stream in behind it.
5. **On-Site Viewing Co-Pilot**
   - `supabase/functions/viewing-copilot/index.ts`, `src/components/ViewingCopilotCard.tsx`, `src/lib/viewingCopilot.ts` — persistent interactive pass/issue inspection checklist + notes per VRM, AI Advert Cross-Check (contradictions vs DVLA/MOT/V5C + seller questions), and Viewing Photo AI Diagnosis (dashboard lights, tyres, brakes, faults with £ UK repair cost estimates).
6. **Forecourt & Auction Radar + Trade Watchlist (Trade Pro B2B)**
   - `src/components/ForecourtRadar.tsx`, `src/lib/tradeWatchlist.ts` — side-by-side ranked shortlist with Buy Score (0–100), sorting by Buy Score / Lowest Risk / Margin / MOT Pass %, 1-tap CSV auction sheet export, and persistent Trade Watchlist.
7. **Branded 2-Page Shareable PDF Report**
   - `src/lib/pdfReport.ts` — printable/shareable A4 Car AI executive dossier with UK plate header, verdict, KPIs, 3 Main Things to Look For, Provenance, Valuation, MOT history table, and timeline highlights.
8. **Automated Paid Unlock & Subscriptions (Stripe Web + Google Play Android)**
   - `supabase/migrations/20261215150000_profiles_and_subscriptions.sql` (strict RLS `profiles` + `billing_events` idempotency)
   - `supabase/functions/billing-checkout/index.ts` (Stripe Checkout sessions)
   - `supabase/functions/stripe-webhook/index.ts` (HMAC-SHA256 verified webhook updating `profiles.plan_tier`)
   - `supabase/functions/verify-play-purchase/index.ts` (Google Play Developer API receipt verification)
   - `src/components/PaywallModal.tsx` & `src/lib/billing.ts`
