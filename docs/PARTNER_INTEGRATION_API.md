# Car AI — External Partner Integration API

Reusable server-to-server integration API allowing authorised automotive software platforms (starting with **DealShield** and open to future DMS, appraisal, or compliance platforms) to connect approved Car AI trade dealerships without merging repositories or databases.

## 1. Architecture & Source-of-Truth Guarantees

- **Separate repositories & Supabase projects:** Partner backends call Car AI strictly over HTTPS via the `partner-api` Supabase Edge Function (`https://wlasaanktgsnwaxesbqj.supabase.co/functions/v1/partner-api`).
- **Car AI remains the single source of truth** for:
  - Dealership registration, Companies House checks, and manual trade approval (`dealer_organisations`).
  - Centrally configured trade pricing, 40% contribution margin enforcement, and Stripe billing (`trade_packages`, `trade_pricing_settings`, `stripe-webhook`).
  - FIFO credit batches, expiry, atomic reservations, automatic failure refunds, and immutable ledgers (`dealer_credit_batches`, `dealer_credit_ledger`).
  - Vehicle report generation (`trade-report`), verified supplier records vs. AI advisory separation, and supplier licensing flags (`licensing_flags`).
- **Report purchases are strictly optional:** Partner apps can call `identify_vehicle` (free DVLA/DVSA lookup, `0` credits) and `catalog` without buying or triggering any paid report. Paid report generation only occurs when explicitly requested via `generate_report` by an authorised role (`owner`, `manager`, or `buyer`).
- **Dealership-level isolation:** Every request is scoped to `(partner_client_id, external_dealer_id)` → single approved `organisation_id`. A partner can never read or modify reports, credits, or links belonging to another dealership or partner.

---

## 2. Authentication & Security Model

| Layer | Mechanism |
| --- | --- |
| **Partner client auth (server-to-server only)** | Send header `X-CarAI-Partner-Key: cai_pk_<48 hex chars>` (or `Authorization: Bearer cai_pk_...`). Only the SHA-256 hash is stored in `integration_partner_clients`. **Never expose this key in browser/mobile clients.** |
| **Hourly rate limiting** | Enforced per partner client via `check_partner_rate_limit` RPC (default `600 req/hr`, configurable per partner). |
| **Dealership consent / linking** | An approved Car AI dealership `owner` or `manager` generates a single-use, 15-minute `cai_link_...` Connect Token in **Car AI Trade Dashboard → Business Profile → Connected software platforms** (or via `trade-account` `create_integration_token`), then pastes it into DealShield. DealShield exchanges it server-side via `connect_dealer`. Alternatively, a Car AI admin can link an approved dealership via `trade-admin` `admin_link_dealer`. |
| **Scope enforcement** | Every endpoint checks the intersection of `integration_partner_clients.allowed_scopes` and `integration_dealer_links.granted_scopes`: `dealers:connect`, `catalog:read`, `vehicles:identify`, `reports:read`, `reports:generate`, `billing:checkout`. |
| **Staff role enforcement** | Pass `actor: { externalUserId, email, name, role }` (or `externalRole`). If `actor.email` matches a Car AI `dealer_memberships` record for the linked dealership: (1) **revoked** staff are hard-blocked (`403 STAFF_REVOKED`), and (2) **active** staff use their authoritative Car AI role (cannot self-escalate). For DealShield delegated staff without a Car AI membership, roles map with least privilege: `owner` → `owner`, `admin` → `manager` (billing/disconnect/reports), `manager` → `buyer` (reports only — **cannot purchase credits or disconnect**), `sales` / `inspector` → `viewer` (**read-only** — cannot spend or purchase credits unless explicitly promoted in Car AI). |
| **Redirect URL allowlist** | Two strictly separated allowlists: `allowed_redirect_origins` accepts **verified production HTTPS origins only** (never loopback/HTTP), while `sandbox_redirect_origins` (e.g. `http://127.0.0.1:3000`) is **only** consulted when live trade billing is disabled (`sandbox` mode) and rejected automatically once live billing is active. Omitting redirect URLs falls back safely to `https://carintelligence.co.uk/trade/dashboard`. |

---

## 3. Calling Convention

Base URL:

```text
https://wlasaanktgsnwaxesbqj.supabase.co/functions/v1/partner-api
```

Required headers on every request:

