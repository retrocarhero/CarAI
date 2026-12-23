import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMockModeAllowed } from '../plateIntelApi';
import { fetchVehicleProvenance, getSampleReportProvenance } from '../vehicleProvenance';
import { fetchVehicleSalvage, getSampleReportSalvage } from '../vehicleSalvage';
import { buildDemoRetailEnhanced, fetchRetailEnhancedReport } from '../retailEnhancedApi';

afterEach(() => vi.unstubAllEnvs());

describe('public illustrative sample report in production', () => {
  it('loads explicitly labelled fixtures without enabling production mock lookups', async () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_ALLOW_DEMO_MODE', 'false');
    expect(isMockModeAllowed()).toBe(false);

    const provenance = getSampleReportProvenance(46820);
    const salvage = getSampleReportSalvage();
    const enhanced = buildDemoRetailEnhanced('YN67KXF');

    expect(provenance.isDemoData).toBe(true);
    expect(provenance.vrm).toBe('YN67KXF');
    expect(provenance.provenance).not.toBeNull();
    expect(salvage.isDemoData).toBe(true);
    expect(salvage.vrm).toBe('YN67KXF');
    expect(enhanced.isDemoData).toBe(true);
    expect(enhanced.vrm).toBe('YN67KXF');
    expect(enhanced.historicalAdverts.length).toBeGreaterThan(0);
    expect(enhanced.recalls?.recallCount).toBeGreaterThan(0);
    expect(enhanced.serviceHistory?.events.length).toBeGreaterThan(0);

    // Production security restrictions remain strictly enforced on live lookup helpers
    await expect(fetchVehicleProvenance('YN67KXF', 46820, { mode: 'mock' })).rejects.toThrow('disabled in production');
    await expect(fetchVehicleSalvage('YN67KXF', { mode: 'mock' })).rejects.toThrow('disabled in production');
    await expect(fetchRetailEnhancedReport('YN67KXF', { mode: 'mock' })).rejects.toThrow('disabled in production');
  });
});
