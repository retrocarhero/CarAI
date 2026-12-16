# Project Specification: PlateIntel (Multi-Plate UK Vehicle & Deep Web OSINT Scanner)

## 1. Overview
Build a fast, cross-platform UK vehicle intelligence app that captures or imports photos containing one or more vehicle registration marks (VRMs), extracts every UK plate in the frame, retrieves official DVLA Vehicle Enquiry Service (VES) and DVSA MOT History records, and executes deep web + image OSINT searches to surface forum threads, salvage/auction listings, classified adverts, and indexed photographs of each vehicle.

## 2. Target Platforms & Tech Stack
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons.
- **Mobile (Android):** Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/camera`, `@capacitor/filesystem`, `@capacitor/share`).
- **Desktop (macOS):** Progressive Web App (PWA manifest + service worker for macOS "Add to Dock" install) with responsive desktop layout, drag-and-drop file zone, and `Cmd+V` clipboard image paste. Keep Capacitor platform APIs abstracted behind a `src/lib/mediaInput.ts` service so desktop web and Android native work seamlessly.
- **Backend Proxy (Serverless):** Supabase Edge Functions (Deno/TypeScript) — **ALL third-party API keys MUST remain strictly server-side and never exist in `VITE_*` env vars.**

## 3. Core Functional Pipeline

### Stage A: Photo Capture & Multi-Plate Extraction
1. **Input Methods:**
   - Android: Native camera snap (single shot or rapid burst) + multi-image gallery picker via `@capacitor/camera`.
   - Desktop / Web: Click upload, drag-and-drop image/folder, and `Cmd+V` / `Ctrl+V` paste from clipboard.
   - Direct VRM Text Entry: Quick-input bar supporting single or comma/newline-separated batch plates (e.g., `AB12 CDE, XY65 ZZZ`).
2. **Client-Side Image Optimisation:** Resize/compress images client-side to max `1600px` longest edge (`JPEG 0.82`) before base64 upload so mobile uploads complete in <500ms.
3. **AI Vision Multi-Plate Extraction (`/api/extract-plates`):**
   - Send compressed image to `gemini-2.5-flash` with `responseMimeType: "application/json"`.
   - Prompt the model to locate **all** UK number plates visible in the image (including partial angles, dealer plates, dateless/cherished plates, NI plates, and background vehicles).
   - Return structured JSON:
     ```json
     {
       "plates": [
         {
           "rawText": "AB12 CDE",
           "normalised": "AB12CDE",
           "formatted": "AB12 CDE",
           "confidence": 0.98,
           "vehicleHint": "Silver BMW 3 Series (front bumper)",
           "ambiguousChars": false
         }
       ]
     }
     ```
4. **Triage & Confirmation Strip:**
   - Display detected plates immediately as editable pill chips with confidence badges (`High`, `Check 0/O`) and vehicle position hints so the user can fix a misread character, add a missed plate, or remove background cars before or during lookup.

### Stage B: Official DVLA VES + DVSA MOT Enrichment (`/api/vehicle-lookup`)
Run in parallel (`Promise.allSettled`) for every confirmed plate:
1. **DVLA VES API (`POST https://driver-vehicle-licensing.api.gov.uk/vehicle-enquiry/v1/vehicles`):**
   - Header: `x-api-key: process.env.DVLA_API_KEY`.
   - Extract: `make`, `colour`, `fuelType`, `engineCapacity`, `yearOfManufacture`, `monthOfFirstRegistration`, `taxStatus`, `taxDueDate`, `motStatus`, `motExpiryDate`, `dateOfLastV5CIssued`, `markedForExport`, `wheelplan`, `co2Emissions`.
2. **DVSA MOT History API (`GET https://history.mot.api.gov.uk/v1/trade/vehicles/registration/{vrm}`):**
   - Authenticate via OAuth 2.0 Client Credentials flow (`DVSA_CLIENT_ID`, `DVSA_CLIENT_SECRET`, `DVSA_TOKEN_URL`, `DVSA_SCOPE`) + `X-API-Key: process.env.DVSA_API_KEY`.
   - Cache the OAuth bearer token in memory/KV for 55 minutes to avoid redundant token requests during batch scans.
   - Extract: `model`, `primaryColour`, `firstUsedDate`, and full `motTests` array (`completedDate`, `testResult`, `expiryDate`, `odometerValue`, `odometerUnit`, `defects`).
3. **Automated Red-Flag & Anomaly Engine (Client/Edge helper):**
   - Flag **Mileage Discrepancy** if any recorded MOT odometer reading is lower than an earlier test.
   - Flag **Recent Keeper / V5C Change** if `dateOfLastV5CIssued` is within the last 90 days.
   - Flag **Export Marker**, **SORN / Untaxed**, **Expired MOT**, or **Recurring Structural/Corrosion Advisories**.

