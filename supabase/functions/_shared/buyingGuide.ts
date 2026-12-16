import type {
  GeminiGenerateContentResponse,
  PremiumFullBuyingGuide,
  VehicleOsintRequest,
} from './types.ts';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FREE_GUIDE_TIMEOUT_MS = 12000;
const FULL_GUIDE_TIMEOUT_MS = 20000;

export interface BuyingGuidePromptInput {
  registration: string;
  normalisedRegistration: string;
  vehicleContext?: VehicleOsintRequest['vehicleContext'];
  osintSummary: string;
}

const SCHEMA_A = {
  type: 'OBJECT',
  properties: {
    top_3_checks: {
      type: 'ARRAY',
      description: 'Exactly 3 vehicle-specific inspection priorities, max 22 words each.',
      items: { type: 'STRING' },
    },
  },
  required: ['top_3_checks'],
} as const;

const SCHEMA_B = {
  type: 'OBJECT',
  properties: {
    verdict_headline: { type: 'STRING' },
    mileage_and_service_status: { type: 'STRING' },
    mot_pattern_analysis: { type: 'STRING' },
    known_model_faults: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          component: { type: 'STRING' },
          symptom_to_check: { type: 'STRING' },
          severity: { type: 'STRING', enum: ['High', 'Medium', 'Low'] },
          est_uk_repair_cost_gbp: { type: 'STRING' },
        },
        required: ['component', 'symptom_to_check', 'severity', 'est_uk_repair_cost_gbp'],
      },
    },
    physical_inspection_checklist: {
      type: 'OBJECT',
      properties: {
        cold_start_and_engine: { type: 'ARRAY', items: { type: 'STRING' } },
        test_drive_and_gearbox: { type: 'ARRAY', items: { type: 'STRING' } },
        bodywork_and_underside: { type: 'ARRAY', items: { type: 'STRING' } },
        paperwork_and_electronics: { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: [
        'cold_start_and_engine',
        'test_drive_and_gearbox',
        'bodywork_and_underside',
        'paperwork_and_electronics',
      ],
    },
    negotiation_leverage: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: [
    'verdict_headline',
    'mileage_and_service_status',
    'mot_pattern_analysis',
    'known_model_faults',
    'physical_inspection_checklist',
    'negotiation_leverage',
  ],
} as const;

function buildVehicleDataBlock(input: BuyingGuidePromptInput): {
  registration: string;
  year: string;
  make: string;
  model: string;
  engineCapacity: string;
  fuelType: string;
  currentMileage: string;
  motHistorySummary: string;
  osintSummary: string;
} {
  const ctx = input.vehicleContext;
  return {
    registration: input.registration,
    year: ctx?.yearOfManufacture ? String(ctx.yearOfManufacture) : 'Unknown year',
    make: ctx?.make?.trim() || 'Unknown make',
    model: ctx?.model?.trim() || 'Unknown model',
    engineCapacity: ctx?.engineCapacity ? String(ctx.engineCapacity) : 'Unknown',
    fuelType: ctx?.fuelType?.trim() || 'Unknown fuel',
    currentMileage:
      typeof ctx?.currentMileage === 'number' && Number.isFinite(ctx.currentMileage)
        ? ctx.currentMileage.toLocaleString('en-GB')
        : 'Unknown',
    motHistorySummary: ctx?.motHistorySummary?.trim() || 'No MOT advisories or failures supplied.',
    osintSummary: input.osintSummary.trim() || 'No notable web or auction findings.',
  };
}

function buildPromptA(input: BuyingGuidePromptInput): string {
  const d = buildVehicleDataBlock(input);
  return `You are a senior UK master technician and motor-trade buyer. Identify the 3 most critical, vehicle-specific things a buyer must check when inspecting this exact car.

VEHICLE DATA:
- Registration: ${d.registration}
- Vehicle: ${d.year} ${d.make} ${d.model} (${d.engineCapacity}cc ${d.fuelType})
- Latest Recorded Mileage: ${d.currentMileage} miles
- Recent MOT Advisories & Failures: ${d.motHistorySummary}
- Web / OSINT Findings Summary: ${d.osintSummary}

RULES:
- Return exactly 3 short, high-impact checks (maximum 22 words each).
- Name exact components, service intervals, or recorded MOT defects (e.g., wet-belt interval, timing chain rattle on cold start, DPF/EGR, dual-mass flywheel, rear subframe corrosion).
- Never give generic advice such as checking tyres, fluid levels, or paperwork unless tied to a specific recorded defect.
- Use UK automotive terminology and never invent defects or OSINT hits not present in the input data.`;
}

function buildPromptB(input: BuyingGuidePromptInput, top3Checks: string[]): string {
  const d = buildVehicleDataBlock(input);
  const top3Formatted =
    top3Checks.length > 0
      ? top3Checks.map((c, idx) => `${idx + 1}. ${c}`).join('\n')
      : 'None shown.';

  return `You are a senior UK master technician and motor-trade vehicle appraiser writing a practical, no-nonsense pre-purchase inspection and valuation risk report for a paid subscriber.

VEHICLE DATA:
- Registration: ${d.registration}
- Vehicle: ${d.year} ${d.make} ${d.model} (${d.engineCapacity}cc ${d.fuelType})
- Latest Recorded Mileage: ${d.currentMileage} miles
- Recent MOT Advisories & Failures: ${d.motHistorySummary}
- Web / OSINT Findings Summary: ${d.osintSummary}
- Free Checks Already Shown:
${top3Formatted}

RULES:
- Expand beyond the 3 headline checks already shown without repeating them verbatim.
- Use UK automotive terminology (MOT, V5C, wet belt, DPF, EGR, dual-mass flywheel, subframe, sill corrosion, Cat S/N).
- Tailor every check to the exact engine/gearbox/age combination, actual mileage, and MOT advisory pattern.
- Give realistic UK independent-garage repair cost ranges in GBP (£) for each known fault.
- Provide actionable negotiation points the buyer or trader can use to knock money off the asking price.
- Be direct and factual. Never invent MOT defects or web hits not present in the input data.`;
}

async function callGeminiStructured<T>(
  prompt: string,
  responseSchema: Record<string, unknown>,
  timeoutMs: number,
  temperature: number,
): Promise<T | null> {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) return null;

  const geminiModel = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature,
          responseMimeType: 'application/json',
          responseSchema,
        },
      }),
    });

    if (!res.ok) return null;

    const payload = (await res.json().catch(() => ({}))) as GeminiGenerateContentResponse;
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;

    return JSON.parse(rawText) as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Free Scan Mode (Prompt A + Schema A).
 * Always wrapped in try/catch returning `[]` on any error or timeout so it never breaks the main lookup.
 */