```http
X-CarAI-Partner-Key: cai_pk_<partner_secret>
Content-Type: application/json
```

All 11 operations support **both**:
1. **REST sub-paths** (e.g. `POST /v1/reports`, `GET /v1/reports/{reportId}?externalDealerId=...`), and
2. **Action dispatch** (`POST /` with `{ "action": "generate_report", ... }`).

`externalDealerId` can be supplied in the JSON body, URL path (where applicable), query parameter `?externalDealerId=...`, or `X-CarAI-External-Dealer-Id` header.

---

## 4. Endpoints Reference

| # | Action | REST Route | Required Scope | Allowed Staff Roles | Credit Impact |
| --- | --- | --- | --- | --- | --- |
| 1 | `connect_dealer` | `POST /v1/dealers/connect` | `dealers:connect` | Pre-link (dealer token) | None |
| 2 | `dealer_status` | `GET /v1/dealers/{externalDealerId}` | `catalog:read` | Any (link-level) | None |
| 3 | `disconnect_dealer` | `DELETE /v1/dealers/{externalDealerId}` | `dealers:connect` | `owner`, `manager` | None |
| 4 | `catalog` | `GET /v1/catalog` | `catalog:read` | Any (link-level) | None |
| 5 | `identify_vehicle` | `POST /v1/vehicles/identify` | `vehicles:identify` | Any (link-level) | **Free (0 credits)** |
| 6 | `create_checkout` | `POST /v1/billing/checkout` | `billing:checkout` | `owner`, `manager` | Grants credits on payment |
| 7 | `create_billing_portal` | `POST /v1/billing/portal` | `billing:checkout` | `owner`, `manager` | None |
| 8 | `generate_report` | `POST /v1/reports` | `reports:generate` | `owner`, `manager`, `buyer` | **1 credit** (0 if deduplicated/reused; auto-refunded on failure) |
| 9 | `get_report` | `GET /v1/reports/{reportId}` | `reports:read` | Any (link-level) | None |
| 10 | `list_reports` | `GET /v1/reports` | `reports:read` | Any (link-level) | None |
| 11 | `associate_report` | `POST /v1/reports/{reportId}/associate` | `reports:read` | `owner`, `manager`, `buyer` | None |

---

## 5. Key Request & Response Schemas

### 5.1 Connect Dealership (`POST /v1/dealers/connect`)

**Request:**
```json
{
  "connectToken": "cai_link_...",
  "externalDealerId": "ds_dealer_42",
  "externalDealerName": "Apex Motors Ltd"
}
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "connection": {
    "linkId": "uuid",
    "partnerSlug": "dealshield",
    "externalDealerId": "ds_dealer_42",
    "organisationId": "uuid",
    "legalName": "Apex Motors Ltd",
    "tradingName": "Apex Motors",
    "verificationStatus": "approved",
    "grantedScopes": ["catalog:read", "vehicles:identify", "reports:read", "reports:generate", "billing:checkout"]
  }
}
```

### 5.2 Trade Pricing, Report Types & Credits (`GET /v1/catalog?externalDealerId=ds_dealer_42`)

**Response (`200 OK`):**
```json
{
  "success": true,
  "billing": {
    "mode": "sandbox",
    "checkoutEnabled": true,
    "currency": "GBP",
    "pricesExVat": true
  },
  "credits": {
    "availableCredits": 10,
    "earliestExpiry": "2027-06-15T12:00:00.000Z",
    "activeBatches": [
      {
        "batchId": "uuid",
        "sourceType": "bundle_purchase",
        "packageId": "trade_payg_10",
        "creditsRemaining": 10,
        "expiresAt": "2027-06-15T12:00:00.000Z"
      }
    ]
  },
  "reportTypes": [
    {
      "id": "current_comprehensive",
      "name": "Car AI Comprehensive Trade Report",
      "available": true,
      "creditsRequired": 1,
      "includedFeeds": [
        { "id": "autocheck", "name": "One Auto — AutoCheck (Experian)", "provider": "One Auto API", "category": "provenance" }
      ]
    }
  ],
  "packages": [
    {
      "id": "trade_payg_10",
      "name": "10 Trade Reports",
      "packageType": "payg_bundle",
      "reportTier": "current_comprehensive",
      "credits": 10,
      "priceExVatPence": 8490,
      "pricePerReportExVatPence": 849,
      "currency": "GBP",
      "billingInterval": null,
      "creditExpiryDays": 180,
      "status": "approved",
      "purchasable": true
    }
  ],
  "licensing": {
    "downloadEnabled": false,
    "shareEnabled": false,
    "aiFollowupEnabled": false,
    "reuseEnabled": false
  }
}
```