### Stage C: Deep Internet & Photo OSINT Search (`/api/vehicle-osint`)
Execute parallel web and image queries using Serper.dev (`SERPER_API_KEY`) or Brave Search API for both `"AB12 CDE"` and `"AB12CDE"`:
1. **Targeted Query Buckets:**
   - **Query 1 (Exact Web Footprint):** `"AB12 CDE" OR "AB12CDE"` (top 15 organic results).
   - **Query 2 (UK Forums & Enthusiast Boards):** `("AB12 CDE" OR "AB12CDE") (forum OR thread OR build OR owner OR spotted OR pistonheads OR m3cutters OR reddit)`
   - **Query 3 (Auctions, Salvage & Trade History):** `("AB12 CDE" OR "AB12CDE") (copart OR iaai OR synetiq OR salvage OR auction OR "collecting cars" OR "car and classic" OR autotrader OR ebay)`
   - **Query 4 (Indexed Web Photos):** Image search endpoint for `"AB12 CDE"` and `"AB12CDE"` (top 12 image results with thumbnail URL, full image URL, source page URL, and page title).
2. **AI Relevance Filter & Synthesis (`gemini-2.5-flash`):**
   - Short private/cherished plates (e.g., `M3 XXX`, `100 BMW`) generate false positives. Pass the raw search snippets and titles to Gemini Flash alongside the known `make`, `model`, `colour`, and `yearOfManufacture` from DVLA/DVSA.
   - Discard unrelated results, deduplicate URLs, classify each verified hit into `Forum Mention`, `Salvage / Auction`, `For Sale Listing`, `Spotted / Social`, or `News / Registry`, and output a concise 1–2 sentence summary of what the internet reveals about this specific car (e.g., past modifications, track-day use, previous sale price, or accident damage).

## 4. UI / UX Design Requirements
- **Theme:** High-contrast dark tactical utility UI (`slate-950` background, `slate-900` cards, `emerald-400` valid status, `amber-400` warnings, `rose-500` critical flags, `sky-400` OSINT links). Zero clutter, large touch targets for outdoor yard/forecourt use.
- **Screen 1 — Capture & Batch Queue:**
  - Prominent Camera / Upload / Paste dropzone + quick manual VRM input.
  - Live queue showing detected plates from the photo with instant status spinners (`OCR -> DVLA/DVSA -> Deep Web`).
  - Horizontal batch switcher when multiple plates are scanned in one photo so the user can flick between vehicles effortlessly.
- **Screen 2 — Vehicle Dossier (4 Tabs per Plate):**
  1. **Summary & Red Flags:** Header card with UK-style yellow/white plate badge, Make/Model/Year/Colour/Engine, Tax & MOT status pills, V5C last issue date, automated red-flag alerts, and AI OSINT Executive Summary.
  2. **MOT & Mileage:** Recharts/SVG mileage progression chart + expandable chronological list of every MOT test with colour-coded `DANGEROUS`, `MAJOR`, `MINOR`, and `ADVISORY` items.
  3. **Deep Web Mentions:** Filterable cards (`All`, `Forums`, `Auctions & Salvage`, `Listings`) showing matched snippet with the VRM highlighted, domain badge, date (if available), and external link button.
  4. **Indexed Photos:** Responsive image grid of web photos matching the registration, with lightbox preview and "Open Source Page" link.
- **Screen 3 — Local Scan History:**
  - Persist recent scans in `localStorage` / IndexedDB with search/filter by plate or make, plus one-click Markdown/JSON dossier export.

## 5. Build Phases for Cursor
1. **Phase 1:** Scaffold Vite + React + TypeScript + Tailwind + PWA manifest + Capacitor Android config (`capacitor.config.ts`) and build the complete responsive UI with realistic mock fixtures so every screen, multi-plate switcher, mileage chart, and OSINT tab can be tested immediately.
2. **Phase 2:** Create the Supabase Edge Functions (`extract-plates`, `vehicle-lookup`, `vehicle-osint`) with strict TypeScript interfaces, DVSA OAuth token caching, and `.env.example` documenting `DVLA_API_KEY`, `DVSA_CLIENT_ID`, `DVSA_CLIENT_SECRET`, `DVSA_TOKEN_URL`, `DVSA_SCOPE`, `DVSA_API_KEY`, `GEMINI_API_KEY`, and `SERPER_API_KEY`.
3. **Phase 3:** Wire the frontend service layer to the Edge Functions with graceful error handling (e.g., if DVLA succeeds while OSINT rate-limits, still render the DVLA/DVSA data cleanly).