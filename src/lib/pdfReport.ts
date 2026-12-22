import { jsPDF } from 'jspdf';
import type { ScanBatchItem } from '../types/plateIntel';
import { computeVehicleInsights } from './vehicleInsights';
import { computeUnifiedVerdict } from './vehicleVerdict';
import { buildVehicleTimelineEvents } from '../components/VehicleTimeline';
import { loadViewingState } from './viewingCopilot';
import { exportBinaryPdf } from './mediaInput';

type Rgb = [number, number, number];

const BLUE: Rgb = [11, 99, 246];
const DARK: Rgb = [15, 23, 42];
const MUTED: Rgb = [100, 116, 139];
const BORDER: Rgb = [226, 232, 240];
const LIGHT_BG: Rgb = [248, 250, 252];
const GREEN_BG: Rgb = [236, 253, 245];
const GREEN_TX: Rgb = [6, 95, 70];
const AMBER_BG: Rgb = [255, 251, 235];
const AMBER_TX: Rgb = [146, 64, 14];
const RED_BG: Rgb = [254, 242, 242];
const RED_TX: Rgb = [153, 27, 27];
const PLATE_YELLOW: Rgb = [255, 212, 38];
const PLATE_BLUE: Rgb = [24, 73, 198];

/**
 * Sanitises Unicode symbols that WinAnsi Helvetica in jsPDF cannot encode natively
 * while keeping `£` and standard UK punctuation intact.
 */
function pdfSafe(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\u2192/g, '->')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00B7|\u2022/g, '|')
    .replace(/\u2082/g, '2')
    .replace(/\u2212/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA3\xA9\xB0\xC0-\xFF\n]/g, '');
}

function fmtGbp(val: number | null | undefined): string {
  return typeof val === 'number' && Number.isFinite(val)
    ? `£${Math.round(val).toLocaleString('en-GB')}`
    : '-';
}

/**
 * Generates a complete, multi-page binary `.pdf` dossier containing EVERY section
 * of the Car AI vehicle report and downloads (Web) or shares (Android) it cleanly.
 */