### 5.3 Free Vehicle Identification (`POST /v1/vehicles/identify`)

Zero credits deducted. Also returns up to 3 recent completed/partial Car AI reports this dealership already owns for the same VRM so DealShield can offer "View existing report" before offering to purchase a new one.

**Request:**
```json
{
  "externalDealerId": "ds_dealer_42",
  "vrm": "YN67 KXF"
}
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "vrm": "YN67 KXF",
  "normalisedVrm": "YN67KXF",
  "creditDeducted": false,
  "vehicle": { "dvla": { "...": "..." }, "dvsa": { "...": "..." } },
  "existingDealershipReports": [
    {
      "reportId": "uuid",
      "status": "completed",
      "createdAt": "2026-12-19T10:12:00.000Z",
      "completedAt": "2026-12-19T10:12:08.000Z"
    }
  ]
}
```

### 5.4 Purchase Credits via Existing Stripe Billing (`POST /v1/billing/checkout`)

**Request:**
```json
{
  "externalDealerId": "ds_dealer_42",
  "packageId": "trade_payg_10",
  "idempotencyKey": "ds_checkout_42_20261219_01",
  "successUrl": "https://app.dealshield.co.uk/settings/car-ai?checkout=success",
  "cancelUrl": "https://app.dealshield.co.uk/settings/car-ai?checkout=cancelled",
  "actor": {
    "externalUserId": "ds_user_7",
    "email": "manager@apexmotors.co.uk",
    "role": "manager"
  }
}
```

**Response (`200 OK`):**
```json
{
  "success": true,
  "sessionId": "cs_test_...",
  "checkoutUrl": "https://checkout.stripe.com/...",
  "expiresAt": "2026-12-20T10:00:00.000Z",
  "sandboxMode": true
}
```

When the dealer completes payment on Stripe, Car AI's existing `stripe-webhook` automatically credits the dealership's FIFO batch and records the invoice in `dealer_invoices`. DealShield then refreshes credits via `GET /v1/dealers/{externalDealerId}` or `GET /v1/catalog`.

### 5.5 Generate Paid Report (`POST /v1/reports`) — 3-Layer Duplicate Protection

**Request:**
```json
{
  "externalDealerId": "ds_dealer_42",
  "vrm": "YN67 KXF",
  "idempotencyKey": "ds_insp_9012_carai_v1",
  "externalVehicleId": "ds_veh_551",
  "externalRecordType": "inspection",
  "externalReference": "INSP-2026-00912",
  "reuseRecentHours": 24,
  "forceNew": false,
  "actor": {
    "externalUserId": "ds_user_12",
    "email": "buyer@apexmotors.co.uk",
    "name": "Alex Reid",
    "role": "buyer"
  }
}
```

**How duplicate charges and repeat reports are prevented:**
1. **Layer 1 (`idempotencyKey`, required 8–120 chars):** If `(partner_client_id, organisation_id, idempotency_key)` already exists, Car AI immediately returns the existing report with `deduplicated: true, creditDeducted: false`.
2. **Layer 2 (`reuseRecentHours`, default `24`, max `168`):** Unless `forceNew: true` (or `reuseRecentHours: 0`), if this dealership already has a `completed` or `partial` report for the same `normalisedVrm` within the window, Car AI attaches the `externalVehicleId` association and returns that report with `reusedRecentReport: true, creditDeducted: false`.
3. **Layer 3 (Atomic credit reserve/commit/refund in `trade-report`):** Even under concurrent retries, `reserve_dealer_credit` uses the scoped `requestId` (`partner:<slug>:<orgId>:<idempotencyKey>`) as an atomic unique lock; if upstream data retrieval fails, `refund_dealer_credit` automatically refunds the reserved credit.