export async function generateTop3Checks(input: BuyingGuidePromptInput): Promise<string[]> {
  try {
    const result = await callGeminiStructured<{ top_3_checks?: unknown }>(
      buildPromptA(input),
      SCHEMA_A as unknown as Record<string, unknown>,
      FREE_GUIDE_TIMEOUT_MS,
      0.2,
    );

    if (!result || !Array.isArray(result.top_3_checks)) {
      return [];
    }

    return result.top_3_checks
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, 3);
  } catch {
    return [];
  }
}

interface SupabaseAuthUser {
  id?: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
}

/**
 * Verifies paid subscriber entitlement strictly server-side using Supabase Auth `/auth/v1/user`
 * and `app_metadata` (NEVER trusting user-editable `user_metadata` or client flags).
 */
export async function verifyPaidGuideEntitlement(req: Request): Promise<boolean> {
  const authHeader = req.headers.get('Authorization')?.trim();
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return false;
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const apiKey =
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ||
    Deno.env.get('SUPABASE_ANON_KEY')?.trim();

  if (!supabaseUrl || !apiKey) {
    return false;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Authorization: authHeader,
        apikey: apiKey,
      },
    });

    if (!res.ok) return false;
    const user = (await res.json().catch(() => null)) as SupabaseAuthUser | null;
    if (!user?.id) return false;

    // 1. Check server-controlled app_metadata claims (never user_metadata)
    const appMeta = user.app_metadata ?? {};
    const plan = typeof appMeta.plan === 'string' ? appMeta.plan.toLowerCase() : '';
    const tier = typeof appMeta.tier === 'string' ? appMeta.tier.toLowerCase() : '';
    const subStatus =
      typeof appMeta.subscription_status === 'string'
        ? appMeta.subscription_status.toLowerCase()
        : '';
    const role = typeof appMeta.role === 'string' ? appMeta.role.toLowerCase() : '';

    if (
      plan === 'buyer_pass' ||
      plan === 'trade_pro' ||
      plan === 'pro' ||
      plan === 'paid' ||
      plan === 'trader' ||
      tier === 'buyer_pass' ||
      tier === 'trade_pro' ||
      tier === 'pro' ||
      tier === 'paid' ||
      subStatus === 'active' ||
      subStatus === 'trialing' ||
      appMeta.premium_guides === true ||
      appMeta.buyer_pass === true ||
      appMeta.trade_pro === true ||
      role === 'admin'
    ) {
      return true;
    }

    // 1b. Also check `profiles.plan_tier` (buyer_pass / trade_pro) if profiles table exists
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
    if (serviceKey) {
      try {
        const profileRes = await fetch(
          `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=plan_tier&limit=1`,
          {
            method: 'GET',
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              Accept: 'application/json',
            },
          },
        );
        if (profileRes.ok) {
          const rows = (await profileRes.json().catch(() => [])) as Array<{ plan_tier?: string }>;
          const profileTier = rows[0]?.plan_tier?.toLowerCase() ?? '';
          if (profileTier === 'buyer_pass' || profileTier === 'trade_pro') {
            return true;
          }
        }
      } catch {
        // Ignore if profiles table does not exist yet
      }
    }

    // 2. Optional server-side allowlist for owner/QA testing (e.g. PREMIUM_ALLOWLIST_EMAILS)
    const allowlistRaw = Deno.env.get('PREMIUM_ALLOWLIST_EMAILS')?.trim();
    if (allowlistRaw && user.email) {
      const allowed = new Set(
        allowlistRaw
          .split(',')
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
      );
      if (allowed.has(user.email.toLowerCase())) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

interface CachedGuideRow {
  premium_full_guide?: PremiumFullBuyingGuide;
}

function getCacheKeyMotDate(vehicleContext?: VehicleOsintRequest['vehicleContext']): string {
  const raw = vehicleContext?.latestMotDate?.trim();
  if (!raw) return 'no_mot';
  return raw.slice(0, 10);
}

async function readCachedFullGuide(
  registration: string,
  latestMotDate: string,
): Promise<PremiumFullBuyingGuide | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return null;

  const url = `${supabaseUrl}/rest/v1/vehicle_buying_guides?registration=eq.${encodeURIComponent(registration)}&latest_mot_date=eq.${encodeURIComponent(latestMotDate)}&select=premium_full_guide&limit=1`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const rows = (await res.json().catch(() => [])) as CachedGuideRow[];
    const guide = rows[0]?.premium_full_guide;
    if (guide && typeof guide.verdict_headline === 'string') {
      return guide;
    }
    return null;
  } catch {
    return null;
  }
}

