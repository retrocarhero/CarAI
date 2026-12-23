import type {
  ApiMode,
  SalvageCheckResponse,
  SalvageRecord,
} from '../types/plateIntel';
import { isMockModeAllowed } from './plateIntelApi';
import { supabase } from './supabaseClient';
import { normaliseVrm } from './vrm';

export type { SalvageCheckResponse, SalvageRecord };

export class SalvageCheckError extends Error {
  readonly statusCode?: number;
  readonly requiresUpgrade: boolean;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = 'SalvageCheckError';
    this.statusCode = statusCode;
    this.requiresUpgrade = statusCode === 403;
  }
}

function getMockSalvageResponse(vrm: string): SalvageCheckResponse {
  if (vrm === 'BD15VTR' || vrm === 'AB21ABC') {
    return {
      success: true,
      vrm,
      cached: false,
      salvageFound: true,
      isDemoData: true,
      checkStatus: 'verified_adverse',
      checkedAt: new Date().toISOString(),
      records: [
        {
          recordId: 1234567,
          lotDesc: 'CAT S - Repairable Structural',
          lotDate: '2025-01-14',
          mileage: 87940,
          location: 'Wolverhampton',
          primaryDamage: 'Front Offside Impact',
          secondaryDamage: 'Suspension & Steering Misaligned',
          externalImageUrls: [],
        },
      ],
    };
  }

  return {
    success: true,
    vrm,
    cached: false,
    salvageFound: false,
    isDemoData: true,
    checkStatus: 'verified_clear',
    checkedAt: new Date().toISOString(),
    records: [],
  };
}

/** Static fixture for the explicitly labelled public sample only; never performs a lookup. */
export function getSampleReportSalvage(): SalvageCheckResponse {
  return { ...getMockSalvageResponse('YN67KXF'), isDemoData: true };
}

/**
 * Invokes the `vehicle-salvage` Supabase Edge Function (One Auto API SalvageGuide)
 * and surfaces exact HTTP/API diagnostics on failure.
 */
export async function fetchVehicleSalvage(
  vrm: string,
  options?: {
    mode?: ApiMode;
    vin?: string;
    make?: string;
    yearOfManufacture?: number;
    requestId?: string;
  },
): Promise<SalvageCheckResponse> {
  const normalized = normaliseVrm(vrm);
  if (normalized.length < 2) {
    throw new SalvageCheckError('Enter a valid UK registration mark.', 400);
  }

  if (options?.mode === 'mock') {
    if (!isMockModeAllowed()) {
      throw new SalvageCheckError('Demo salvage data is disabled in production.', 403);
    }
    await new Promise((r) => setTimeout(r, 380));
    return getMockSalvageResponse(normalized);
  }

  if (!supabase) {
    throw new SalvageCheckError(
      'Live vehicle intelligence backend is not configured. Please try again later.',
      503,
    );
  }

  const { data, error } = await supabase.functions.invoke<SalvageCheckResponse>(
    'vehicle-salvage',
    {
      body: {
        vrm: normalized,
        ...(options?.vin ? { vin: options.vin } : {}),
        ...(options?.make ? { make: options.make } : {}),
        ...(options?.yearOfManufacture ? { yearOfManufacture: options.yearOfManufacture } : {}),
        ...(options?.requestId ? { requestId: options.requestId } : {}),
      },
    },
  );

  if (error) {
    const ctx = (error as { context?: Response }).context;
    const status = ctx?.status;
    let detail = error.message || 'Salvage lookup failed.';

    if (ctx) {
      const clonedText = await ctx.clone().text().catch(() => '');
      if (clonedText) {
        try {
          const parsed = JSON.parse(clonedText) as { error?: string; message?: string };
          detail = parsed.error || parsed.message || clonedText;
        } catch {
          detail = clonedText;
        }
      }
    }

    const formatted =
      typeof status === 'number' && !detail.includes(`HTTP ${status}`)
        ? `HTTP ${status}: ${detail}`
        : detail;

    throw new SalvageCheckError(formatted, status);
  }

  if (!data || !data.success) {
    throw new SalvageCheckError(
      data?.error ?? 'Unable to retrieve salvage history for this registration.',
    );
  }

  return {
    ...data,
    records: Array.isArray(data.records) ? data.records : [],
  };
}