**Response (`200 OK`):**
```json
{
  "success": true,
  "deduplicated": false,
  "reusedRecentReport": false,
  "creditDeducted": true,
  "creditsRemaining": 9,
  "report": {
    "reportId": "uuid",
    "vrm": "YN67 KXF",
    "normalisedVrm": "YN67KXF",
    "make": "BMW",
    "model": "M3",
    "yearOfManufacture": 2017,
    "status": "completed",
    "createdAt": "2026-12-19T12:00:00.000Z",
    "completedAt": "2026-12-19T12:00:07.000Z",
    "providerErrors": [],
    "associations": [
      {
        "externalVehicleId": "ds_veh_551",
        "externalRecordType": "inspection",
        "externalReference": "INSP-2026-00912",
        "idempotencyKey": "ds_insp_9012_carai_v1",
        "associatedAt": "2026-12-19T12:00:07.000Z"
      }
    ],
    "verifiedSupplierData": {
      "dvla": {},
      "dvsa": {},
      "provenance": {},
      "provenanceMeta": {},
      "valuation": {},
      "salvage": {},
      "mileageUsed": 42150,
      "mileageAssumed": false,
      "sandboxNotices": []
    },
    "aiAdvisoryData": {
      "advisoryOnly": true,
      "quickTop3Checks": [],
      "aiBuyingGuide": {},
      "osint": {}
    },
    "licensing": {
      "downloadEnabled": false,
      "shareEnabled": false,
      "aiFollowupEnabled": false,
      "reuseEnabled": false,
      "permittedUse": "Internal dealership appraisal only. Do not redistribute, resell, or permanently mirror supplier data outside confirmed Car AI supplier licensing terms."
    }
  }
}
```

### 5.6 Retrieve / List / Associate Reports

- `GET /v1/reports/{reportId}?externalDealerId=ds_dealer_42` — Returns full projected report (scoped strictly to the linked dealership).
- `GET /v1/reports?externalDealerId=ds_dealer_42&vrm=YN67KXF&externalVehicleId=ds_veh_551&status=completed&limit=25` — Lists summaries + associations.
- `POST /v1/reports/{reportId}/associate` — Links an already-purchased Car AI report to an additional DealShield vehicle/inspection record without spending credits.

---

## 6. Common Error Codes

| HTTP | `code` | Meaning |
| --- | --- | --- |
| `400` | `INVALID_VRM` / `IDEMPOTENCY_KEY_REQUIRED` / `INVALID_REDIRECT_URL` / `ACTOR_REQUIRED` | Malformed request input |
| `401` | `PARTNER_AUTH_REQUIRED` / `INVALID_PARTNER_KEY` | Missing or invalid `X-CarAI-Partner-Key` |
| `402` | `INSUFFICIENT_CREDITS` | Dealership has `0` active credits; prompt optional top-up via `create_checkout` |
| `403` | `PARTNER_INACTIVE` / `DEALER_NOT_APPROVED` / `SCOPE_DENIED` / `STAFF_REVOKED` / `INSUFFICIENT_ROLE` / `PACKAGE_NOT_APPROVED` | Authorisation or account approval block |
| `404` | `DEALER_NOT_CONNECTED` / `REPORT_NOT_FOUND` / `PACKAGE_NOT_FOUND` | Unknown link or resource for this dealership |
| `409` | `MARGIN_FLOOR_BLOCKED` | Package margin below Car AI minimum contribution margin |
| `429` | `PARTNER_RATE_LIMITED` | Partner client hourly rate limit exceeded |
| `503` | `LIVE_BILLING_PAUSED` / `PRICE_NOT_CONFIGURED` | Trade live billing still paused in sandbox mode or package missing Stripe Price ID |

---

## 7. Admin Onboarding Actions (`trade-admin`)

Car AI admins provision and manage external software partners via existing `trade-admin` Edge Function actions:

- `create_partner_client` — Registers a partner (`slug`, `name`, `allowedScopes`, `allowedRedirectOrigins`, `rateLimitPerHour`, `contactEmail`) and returns its `cai_pk_...` API key **once**.
- `list_partner_clients` — Lists all partners (prefix only, never hashes) and active dealer link counts.
- `rotate_partner_key` — Immediately replaces a partner's API key hash and returns the new key **once**.
- `update_partner_client` — Updates `partnerStatus` (`active`/`suspended`/`revoked`), `allowedScopes`, `allowedRedirectOrigins`, `rateLimitPerHour`, or `webhookUrl`.
- `admin_link_dealer` — Manually links an already-approved `organisationId` to a partner + `externalDealerId`.

---

## 8. Supplier Data Licensing Rules for Partners