async function writeCachedFullGuide(
  registration: string,
  latestMotDate: string,
  top3Checks: string[],
  guide: PremiumFullBuyingGuide,
): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim().replace(/\/+$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim();
  if (!supabaseUrl || !serviceKey) return;

  const modelUsed = Deno.env.get('GEMINI_MODEL')?.trim() || DEFAULT_GEMINI_MODEL;
  const url = `${supabaseUrl}/rest/v1/vehicle_buying_guides?on_conflict=registration,latest_mot_date`;

  try {
    await fetch(url, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify({
        registration,
        latest_mot_date: latestMotDate,
        top_3_checks: top3Checks,
        premium_full_guide: guide,
        model_used: modelUsed,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Non-blocking cache write failure
  }
}

/**
 * Paid Full Buying Guide Mode (Prompt B + Schema B) with Supabase cache lookup & write.
 * Call ONLY after verifying `includeFullGuide === true` AND `verifyPaidGuideEntitlement(req)`.
 */
export async function getOrGeneratePremiumFullGuide(
  input: BuyingGuidePromptInput,
  top3Checks: string[],
): Promise<{ guide: PremiumFullBuyingGuide | null; cached: boolean }> {
  const latestMotDate = getCacheKeyMotDate(input.vehicleContext);

  // 1. Check Supabase cache table first (keyed by registration + latest_mot_date)
  const cachedGuide = await readCachedFullGuide(input.normalisedRegistration, latestMotDate);
  if (cachedGuide) {
    return { guide: cachedGuide, cached: true };
  }

  // 2. Cache miss -> generate via Gemini Prompt B + Schema B
  try {
    const generated = await callGeminiStructured<PremiumFullBuyingGuide>(
      buildPromptB(input, top3Checks),
      SCHEMA_B as unknown as Record<string, unknown>,
      FULL_GUIDE_TIMEOUT_MS,
      0.25,
    );

    if (!generated || typeof generated.verdict_headline !== 'string') {
      return { guide: null, cached: false };
    }

    // 3. Persist to vehicle_buying_guides cache table (non-blocking if table isn't migrated yet)
    await writeCachedFullGuide(
      input.normalisedRegistration,
      latestMotDate,
      top3Checks,
      generated,
    );

    return { guide: generated, cached: false };
  } catch {
    return { guide: null, cached: false };
  }
}