export async function exportBrandedPdfReport(item: ScanBatchItem): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth(); // 210
  const pageH = doc.internal.pageSize.getHeight(); // 297
  const margin = 14;
  const contentW = pageW - margin * 2; // 182
  const bottomLimit = pageH - 18;

  let y = 14;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 16;
    }
  };

  const drawSectionHeading = (title: string, subtitle?: string) => {
    ensureSpace(14);
    y += 2;
    doc.setFillColor(...BLUE);
    doc.rect(margin, y, 2.2, 5.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(...DARK);
    doc.text(pdfSafe(title), margin + 4.5, y + 4);
    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...MUTED);
      doc.text(pdfSafe(subtitle), pageW - margin, y + 4, { align: 'right' });
    }
    y += 7.5;
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.line(margin, y, pageW - margin, y);
    y += 4;
  };

  const drawWrappedText = (
    text: string,
    opts?: {
      size?: number;
      bold?: boolean;
      color?: Rgb;
      indent?: number;
      spacingAfter?: number;
    },
  ) => {
    const size = opts?.size ?? 9;
    const indent = opts?.indent ?? 0;
    const lineH = size * 0.45 + 0.8;
    doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...(opts?.color ?? DARK));

    const lines = doc.splitTextToSize(pdfSafe(text), contentW - indent) as string[];
    for (const line of lines) {
      ensureSpace(lineH + 1);
      doc.text(line, margin + indent, y);
      y += lineH;
    }
    y += opts?.spacingAfter ?? 1.5;
  };

  const drawCalloutBox = (
    title: string,
    bodyLines: string[],
    bg: Rgb,
    accent: Rgb,
  ) => {
    const textW = contentW - 10;
    doc.setFontSize(8.5);
    const wrappedBody: string[] = [];
    for (const line of bodyLines) {
      const split = doc.splitTextToSize(pdfSafe(line), textW) as string[];
      wrappedBody.push(...split);
    }
    const boxH = 8 + wrappedBody.length * 4.2 + 3;
    ensureSpace(boxH + 3);

    doc.setFillColor(...bg);
    doc.setDrawColor(...accent);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, y, contentW, boxH, 2.5, 2.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...accent);
    doc.text(pdfSafe(title), margin + 4, y + 5.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...DARK);
    let cy = y + 10.5;
    for (const wl of wrappedBody) {
      doc.text(wl, margin + 4, cy);
      cy += 4.2;
    }
    y += boxH + 3;
  };

  const drawKeyValueTable = (rows: Array<[string, string]>) => {
    const colW = contentW / 2;
    for (let i = 0; i < rows.length; i += 2) {
      ensureSpace(7);
      const left = rows[i];
      const right = rows[i + 1];

      if ((i / 2) % 2 === 0) {
        doc.setFillColor(...LIGHT_BG);
        doc.rect(margin, y - 3.5, contentW, 6.2, 'F');
      }

      if (left) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(...MUTED);
        doc.text(pdfSafe(left[0]), margin + 2, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...DARK);
        doc.text(pdfSafe(left[1]).slice(0, 34), margin + colW - 3, y, { align: 'right' });
      }
      if (right) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(...MUTED);
        doc.text(pdfSafe(right[0]), margin + colW + 3, y);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...DARK);
        doc.text(pdfSafe(right[1]).slice(0, 34), pageW - margin - 2, y, { align: 'right' });
      }
      y += 6.2;
    }
    y += 2;
  };

  // ============================================================================
  // Gather all report data
  // ============================================================================
  const dvla = item.vehicleData?.dvla ?? null;
  const dvsa = item.vehicleData?.dvsa ?? null;
  const redFlags = item.vehicleData?.redFlags ?? [];
  const insights = computeVehicleInsights(dvla, dvsa);
  const prov = item.provenanceData?.provenance ?? null;
  const val = item.provenanceData?.valuation ?? null;
  const salvageRecords = item.salvageData?.records ?? [];
  const top3Checks =
    (item.osintData?.top_3_checks?.length ? item.osintData.top_3_checks : item.quickTop3Checks) ??
    [];
  const fullGuide = item.osintData?.premium_full_guide ?? null;
  const adverts = item.osintData?.adverts ?? [];
  const sightings = item.osintData?.sightings ?? [];
  const photos = item.osintData?.photos ?? [];
  const motTests = dvsa?.motTests ?? [];
  const timeline = buildVehicleTimelineEvents(item);
  const viewingState = loadViewingState(item.candidate.normalised);

  const displayYear =
    dvla?.yearOfManufacture ??
    prov?.manufacturedYear ??
    (dvsa?.firstUsedDate ? Number.parseInt(dvsa.firstUsedDate.slice(0, 4), 10) || undefined : undefined);
  const vehicleTitle =
    [displayYear, dvla?.make ?? dvsa?.make ?? prov?.manufacturer, dvsa?.model ?? prov?.model]
      .filter(Boolean)
      .join(' ') || 'UK Vehicle Intelligence Report';

  const latestOdo = motTests.find((t) => typeof t.odometerValue === 'number');
  const verdict = computeUnifiedVerdict(item);
  const isDemoReport = Boolean(
    item.candidate.source === 'demo' ||
      item.vehicleData?.isDemoData ||
      item.osintData?.isDemoData ||
      item.provenanceData?.isDemoData ||
      item.provenanceData?.sandboxMode ||
      item.salvageData?.isDemoData ||
      item.salvageData?.sandboxMode,
  );

  // ============================================================================
  // 1. BRANDED HEADER & UK YELLOW PLATE BADGE
  // ============================================================================
  doc.setFillColor(...BLUE);
  doc.rect(0, 0, pageW, 24, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text(isDemoReport ? 'Car AI  [SAMPLE / DEMO]' : 'Car AI', margin, 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(219, 234, 254);
  doc.text(
    pdfSafe(
      `${isDemoReport ? 'DEMONSTRATION SAMPLE REPORT (NOT LIVE DATA)' : 'UK Vehicle Intelligence Dossier'}  |  Generated ${new Date().toLocaleString('en-GB')}`,
    ),
    margin,
    17.5,
  );

  // UK Yellow Plate graphic on right of header
  const plateW = 46;
  const plateH = 12;
  const plateX = pageW - margin - plateW;
  const plateY = 6;
  doc.setFillColor(...PLATE_YELLOW);
  doc.setDrawColor(...DARK);
  doc.setLineWidth(0.6);
  doc.roundedRect(plateX, plateY, plateW, plateH, 1.8, 1.8, 'FD');
  doc.setFillColor(...PLATE_BLUE);
  doc.rect(plateX + 0.3, plateY + 0.3, 6.2, plateH - 0.6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6);
  doc.setTextColor(255, 255, 255);
  doc.text('UK', plateX + 3.4, plateY + 9.8, { align: 'center' });
  doc.setFont('courier', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...DARK);
  doc.text(pdfSafe(item.candidate.formatted), plateX + 6.5 + (plateW - 6.5) / 2, plateY + 8.3, {
    align: 'center',
  });

  y = 32;

  if (isDemoReport) {
    drawCalloutBox(
      'DEMONSTRATION / SAMPLE REPORT — NOT A LIVE VEHICLE CHECK',
      [
        'This PDF was generated from illustrative demonstration or sandbox fixture data to preview Car AI report structure.',
        'It must NOT be relied upon as an official DVLA, DVSA, Experian AutoCheck, SalvageGuide, or Auto Trader check for purchasing any vehicle.',
      ],
      AMBER_BG,
      AMBER_TX,
    );
  }

  // Vehicle Title + Subtitle
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(...DARK);
  doc.text(pdfSafe(vehicleTitle), margin, y);
  y += 5.5;

  const subSpec = [
    dvla?.colour ?? dvsa?.primaryColour ?? prov?.currentColour,
    dvla?.fuelType ?? dvsa?.fuelType,
    dvla?.engineCapacity ? `${dvla.engineCapacity.toLocaleString('en-GB')} cc` : null,
    dvla?.euroStatus,
    `ULEZ/CAZ: ${insights.ulezStatus}`,
    item.osintData?.discoveredVin || prov?.vin
      ? `VIN: ${item.osintData?.discoveredVin || prov?.vin}`
      : null,
  ]
    .filter(Boolean)
    .join(' | ');
  drawWrappedText(subSpec || 'Official UK vehicle details', {
    size: 8.5,
    color: MUTED,
    spacingAfter: 3,
  });

  // Unified Verdict Banner (#11, #14)
  const verdictBg =
    verdict.level === 'critical'
      ? RED_BG
      : verdict.level === 'warning' || verdict.level === 'incomplete'
        ? AMBER_BG
        : GREEN_BG;
  const verdictTx =
    verdict.level === 'critical'
      ? RED_TX
      : verdict.level === 'warning' || verdict.level === 'incomplete'
        ? AMBER_TX
        : GREEN_TX;
  const verdictTitle = `VERDICT: ${verdict.headline}`;

  doc.setFillColor(...verdictBg);
  doc.setDrawColor(...verdictTx);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentW, 9.5, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...verdictTx);
  doc.text(pdfSafe(verdictTitle), margin + 4, y + 6.2);
  y += 13;

  // 4-Tile KPI Strip
  const kpiGap = 3;
  const kpiW = (contentW - kpiGap * 3) / 4;
  const kpiH = 18;
  const kpis = [
    {
      label: 'ROAD TAX',
      val: dvla?.taxStatus ?? '-',
      sub:
        insights.taxDaysRemaining !== null
          ? insights.taxDaysRemaining >= 0
            ? `${insights.taxDaysRemaining}d left (${dvla?.taxDueDate ?? ''})`
            : `Overdue ${Math.abs(insights.taxDaysRemaining)}d`
          : dvla?.taxDueDate ?? 'No due date',
    },
    {
      label: 'MOT STATUS',
      val: dvla?.motStatus ?? (motTests[0]?.testResult ?? '-'),
      sub:
        insights.motDaysRemaining !== null
          ? insights.motDaysRemaining >= 0
            ? `${insights.motDaysRemaining}d left (${dvla?.motExpiryDate ?? ''})`
            : `Expired ${Math.abs(insights.motDaysRemaining)}d ago`
          : dvla?.motExpiryDate ?? '-',
    },
    {
      label: 'LATEST MILEAGE',
      val:
        latestOdo?.odometerValue !== undefined
          ? `${latestOdo.odometerValue.toLocaleString('en-GB')} mi`
          : '-',
      sub:
        insights.avgAnnualMiles !== null
          ? `~${insights.avgAnnualMiles.toLocaleString('en-GB')} mi/yr (${insights.mileageRating})`
          : latestOdo?.completedDate.slice(0, 10) ?? 'No MOT yet',
    },
    {
      label: 'LAST V5C / PASS RATE',
      val: dvla?.dateOfLastV5CIssued ?? '-',
      sub:
        insights.motPassRatePct !== null
          ? `${insights.motPassRatePct}% MOT pass (${motTests.length} tests)`
          : insights.keeperDurationLabel
            ? `Held ${insights.keeperDurationLabel}`
            : 'UK Registered',
    },
  ];

  kpis.forEach((k, idx) => {
    const x = margin + idx * (kpiW + kpiGap);
    doc.setFillColor(...LIGHT_BG);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, kpiW, kpiH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...MUTED);
    doc.text(pdfSafe(k.label), x + 2.5, y + 4.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    doc.text(pdfSafe(k.val).slice(0, 16), x + 2.5, y + 10.6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...MUTED);
    doc.text(pdfSafe(k.sub).slice(0, 26), x + 2.5, y + 15.2);
  });
  y += kpiH + 5;

  // ============================================================================
  // 2. 3 MAIN THINGS TO LOOK FOR
  // ============================================================================
  drawSectionHeading('3 Main Things to Look For', 'Master Technician Priorities');
  if (top3Checks.length > 0) {
    top3Checks.forEach((check, idx) => {
      drawWrappedText(`${idx + 1}. ${check}`, { size: 9, bold: true, indent: 2, spacingAfter: 2 });
    });
  } else {
    drawWrappedText('No vehicle-specific top 3 checks were generated for this lookup.', {
      size: 8.5,
      color: MUTED,
    });
  }

  // ============================================================================
  // 3. FULL PRE-PURCHASE INSPECTION & REPAIR COST GUIDE (when unlocked)
  // ============================================================================
  if (fullGuide) {
    drawSectionHeading('Full Pre-Purchase Inspection & Repair Cost Guide', 'Pro Appraisal');
    drawCalloutBox(
      fullGuide.verdict_headline,
      [
        `Mileage & Service: ${fullGuide.mileage_and_service_status}`,
        `MOT Pattern Analysis: ${fullGuide.mot_pattern_analysis}`,
      ],
      [239, 246, 255],
      BLUE,
    );

    if (fullGuide.known_model_faults.length > 0) {
      drawWrappedText('Known Model Faults & Estimated UK Garage Repair Costs:', {
        size: 9,
        bold: true,
        spacingAfter: 1.5,
      });
      fullGuide.known_model_faults.forEach((f) => {
        drawWrappedText(
          `[${f.severity} Risk | ${f.est_uk_repair_cost_gbp}] ${f.component}: ${f.symptom_to_check}`,
          { size: 8.5, indent: 3, spacingAfter: 1.5 },
        );
      });
    }

    const cl = fullGuide.physical_inspection_checklist;
    const clGroups: Array<[string, string[]]> = [
      ['Cold Start & Engine', cl.cold_start_and_engine ?? []],
      ['Test Drive & Gearbox', cl.test_drive_and_gearbox ?? []],
      ['Bodywork & Underside', cl.bodywork_and_underside ?? []],
      ['Paperwork & Electronics', cl.paperwork_and_electronics ?? []],
    ];
    drawWrappedText('4-Stage Physical Inspection Checklist:', {
      size: 9,
      bold: true,
      spacingAfter: 1,
    });
    clGroups.forEach(([groupName, points]) => {
      if (points.length === 0) return;
      drawWrappedText(`${groupName}:`, { size: 8.5, bold: true, color: BLUE, indent: 2, spacingAfter: 0.5 });
      points.forEach((pt) => {
        drawWrappedText(`- ${pt}`, { size: 8.2, indent: 5, spacingAfter: 0.8 });
      });
    });

    if (fullGuide.negotiation_leverage.length > 0) {
      drawCalloutBox(
        'Negotiation Leverage - Knock Money Off the Asking Price',
        fullGuide.negotiation_leverage.map((tip, i) => `${i + 1}. ${tip}`),
        GREEN_BG,
        GREEN_TX,
      );
    }
  }

  // ============================================================================
  // 4. OFFICIAL UK PROVENANCE CHECK (EXPERIAN AUTOCHECK)
  // ============================================================================
  drawSectionHeading(
    'Official UK Provenance Check (Experian AutoCheck)',
    item.provenanceData?.sandboxMode ? 'Sandbox Mode' : 'Finance, Stolen & Write-Off',
  );
  if (item.provenanceData?.sandboxBlockedRealPlate) {
    drawWrappedText(
      'Experian AutoCheck is currently in Sandbox Mode (fictional alerts blocked on real plates). Switch ONE_AUTO_API_BASE_URL to https://api.oneautoapi.com for live UK Finance, Stolen (PNC), and MIAFTR Write-Off records.',
      { size: 8.5, color: MUTED },
    );
  } else if (prov) {
    drawKeyValueTable([
      [
        'Outstanding Finance',
        prov.financeCount > 0 ? `${prov.financeCount} ACTIVE AGREEMENT(S)` : 'Clear (None)',
      ],
      ['Stolen (PNC)', prov.stolenCount > 0 ? 'STOLEN MARKER RECORDED' : 'Clear (Not Stolen)'],
      [
        'Insurance Write-Off',
        prov.writeOffCount > 0
          ? `CAT ${prov.writeOffItems[0]?.category ?? '?'} LOSS (${prov.writeOffCount})`
          : 'Clear (None)',
      ],
      [
        'Scrapped / Import',
        [
          prov.isScrapped ? 'SCRAPPED' : null,
          prov.isImported ? 'Imported' : null,
          prov.isExported ? 'Exported' : null,
        ]
          .filter(Boolean)
          .join(', ') || 'UK Domestic Active',
      ],
      [
        'Previous Keepers',
        prov.keeperChanges[0]?.previousKeepersCount !== null &&
        prov.keeperChanges[0]?.previousKeepersCount !== undefined
          ? String(prov.keeperChanges[0].previousKeepersCount)
          : `${prov.keeperChangesCount} changes`,
      ],
      ['Plates / Colour Changes', `${prov.plateTransfersCount} plate | ${prov.colourChangesCount} colour`],
      ['VIN / Chassis', prov.vin ?? '-'],
      ['Transmission / Seats', [prov.transmission, prov.seats ? `${prov.seats} seats` : null].filter(Boolean).join(' | ') || '-'],
    ]);

    prov.stolenItems.forEach((st) => {
      drawCalloutBox(
        `STOLEN VEHICLE ALERT - ${st.policeForce ?? 'Police National Computer'}`,
        [`Reported: ${st.dateReported ?? 'Unknown'} | Tel: ${st.contactNumber ?? '-'}`],
        RED_BG,
        RED_TX,
      );
    });

    prov.financeItems.forEach((fin) => {
      drawCalloutBox(
        `Outstanding Finance: ${fin.financeCompany ?? 'Recorded Lender'}`,
        [
          `Type: ${fin.financeType ?? '-'} | Agreement: ${fin.agreementNumber ?? '-'} | Started: ${fin.startDate ?? '-'} | Term: ${fin.termMonths ?? '-'} mos | Tel: ${fin.contactNumber ?? '-'}`,
        ],
        RED_BG,
        RED_TX,
      );
    });

    prov.writeOffItems.forEach((wo) => {
      drawCalloutBox(
        `Insurance Total Loss (MIAFTR) - Category ${wo.category ?? '?'}`,
        [
          `${wo.categoryDesc ?? wo.vehicleStatus ?? ''} | Loss Date: ${wo.dateOfLoss ?? '-'} | Cause: ${wo.causeOfDamage ?? '-'} | Insurer: ${wo.insurerName ?? '-'}`,
          wo.damageLocations.length > 0 ? `Damage Areas: ${wo.damageLocations.join(', ')}` : '',
        ].filter(Boolean),
        RED_BG,
        RED_TX,
      );
    });
  } else {
    drawWrappedText(
      item.provenanceError
        ? `Provenance check error: ${item.provenanceError}`
        : 'Official Experian AutoCheck provenance data was not loaded for this report.',
      { size: 8.5, color: MUTED },
    );
  }

  // ============================================================================
  // 5. TRUE-COST VALUATION (AUTO TRADER / BREGO)
  // ============================================================================
  if (val) {
    drawSectionHeading(
      `Market Valuation (${val.provider})`,
      `Adjusted for ${val.mileageUsed.toLocaleString('en-GB')} miles`,
    );
    if (val.vehicleDesc) {
      drawWrappedText(val.vehicleDesc, { size: 8.5, color: MUTED, spacingAfter: 2 });
    }
    drawKeyValueTable([
      ['Dealer Retail Value', fmtGbp(val.retailValuation)],
      ['Private Sale Value', fmtGbp(val.privateValuation)],
      ['Part-Exchange Value', fmtGbp(val.partExchangeValuation)],
      ['Trade / Auction Baseline', fmtGbp(val.tradeValuation)],
    ]);
  }

  // ============================================================================
  // 6. SALVAGE AUCTION HISTORY (SALVAGEGUIDE)
  // ============================================================================
  drawSectionHeading(
    'Salvage Auction History (SalvageGuide)',
    item.salvageData?.sandboxMode ? 'Sandbox Mode' : '3M+ UK Salvage Lots',
  );
  if (item.salvageData?.sandboxMode && !item.salvageData.salvageFound) {
    drawWrappedText(
      'SalvageGuide is in Sandbox Mode (fictional CAT S blocked on real plates; test plate: AB21 ABC).',
      { size: 8.5, color: MUTED },
    );
  } else if (item.salvageData?.salvageFound && salvageRecords.length > 0) {
    salvageRecords.forEach((rec) => {
      drawCalloutBox(
        `${rec.lotDesc || `Salvage Lot #${rec.recordId}`} (Lot #${rec.recordId})`,
        [
          `Date: ${rec.lotDate ?? '-'} | Location: ${rec.location ?? '-'} | Auction Mileage: ${typeof rec.mileage === 'number' ? `${rec.mileage.toLocaleString('en-GB')} mi` : '-'}`,
          `Primary Damage: ${rec.primaryDamage ?? '-'} | Secondary Damage: ${rec.secondaryDamage ?? '-'}`,
          rec.externalImageUrls.length > 0
            ? `Auction Photo URLs: ${rec.externalImageUrls.length} image(s) linked`
            : '',
        ].filter(Boolean),
        RED_BG,
        RED_TX,
      );
    });
  } else if (item.salvageData) {
    drawCalloutBox(
      'No UK Salvage Auction Records Found',
      ['Checked against 3M+ historical UK salvage auction records via SalvageGuide.'],
      GREEN_BG,
      GREEN_TX,
    );
  } else {
    drawWrappedText(
      item.salvageError
        ? `SalvageGuide check error: ${item.salvageError}`
        : 'SalvageGuide check not run.',
      { size: 8.5, color: MUTED },
    );
  }

  // ============================================================================
  // 7. AUTOMATED RISK & ANOMALY CHECKS
  // ============================================================================
  drawSectionHeading('Automated Risk & Anomaly Checks', `${redFlags.length} finding(s)`);
  if (redFlags.length === 0) {
    drawCalloutBox(
      'All Automated DVLA & DVSA Checks Passed',
      [
        'Consistent mileage progression, valid tax & MOT status, no export marker, and no recurring structural corrosion advisories.',
      ],
      GREEN_BG,
      GREEN_TX,
    );
  } else {
    redFlags.forEach((flag) => {
      const isCrit = flag.severity === 'critical';
      drawCalloutBox(
        `[${flag.severity.toUpperCase()}] ${flag.title}${flag.metric ? ` (${flag.metric})` : ''}`,
        [flag.detail],
        isCrit ? RED_BG : AMBER_BG,
        isCrit ? RED_TX : AMBER_TX,
      );
    });
  }

  // ============================================================================
  // 8. FULL OFFICIAL VEHICLE SPECIFICATIONS
  // ============================================================================
  drawSectionHeading('Official Vehicle Specifications', 'DVLA VES & DVSA');
  drawKeyValueTable([
    ['Registration', item.candidate.formatted],
    ['Make & Model', `${dvla?.make ?? dvsa?.make ?? '-'} ${dvsa?.model ?? ''}`.trim()],
    [
      'Year & Age',
      displayYear
        ? `${displayYear}${insights.vehicleAgeLabel ? ` (${insights.vehicleAgeLabel})` : ''}`
        : '-',
    ],
    ['First Registered', dvla?.monthOfFirstRegistration ?? dvsa?.firstUsedDate ?? '-'],
    ['Colour', dvla?.colour ?? dvsa?.primaryColour ?? '-'],
    ['Fuel Type', dvla?.fuelType ?? dvsa?.fuelType ?? '-'],
    [
      'Engine Capacity',
      dvla?.engineCapacity ? `${dvla.engineCapacity.toLocaleString('en-GB')} cc` : '-',
    ],
    [
      'CO2 & Tax Band',
      dvla?.co2Emissions !== undefined
        ? `${dvla.co2Emissions} g/km${insights.co2Band ? ` (Band ${insights.co2Band})` : ''}`
        : '-',
    ],
    ['Euro Status', dvla?.euroStatus ?? '-'],
    ['ULEZ / CAZ', `${insights.ulezStatus} - ${insights.ulezDetail}`],
    ['Type Approval', dvla?.typeApproval ?? '-'],
    ['Revenue Weight', dvla?.revenueWeight ? `${dvla.revenueWeight.toLocaleString('en-GB')} kg` : '-'],
    ['Wheelplan', dvla?.wheelplan ?? '-'],
    ['Marked For Export', dvla?.markedForExport ? 'YES' : 'No'],
  ]);

  // ============================================================================
  // 9. AI DEEP WEB OSINT, HISTORICAL ADVERTS & SIGHTINGS
  // ============================================================================
  drawSectionHeading(
    'AI Web Intelligence, Historical Adverts & Sightings',
    `${adverts.length} adverts | ${sightings.length} sightings | ${photos.length} verified photos`,
  );
  drawWrappedText(
    item.osintData?.executiveSummary ??
      'No public internet sales history or forum mentions found for this registration.',
    { size: 9, spacingAfter: 3 },
  );

  if (adverts.length > 0) {
    drawWrappedText(`Historical Car Sales & Auction Adverts (${adverts.length}):`, {
      size: 9,
      bold: true,
      color: BLUE,
      spacingAfter: 1.5,
    });
    adverts.forEach((adv, idx) => {
      const meta = [adv.platform, adv.status, adv.price, adv.mileage, adv.publishedDate, adv.lotNumber ? `Lot ${adv.lotNumber}` : null]
        .filter(Boolean)
        .join(' | ');
      drawWrappedText(`${idx + 1}. ${adv.title}`, { size: 8.8, bold: true, indent: 2, spacingAfter: 0.4 });
      if (meta) drawWrappedText(meta, { size: 8, color: MUTED, indent: 4, spacingAfter: 0.4 });
      if (adv.snippet) drawWrappedText(adv.snippet, { size: 8, indent: 4, spacingAfter: 0.4 });
      drawWrappedText(`Source: ${adv.url}`, { size: 7.5, color: BLUE, indent: 4, spacingAfter: 2 });
    });
  }

  if (sightings.length > 0) {
    drawWrappedText(`Web, Forum & Social Sightings (${sightings.length}):`, {
      size: 9,
      bold: true,
      color: BLUE,
      spacingAfter: 1.5,
    });
    sightings.forEach((s, idx) => {
      const meta = [s.sourceDomain, s.category, s.date].filter(Boolean).join(' | ');
      drawWrappedText(`${idx + 1}. ${s.title}`, { size: 8.8, bold: true, indent: 2, spacingAfter: 0.4 });
      if (meta) drawWrappedText(meta, { size: 8, color: MUTED, indent: 4, spacingAfter: 0.4 });
      if (s.snippet) drawWrappedText(s.snippet, { size: 8, indent: 4, spacingAfter: 0.4 });
      drawWrappedText(`Source: ${s.url}`, { size: 7.5, color: BLUE, indent: 4, spacingAfter: 2 });
    });
  }

  if (photos.length > 0) {
    drawWrappedText(`Verified Vehicle Photos Indexed (${photos.length}):`, {
      size: 9,
      bold: true,
      color: BLUE,
      spacingAfter: 1,
    });
    photos.slice(0, 8).forEach((p, idx) => {
      drawWrappedText(
        `${idx + 1}. [${p.ocrStatus}] ${p.title} (${p.sourceDomain || p.domain}) - ${p.sourceUrl}`,
        { size: 7.8, indent: 3, color: MUTED, spacingAfter: 1 },
      );
    });
  }

  // ============================================================================
  // 10. COMPLETE DVSA MOT & MILEAGE HISTORY (ALL TESTS + ALL DEFECTS)
  // ============================================================================
  drawSectionHeading('Complete DVSA MOT & Mileage History', `${motTests.length} recorded test(s)`);
  if (motTests.length === 0) {
    drawWrappedText('No DVSA MOT history recorded for this vehicle yet.', { size: 8.5, color: MUTED });
  } else {
    motTests.forEach((test) => {
      ensureSpace(12);
      const passed = test.testResult === 'PASSED';
      const dateStr = test.completedDate.slice(0, 10);
      const milesStr =
        typeof test.odometerValue === 'number'
          ? `${test.odometerValue.toLocaleString('en-GB')} ${test.odometerUnit ?? 'mi'}`
          : 'No odometer';
      const expStr = test.expiryDate ? ` | Exp: ${test.expiryDate}` : '';

      doc.setFillColor(...(passed ? GREEN_BG : RED_BG));
      doc.rect(margin, y - 3.3, contentW, 5.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...(passed ? GREEN_TX : RED_TX));
      doc.text(pdfSafe(`${dateStr}  |  ${test.testResult}`), margin + 2, y + 0.5);
      doc.setTextColor(...DARK);
      doc.text(pdfSafe(`${milesStr}${expStr}`), pageW - margin - 2, y + 0.5, { align: 'right' });
      y += 5;

      if (test.defects.length === 0) {
        drawWrappedText('Clean pass - no advisories or failures recorded.', {
          size: 8,
          color: MUTED,
          indent: 3,
          spacingAfter: 1.5,
        });
      } else {
        test.defects.forEach((def) => {
          const isDanger = def.type === 'DANGEROUS' || def.type === 'MAJOR';
          drawWrappedText(`[${def.type}] ${def.text}`, {
            size: 8,
            color: isDanger ? RED_TX : DARK,
            indent: 3,
            spacingAfter: 0.7,
          });
        });
        y += 1;
      }
    });
  }

  // ============================================================================
  // 11. CHRONOLOGICAL VEHICLE LIFE STORY TIMELINE
  // ============================================================================
  if (timeline.length > 0) {
    drawSectionHeading('Chronological Vehicle Life Story Timeline', `${timeline.length} milestone(s)`);
    timeline.slice(0, 25).forEach((ev) => {
      const line = [
        ev.displayDate,
        ev.badge ? `[${ev.badge}]` : null,
        ev.title,
        ev.price,
        ev.mileage,
      ]
        .filter(Boolean)
        .join(' | ');
      drawWrappedText(line, {
        size: 8.3,
        bold: true,
        color: ev.severity === 'critical' ? RED_TX : DARK,
        indent: 2,
        spacingAfter: 0.4,
      });
      if (ev.subtitle || ev.detail) {
        drawWrappedText([ev.subtitle, ev.detail].filter(Boolean).join(' - '), {
          size: 7.8,
          color: MUTED,
          indent: 5,
          spacingAfter: 1.4,
        });
      }
    });
  }

  // ============================================================================
  // 12. ON-SITE VIEWING CO-PILOT NOTES (if user saved checklist ticks or notes)
  // ============================================================================
  const checkedEntries = Object.entries(viewingState.statuses).filter(([, v]) => v !== 'unchecked');
  if (checkedEntries.length > 0 || viewingState.notes.trim().length > 0) {
    drawSectionHeading('On-Site Viewing Co-Pilot Notes');
    if (checkedEntries.length > 0) {
      const passes = checkedEntries.filter(([, v]) => v === 'pass').length;
      const issues = checkedEntries.filter(([, v]) => v === 'issue').length;
      drawWrappedText(`Checklist progress: ${passes} Passed | ${issues} Issues Flagged`, {
        size: 8.5,
        bold: true,
      });
    }
    if (viewingState.notes.trim()) {
      drawWrappedText(`Buyer Notes: ${viewingState.notes.trim()}`, { size: 8.5 });
    }
  }

  // ============================================================================
  // PAGE NUMBERS & BRANDED CAR AI FOOTER ON EVERY PAGE
  // ============================================================================
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 12.5, pageW - margin, pageH - 12.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTED);
    doc.text(
      pdfSafe(
        isDemoReport
          ? `Car AI SAMPLE / DEMO REPORT (NOT LIVE DATA)  |  ${item.candidate.formatted}`
          : `Car AI  |  ${item.candidate.formatted}  |  DVLA, DVSA, SalvageGuide, Experian & Auto Trader`,
      ),
      margin,
      pageH - 8,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 8, { align: 'right' });
  }

  // Output real binary `.pdf` file (Blob for Web download, Base64 for native Android Share)
  const fileName = `${isDemoReport ? 'car-ai-sample-report' : 'car-ai-report'}-${item.candidate.normalised.toLowerCase()}.pdf`;
  const blob = doc.output('blob');
  const dataUri = doc.output('datauristring');
  const base64Data = dataUri.split(',')[1] ?? '';

  await exportBinaryPdf({
    fileName,
    base64Data,
    blob,
    title: `Car AI PDF Report - ${item.candidate.formatted}`,
  });
}