Every report response includes a `licensing` block derived from Car AI's per-organisation `licensing_flags` (defaulting to conservative `false` until supplier agreements are confirmed):

- Render `verifiedSupplierData` and `aiAdvisoryData` in clearly separated UI sections; never present AI guidance as verified supplier fact.
- Never display missing or errored provider lookups (`providerErrors`) as "clear" or "passed".
- Gate PDF export, customer sharing, and long-term caching behind `licensing.downloadEnabled`, `licensing.shareEnabled`, and `licensing.reuseEnabled`. Store only Car AI's `reportId`, `vrm`, `status`, and timestamps in DealShield's own database, and fetch full report content on demand from `GET /v1/reports/{reportId}` until supplier caching/redistribution terms are confirmed.

---

## 9. Verified DealShield Integration Requirements

- **DealShield Repository:** `https://github.com/retrocarhero/dealshield` (Next.js App Router, TypeScript, React)
- **DealShield Supabase Project:** `ptipnsbfvflixhgpyqis` (schemas: `dealshield` & `dealshield_private`, completely separate from Car AI's `wlasaanktgsnwaxesbqj`)
- **Identifier Mapping:**
  - `externalDealerId` = DealShield organisation UUID (required on every request; since DealShield users may belong to multiple organisations, DealShield's server route must always resolve and verify the user's active authorised organisation membership before calling Car AI)
  - `externalVehicleId` = DealShield vehicle UUID
  - `actor.externalUserId` = DealShield user UUID (`actor.email` + `actor.role` from the active DealShield organisation membership)
- **DealShield Role → Car AI Permission Matrix:**

| DealShield Role | Delegated Car AI Role | Free Vehicle ID & Read Reports | Generate / Associate Paid Report | Buy Credits (`create_checkout`) / Billing Portal / Disconnect |
| --- | --- | :---: | :---: | :---: |
| `owner` | `owner` | Yes | Yes | Yes |
| `admin` | `manager` | Yes | Yes | Yes |
| `manager` | `buyer` | Yes | Yes | **No** (blocked — prevents unauthorised credit purchases) |
| `sales` | `viewer` | Yes | **No** (unless granted `buyer` in Car AI) | **No** |
| `inspector` | `viewer` | Yes | **No** (unless granted `buyer` in Car AI) | **No** |

*(If the user's email matches a Car AI `dealer_memberships` row for the linked dealership, Car AI's status/role always takes precedence—revoked staff are hard-blocked with `403 STAFF_REVOKED`, and a Car AI `viewer` cannot escalate via DealShield.)*

- **Redirect Allowlist Policy:**
  - `allowed_redirect_origins`: `[]` (empty until a verified production DealShield HTTPS origin exists — never invent one or add HTTP origins here).
  - `sandbox_redirect_origins`: `["http://127.0.0.1:3000"]` (active only while trade live billing is disabled; automatically rejected if live billing is enabled).
  - DealShield Next.js server-side env vars required (never `NEXT_PUBLIC_`):
    - `CAR_AI_PARTNER_API_URL=https://wlasaanktgsnwaxesbqj.supabase.co/functions/v1/partner-api`
    - `CAR_AI_PARTNER_API_KEY=<stored securely in DealShield server env / secret manager — never committed>`
- **Recommended DealShield Storage Schema (`dealshield` / `dealshield_private`):**
  - Store connection status per organisation UUID (`car_ai_connected`, `car_ai_organisation_id`, `car_ai_connected_at` — never store `cai_link_...` tokens after exchange).
  - Store lightweight report references per vehicle UUID (`car_ai_report_id`, `vrm`, `status`, `created_at`, `completed_at`, `idempotency_key`) and fetch full report content on demand from `GET /v1/reports/{reportId}` while supplier caching/redistribution licensing flags remain `false`.
- **Supplier & Billing Readiness:**
  - Trade live billing remains **disabled** (`TRADE_LIVE_BILLING_ENABLED=false` and `trade_pricing_settings.live_billing_enabled=false`) without affecting consumer Stripe checkout (`billing-checkout`).
  - One Auto API remains on sandbox (`https://sandbox.oneautoapi.com`) until prepaid PAYG credit is topped up and approved for production.
  - Confirm One Auto / Experian / SalvageGuide / Brego commercial redistribution & retention terms before enabling `download_enabled`, `share_enabled`, or `reuse_enabled`.
