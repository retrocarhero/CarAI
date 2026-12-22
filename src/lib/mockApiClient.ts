import type {
  ExtractPlatesRequest,
  ExtractPlatesResponse,
  VehicleLookupResponse,
  VehicleOsintRequest,
  VehicleOsintResponse,
} from '../types/plateIntel';
import {
  getMockExtractedPlatesFromImage,
  getMockVehicleLookup,
  getMockVehicleOsint,
} from './mockFixtures';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Phase 1 realistic mock service mirroring the exact Phase 2 Supabase Edge Function
 * contracts (`extract-plates`, `vehicle-lookup`, `vehicle-osint`).
 * Phase 3 replaces the internals with authenticated calls to the Edge Functions.
 */
export async function extractPlatesMock(
  _payload: ExtractPlatesRequest,
  fileName?: string,
): Promise<ExtractPlatesResponse> {
  const started = performance.now();
  await sleep(620);
  const plates = getMockExtractedPlatesFromImage(fileName);
  return {
    plates,
    model: 'gemini-2.5-flash (mock)',
    processingMs: Math.round(performance.now() - started),
  };
}

export async function lookupVehicleMock(vrm: string): Promise<VehicleLookupResponse> {
  await sleep(420 + Math.floor(Math.random() * 260));
  return {
    ...getMockVehicleLookup(vrm),
    isDemoData: true,
  };
}

export async function searchVehicleOsintMock(
  request: VehicleOsintRequest,
): Promise<VehicleOsintResponse> {
  await sleep(580 + Math.floor(Math.random() * 380));
  return {
    ...getMockVehicleOsint(request.vrm, Boolean(request.includeFullGuide)),
    isDemoData: true,
  };
}
