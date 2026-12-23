import { useEffect, useState, type FC } from 'react';
import { AlertCircle, Info, Loader2 } from 'lucide-react';
import type { ScanBatchItem } from '../../types/plateIntel';
import { lookupVehicleMock, searchVehicleOsintMock } from '../../lib/mockApiClient';
import { getSampleReportProvenance } from '../../lib/vehicleProvenance';
import { getSampleReportSalvage } from '../../lib/vehicleSalvage';
import { buildDemoRetailEnhanced } from '../../lib/retailEnhancedApi';
import { EnhancedRetailReport } from '../../components/EnhancedRetailReport';
import { SiteLayout } from '../components/SiteLayout';
import { VrmSearchBar } from '../components/VrmSearchBar';
import { usePageMeta, useRouter } from '../router';
import type { AffiliateAttribution } from '../../lib/affiliate';

export const SampleReportPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { navigate } = useRouter();
  const [sampleItem, setSampleItem] = useState<ScanBatchItem | null>(null);
  const [sampleError, setSampleError] = useState<string | null>(null);

  usePageMeta({
    title: 'Sample Enhanced Vehicle Report — Car AI',
    description:
      'Explore an illustrative Car AI B2C retail vehicle report showing Experian provenance, SalvageGuide, OEM digital service history, recalls, Cazana adverts, Brego valuations & depreciation, comparables, Solifi ownership forecasts, and AI buying advice.',
    canonicalPath: '/sample-report',
  });

  useEffect(() => {
    let active = true;
    const load = async () => {
      const vehicleData = await lookupVehicleMock('YN67KXF');
      const currentMileage = vehicleData.dvsa?.motTests[0]?.odometerValue;
      const [osintData, provenanceData, salvageData] = await Promise.all([
        searchVehicleOsintMock({
          vrm: 'YN67KXF',
          includeFullGuide: true,
          vehicleContext: {
            make: vehicleData.dvla?.make,
            model: vehicleData.dvsa?.model,
            colour: vehicleData.dvla?.colour,
            yearOfManufacture: vehicleData.dvla?.yearOfManufacture,
            engineCapacity: vehicleData.dvla?.engineCapacity,
            fuelType: vehicleData.dvla?.fuelType,
            currentMileage,
          },
        }),
        Promise.resolve(getSampleReportProvenance(currentMileage)),
        Promise.resolve(getSampleReportSalvage()),
      ]);

      const enhancedData = buildDemoRetailEnhanced('YN67KXF');
      const enrichedOsint = osintData.premium_full_guide
        ? {
            ...osintData,
            premium_full_guide: {
              ...osintData.premium_full_guide,
              seller_questions: [
                'Has BMW safety recall campaign 0032420300 (driver airbag inflator) been completed, and do you have the dealer confirmation letter?',
                'Can you provide the specialist invoice for the single-piece crank hub upgrade referenced in the online auction notes?',
                'The latest OEM service was in September 2025 at 44,320 miles — has any interim work or rear tyre replacement been completed since the October 2026 sale?',
                'Are both original keys, the V5C logbook, and locking wheel nut present?',
              ],
              recommended_actions: [
                'Verify recall completion directly with BMW UK using VIN WBS8M920905K18472 before transferring funds.',
                'Inspect rear Michelin Pilot Sport 4S tread depth and brake disc lip (high-wear items on F80 Competition models).',
                'Check cold-start S55 idle stability, DCT low-speed shift smoothness, and differential fluid weep.',
                'Benchmark any asking price against the Brego £36,495 retail average and live £32,950–£38,750 UK comparables.',
              ],
              asking_price_assessment:
                'With a Brego retail average of £36,495, strong 84/100 market desirability, and full BMW digital history including the vital 1,200-mile running-in service, a fair dealer price sits around £35,500–£37,000 once recall completion is confirmed.',
            },
          }
        : osintData;

      if (!active) return;
      const nowIso = new Date().toISOString();
      const item: ScanBatchItem = {
        id: 'sample-yn67kxf',
        candidate: {
          id: 'cand-sample',
          rawText: 'YN67 KXF',
          normalised: 'YN67KXF',
          formatted: 'YN67 KXF',
          confidence: 0.99,
          confirmed: true,
          source: 'demo',
          vehicleHint: '2017 BMW M3 Competition',
          ambiguousChars: false,
        },
        stages: {
          ocr: 'success',
          vehicle: 'success',
          osint: 'success',
          salvage: 'success',
          provenance: 'success',
          enhanced: 'success',
        },
        vehicleData: { ...vehicleData, isDemoData: true },
        osintData: { ...enrichedOsint, isDemoData: true },
        salvageData: { ...salvageData, isDemoData: true },
        salvageError: null,
        provenanceData: { ...provenanceData, isDemoData: true },
        provenanceError: null,
        enhancedData,
        enhancedError: null,
        errors: [],
        startedAt: nowIso,
        completedAt: nowIso,
      };
      setSampleError(null);
      setSampleItem(item);
    };

    void load().catch((error: unknown) => {
      console.error('Unable to initialise illustrative sample report', error);
      if (active) {
        setSampleError("We couldn't load the illustrative sample report right now. Please try reloading.");
      }
    });

    return () => {
      active = false;
    };
  }, []);

  return (
    <SiteLayout affiliateNotice={affiliate}>
      {/* Clear illustrative demonstration banner */}
      <div className="border-b border-amber-200 bg-amber-50 text-amber-950">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <strong className="font-bold">Illustrative Demonstration Report</strong>
              <span className="ml-1.5 text-amber-900/90">
                Built using the exact live retail report layout and charts with illustrative
                demonstration data (not live supplier records for a real vehicle).
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/check')}
            className="shrink-0 cursor-pointer rounded-xl bg-[#0057FF] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#0046D5]"
          >
            Check a real car
          </button>
        </div>
      </div>

      <div className="bg-[#F4F7FC] py-6">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          {sampleError ? (
            <div
              role="alert"
              className="flex min-h-[360px] flex-col items-center justify-center gap-3 rounded-3xl border border-rose-200 bg-white px-6 py-10 text-center text-sm text-slate-700 shadow-xs"
            >
              <AlertCircle className="h-7 w-7 text-rose-600" />
              <p className="max-w-md font-semibold text-slate-900">{sampleError}</p>
              <div className="mt-2 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="cursor-pointer rounded-xl bg-[#0057FF] px-4 py-2 text-xs font-bold text-white hover:bg-[#0046D5]"
                >
                  Reload sample report
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/check')}
                  className="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
                >
                  Run a free real check
                </button>
              </div>
            </div>
          ) : !sampleItem ? (
            <div className="flex min-h-[360px] items-center justify-center gap-2 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-[#0057FF]" />
              <span>Loading enhanced sample report…</span>
            </div>
          ) : (
            <EnhancedRetailReport item={sampleItem} apiMode="mock" isDemoReport />
          )}
        </div>
      </div>

      <section className="border-t border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-2xl px-4 text-center sm:px-6">
          <h2 className="font-display text-3xl font-extrabold text-slate-950">
            Ready to check a real car?
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Enter any UK registration below for a free initial DVLA and DVSA MOT check before
            unlocking the full enhanced report.
          </p>
          <div className="mt-6 text-left">
            <VrmSearchBar
              variant="light"
              onSubmitVrm={(vrm) => navigate(`/check/${encodeURIComponent(vrm)}`)}
            />
          </div>
        </div>
      </section>
    </SiteLayout>
  );
};
