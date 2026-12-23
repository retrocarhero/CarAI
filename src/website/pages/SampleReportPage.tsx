import { useEffect, useState, type FC } from 'react';
import { Info, Loader2 } from 'lucide-react';
import type { DossierTab, ScanBatchItem } from '../../types/plateIntel';
import { lookupVehicleMock, searchVehicleOsintMock } from '../../lib/mockApiClient';
import { getSampleReportProvenance } from '../../lib/vehicleProvenance';
import { getSampleReportSalvage } from '../../lib/vehicleSalvage';
import { DossierScreen } from '../../components/DossierScreen';
import { SiteLayout } from '../components/SiteLayout';
import { VrmSearchBar } from '../components/VrmSearchBar';
import { usePageMeta, useRouter } from '../router';
import type { AffiliateAttribution } from '../../lib/affiliate';

export const SampleReportPage: FC<{ affiliate?: AffiliateAttribution | null }> = ({
  affiliate = null,
}) => {
  const { navigate } = useRouter();
  const [sampleItem, setSampleItem] = useState<ScanBatchItem | null>(null);
  const [sampleError, setSampleError] = useState(false);
  const [activeTab, setActiveTab] = useState<DossierTab>('summary');

  usePageMeta({
    title: 'Sample Vehicle Report — Car AI',
    description:
      'Explore an illustrative Car AI UK vehicle intelligence report showing DVLA/DVSA history, provenance layout, valuation benchmarks, and AI inspection guidance.',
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
          source: 'manual',
          vehicleHint: '2017 BMW M3 Competition',
          ambiguousChars: false,
        },
        stages: {
          ocr: 'success',
          vehicle: 'success',
          osint: 'success',
          salvage: 'success',
          provenance: 'success',
        },
        vehicleData,
        osintData,
        salvageData,
        salvageError: null,
        provenanceData,
        provenanceError: null,
        errors: [],
        startedAt: nowIso,
        completedAt: nowIso,
      };
      setSampleItem(item);
    };
    void load().catch((error: unknown) => {
      console.error('Unable to initialise illustrative sample report', error);
      if (active) setSampleError(true);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <SiteLayout affiliateNotice={affiliate}>
      {/* Bright illustrative disclosure banner */}
      <div className="border-b border-amber-200 bg-amber-50 text-amber-950">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <strong className="font-bold">Illustrative Sample Report</strong>
              <span className="ml-1.5 text-amber-900/90">
                Shown with mock demonstration data so you can explore the layout and source labels.
                Not a live supplier lookup.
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

      {/* Quick section jump bar */}
      <div className="sticky top-16 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center gap-1.5 overflow-x-auto px-4 py-2.5 no-scrollbar sm:px-6 lg:px-8">
          {(
            [
              { id: 'summary', label: 'Overview & Provenance' },
              { id: 'mot', label: 'MOT & Mileage' },
              { id: 'timeline', label: 'Timeline' },
              { id: 'osint', label: 'Web Intel & Adverts' },
              { id: 'photos', label: 'Photos' },
              { id: 'copilot', label: 'Viewing Co-Pilot' },
            ] as Array<{ id: DossierTab; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 cursor-pointer rounded-xl px-4 py-2 text-xs font-bold transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#0057FF] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-[#EEF4FF] hover:text-[#0057FF]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-[#F4F7FC] py-6">
        <div className="mx-auto max-w-6xl px-0 sm:px-6 lg:px-8">
        {sampleError ? (
          <div role="alert" className="flex min-h-[360px] flex-col items-center justify-center gap-3 px-4 text-center text-sm text-slate-600">
            <p>We couldn't load the illustrative report. Please try again.</p>
            <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-[#0057FF] px-4 py-2 font-bold text-white">Reload sample report</button>
          </div>
        ) : !sampleItem ? (
          <div className="flex min-h-[360px] items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
            <span>Loading sample report…</span>
          </div>
        ) : (
          <DossierScreen
            item={sampleItem}
            activeTab={activeTab}
            apiMode="mock"
            canAccessBuyerPass
            canAccessTradePro
            isVehicleUnlocked
            onOpenPaywall={() => navigate('/pricing')}
            onRunPaidCheck={() => navigate('/check')}
            onRevalueMileage={() => undefined}
            isWatchlisted={false}
            onToggleWatchlist={() => undefined}
            onSelectTab={setActiveTab}
            onBackToCapture={() => navigate('/')}
            onRetryVehicle={() => undefined}
            onRetryOsint={() => undefined}
            onRetrySalvage={() => undefined}
            onRetryProvenance={() => undefined}
            onRequestFullGuide={() => undefined}
          />
        )}
        </div>
      </div>

      <section className="border-t border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-2xl px-4 text-center sm:px-6">
          <h2 className="font-display text-3xl font-extrabold text-slate-950">
            Ready to check a real car?
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            Pop any UK registration below for a free initial DVLA and DVSA MOT check.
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
