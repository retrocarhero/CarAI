import type { ApiMode, PlanTier } from '../types/plateIntel';

export interface PlanCapabilities {
  planTier: PlanTier;
  /** True for Buyer Pass, Trade Pro, or offline Demo/Mock mode */
  canAccessBuyerPass: boolean;
  /** True for Trade Pro or offline Demo/Mock mode */
  canAccessTradePro: boolean;
  /** Determines whether paid One Auto API endpoints should fire automatically on scan */
  shouldAutoFetchPaidApis: (normalisedVrm: string) => boolean;
}

const SANDBOX_DEV_TEST_VRM = 'AB21ABC';

export function getPlanCapabilities(planTier: PlanTier, apiMode: ApiMode): PlanCapabilities {
  const isMock = apiMode === 'mock';
  const canAccessBuyerPass = isMock || planTier === 'buyer_pass' || planTier === 'trade_pro';
  const canAccessTradePro = isMock || planTier === 'trade_pro';

  return {
    planTier,
    canAccessBuyerPass,
    canAccessTradePro,
    shouldAutoFetchPaidApis: (normalisedVrm: string) =>
      canAccessBuyerPass || normalisedVrm === SANDBOX_DEV_TEST_VRM,
  };
}
