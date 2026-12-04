import CONFIG from '../resources/config.json';
import {
  PRODUCTS,
  STORE_COSTS,
  FINANCE_CONSTANTS,
  SUPPLIERS,
  YEAR_0_RECORD,
  MAX_RETAIL_PRICES,
  ZEN_RESERVE_PRICE,
  ZEN_TRANSFER_COSTS,
  getMarketSize,
} from '../constants';
import { HRRole, ProductId, Team, TurnDecisions, ZenAuctionState } from '../types';
import {
  computeIndustryPerformance,
  getSupplierComponentCost,
  getSupplierFinishedGoodsCost,
  getSupplierPaymentTerms,
} from './industryPerformance';
import {
  computeTeamPeriodBalanceSheet,
  getDecisionsForTeamPeriod,
  getTeamOpeningStaffForPeriod,
} from './marketShareBackModel';
import {
  sCurve,
  MARKET_ANCHORS,
  getProductBuyingWeights,
} from './SimulationEngine';
import { capacityExpansionCost as calculateCapacityExpansionCost } from './capex';
import { getTeamZenInvestmentShare } from './zenAuctionPermissions';

const TRAINING_PROGRAMS = (CONFIG as any).training_programs || {};

export function getTrainingCostPerEmployee(level?: string): number {
  const key = level || 'None';
  return (
    TRAINING_PROGRAMS[key]?.cost_per_employee ??
    (key === 'Basic'
      ? 9600
      : key === 'Moderate'
        ? 32000
        : key === 'Advanced'
          ? 48000
          : 0)
  );
}

export interface FinancialActualsSnapshot {
  balanceSheet: {
    cash: number;
    receivables: number;
    inventory: number;
    fixedAssets: number;
    investments?: number;
    equity: number;
    longTermDebt: number;
    currentLiabilities: number;
  };
}

export function getTeamOpeningBalanceSheet(
  currentTeam: Team,
  realTeams: Team[] = [],
  zenAuction?: ZenAuctionState
): FinancialActualsSnapshot {
  const prevPeriod = Math.max(0, (currentTeam.currentPeriod || 1) - 1);
  const rawRec =
    currentTeam.history?.[prevPeriod] ||
    (currentTeam.history as any)?.[String(prevPeriod)];

  let ind = rawRec?.industry;
  if (!ind && prevPeriod >= 1 && realTeams.length > 0) {
    try {
      const perfList = computeIndustryPerformance(realTeams, prevPeriod, zenAuction);
      ind = perfList.find((p) => p.teamId === currentTeam.id);
    } catch (e) {
      // fallback to balance sheet record
    }
  }

  const bs = computeTeamPeriodBalanceSheet(currentTeam, prevPeriod, realTeams, zenAuction);

  return {
    balanceSheet: {
      cash: bs.cash,
      receivables: bs.receivables,
      inventory: bs.inventory,
      fixedAssets: bs.fixedAssets,
      investments: bs.investments ?? 0,
      equity: ind?.equity ?? bs.equity,
      longTermDebt: bs.longTermDebt,
      currentLiabilities: bs.currentLiabilities,
    },
  };
}

export interface ZenForecastPreview {
  isOwner: boolean;
  ownershipPct: number;
  winningBidAmount: number;
  purchasePriceShare: number;
  totalExternalUnitsSold: number;
  totalExternalSalesRevenue: number;
  totalExternalTransferCost: number;
  totalZenB2BProfit: number;
  netOfOpportunity: number;
}

export function computeTeamZenForecast(
  teamId: string,
  period: number,
  allTeams: Team[] = [],
  zenAuction?: ZenAuctionState
): ZenForecastPreview | undefined {
  if (period !== 3 || !zenAuction?.isAwarded) return undefined;

  const winningBidAmount = zenAuction.winningAmount || ZEN_RESERVE_PRICE;
  const ownerSplits: Record<string, number> =
    zenAuction.jvSplits && Object.keys(zenAuction.jvSplits).length > 0
      ? zenAuction.jvSplits
      : zenAuction.winningTeamId
        ? { [zenAuction.winningTeamId]: 100 }
        : {};

  const ownershipPct = Number(ownerSplits[teamId]) || 0;
  const isOwner = ownershipPct > 0;
  const purchasePriceShare = Math.round(winningBidAmount * (ownershipPct / 100));

  const activeTransferCosts = zenAuction.transferCosts || ZEN_TRANSFER_COSTS;
  const pIds: ProductId[] = ['techbook', 'zroid', 'itab'];

  let totalExternalUnitsSold = 0;
  let totalExternalSalesRevenue = 0;
  let totalExternalTransferCost = 0;
  let totalZenB2BProfit = 0;

  allTeams
    .filter((t) => !t.isArchived)
    .forEach((buyerTeam) => {
      const isBuyerOwner = (Number(ownerSplits[buyerTeam.id]) || 0) > 0;
      if (isBuyerOwner) return;

      const buyerDec = getDecisionsForTeamPeriod(buyerTeam, 3);
      pIds.forEach((pId) => {
        const zenAlloc = buyerDec.procurement?.supplierAllocation?.[pId]?.Zen;
        const compUnits = Number(zenAlloc?.components) || 0;
        const fgUnits = Number(zenAlloc?.finishedGoods) || 0;
        if (compUnits <= 0 && fgUnits <= 0) return;

        const compTransfer =
          activeTransferCosts[pId]?.components ?? ZEN_TRANSFER_COSTS[pId].components;
        const fgTransfer =
          activeTransferCosts[pId]?.finishedGoods ?? ZEN_TRANSFER_COSTS[pId].finishedGoods;

        const compPrice = getSupplierComponentCost(pId, 'Zen', buyerDec);
        const fgPrice = getSupplierFinishedGoodsCost(pId, 'Zen', buyerDec);

        const rev = compUnits * compPrice + fgUnits * fgPrice;
        const tCost = compUnits * compTransfer + fgUnits * fgTransfer;

        totalExternalUnitsSold += compUnits + fgUnits;
        totalExternalSalesRevenue += rev;
        totalExternalTransferCost += tCost;
        totalZenB2BProfit += rev - tCost;
      });
    });

  const netOfOpportunity = isOwner
    ? Math.round(totalZenB2BProfit * (ownershipPct / 100))
    : 0;

  return {
    isOwner,
    ownershipPct,
    winningBidAmount,
    purchasePriceShare,
    totalExternalUnitsSold,
    totalExternalSalesRevenue,
    totalExternalTransferCost,
    totalZenB2BProfit,
    netOfOpportunity,
  };
}

export interface FinancialForecastResult {
  revenue: {
    total: number;
    byProduct: Record<ProductId, number>;
  };
  cogs: {
    total: number;
    byProduct: Record<ProductId, number>;
  };
  grossProfit: {
    total: number;
    byProduct: Record<ProductId, number>;
  };
  maxRevenuePenalty: number;
  opex: {
    marketing: number;
    store: number;
    agents: number;
    payroll: number;
    training: number;
    rd: number;
    other: number;
    total: number;
  };
  ebitda: number;
  depreciation: number;
  interest: number;
  longTermDebtInterest: number;
  overdraftInterest: number;
  ebt: number;
  tax: number;
  otherIncome: number;
  zenForecast?: ZenForecastPreview;
  netProfit: number;
  grossProfitMargin: number;
  netProfitMargin: number;
  roe: number;
  balanceSheet: {
    cash: number;
    receivables: number;
    inventory: number;
    fixedAssets: number;
    investments: number;
    totalAssets: number;
    equity: number;
    longTermDebt: number;
    currentLiabilities: number;
    totalLiabilitiesAndEquity: number;
  };
  cashFlow: {
    operating: number;
    investing: number;
    financing: number;
    net: number;
  };
}

export function computeFinancialForecast(
  currentTeam: Team,
  decisions: TurnDecisions,
  actuals: FinancialActualsSnapshot,
  isALPOverride?: boolean,
  zenAuction?: ZenAuctionState,
  allTeams: Team[] = []
): FinancialForecastResult {
  const currentPeriod = currentTeam.currentPeriod;
  const openingStaff = getTeamOpeningStaffForPeriod(
    currentTeam,
    currentPeriod,
    isALPOverride
  );

  // Helper to get available inventory for sale
  const getAvailableInventory = (productId: ProductId) => {
    const opening = Number(currentTeam.inventory?.[productId]) || 0;
    const production = Number(decisions.operations.production?.[productId]) || 0;
    const reqFG = Number(decisions.operations.reqFinishedGoods?.[productId]) || 0;
    const allocFG = (
      Object.values(decisions.procurement.supplierAllocation?.[productId] || {}) as {
        finishedGoods?: number;
      }[]
    ).reduce((sum: number, alloc) => sum + (Number(alloc?.finishedGoods) || 0), 0);
    const purchased = Math.max(reqFG, allocFG);
    return opening + production + purchased;
  };

  // 1. Revenue & COGS
  const revenueByProduct: Record<ProductId, number> = { techbook: 0, zroid: 0, itab: 0 };
  let totalRevenue = 0;
  let maxRevenuePenalty = 0;

  // Production Staff Costs (Technicians & Semi-skilled)
  let productionPayroll = 0;
  const techCount = Math.max(
    0,
    (openingStaff.technicians ?? 0) + (decisions.hr.hiring?.technicians || 0)
  );
  const techSalary = decisions.hr.salaries?.technicians ?? 0;
  productionPayroll += techCount * techSalary * 8;

  const semiCount = Math.max(
    0,
    (openingStaff.semiSkilled ?? 0) + (decisions.hr.hiring?.semiSkilled || 0)
  );
  const semiSalary = decisions.hr.salaries?.semiSkilled ?? 0;
  productionPayroll += semiCount * semiSalary * 8;

  const totalProdUnitsPlanned =
    (decisions.operations.production?.techbook || 0) +
    (decisions.operations.production?.zroid || 0) +
    (decisions.operations.production?.itab || 0);

  const laborCostPerUnit =
    totalProdUnitsPlanned > 0 ? productionPayroll / totalProdUnitsPlanned : 0;

  const cogsByProduct: Record<ProductId, number> = { techbook: 0, zroid: 0, itab: 0 };
  let totalCogs = 0;

  // Supplier purchases & payment tracking (matches SimulationEngine.ts)
  let purchasesPaidThisPeriod = 0;
  let totalComponentCost = 0;
  let totalFGCost = 0;
  const productionUnitCost = (CONFIG as any).costs?.production?.cost_per_unit || 720;

  PRODUCTS.forEach((p) => {
    const price = decisions.marketing.prices?.[p.id] ?? 0;
    const share = (decisions.marketing.forecastedMarketShare?.[p.id] || 0) / 100;
    const totalMarketSize = getMarketSize(p.id, currentPeriod);
    const demandUnits = Math.round(totalMarketSize * share);
    const availableUnits = getAvailableInventory(p.id);
    const salesUnits = Math.min(demandUnits, availableUnits);

    const prodRev = salesUnits * price;
    revenueByProduct[p.id] = prodRev;
    totalRevenue += prodRev;

    const maxP = MAX_RETAIL_PRICES[p.id];
    if (maxP && price > maxP) {
      maxRevenuePenalty += (price - maxP) * salesUnits;
    }

    const alloc = decisions.procurement.supplierAllocation?.[p.id] || {};
    let productComponentCost = 0;
    let productFGCost = 0;
    let totalAllocComponents = 0;
    let totalAllocFG = 0;

    SUPPLIERS.forEach((supId) => {
      const val = alloc[supId];
      if (!val) return;
      const compVal = Number(val.components) || 0;
      const fgVal = Number(val.finishedGoods) || 0;
      const compPrice = getSupplierComponentCost(p.id, supId, decisions);
      const fgPrice = getSupplierFinishedGoodsCost(p.id, supId, decisions);
      const compCost = compPrice * compVal;
      const fgCost = fgPrice * fgVal;

      productComponentCost += compCost;
      totalAllocComponents += compVal;
      productFGCost += fgCost;
      totalAllocFG += fgVal;

      const agreedTerms = getSupplierPaymentTerms(supId, decisions);
      const termKey = `${agreedTerms}_days`;
      const paymentFactor =
        (CONFIG as any).supplier_payment_factors?.[termKey] ?? 1.0;
      purchasesPaidThisPeriod += (compCost + fgCost) * paymentFactor;
    });

    totalComponentCost += productComponentCost;
    totalFGCost += productFGCost;

    const avgComponentCost =
      totalAllocComponents > 0
        ? productComponentCost / totalAllocComponents
        : p.id === 'techbook'
          ? 1200
          : p.id === 'zroid'
            ? 1400
            : 1000;
    const avgFGUnitCost = totalAllocFG > 0 ? productFGCost / totalAllocFG : 0;
    const manufacturedUnits = decisions.operations.production?.[p.id] || 0;
    const manufacturedUnitCost = avgComponentCost + productionUnitCost + laborCostPerUnit;

    // Allocate sales against FG purchases, manufactured units, then opening inventory (matches SimulationEngine.ts)
    let remainingSales = salesUnits;
    let prodCogs = 0;

    const usedFromFG = Math.min(remainingSales, totalAllocFG);
    prodCogs += usedFromFG * avgFGUnitCost;
    remainingSales -= usedFromFG;

    const usedFromManufactured = Math.min(remainingSales, manufacturedUnits);
    prodCogs += usedFromManufactured * manufacturedUnitCost;
    remainingSales -= usedFromManufactured;

    if (remainingSales > 0) {
      prodCogs += remainingSales * 1500;
    }

    cogsByProduct[p.id] = prodCogs;
    totalCogs += prodCogs;
  });

  if (totalProdUnitsPlanned === 0) {
    totalCogs += productionPayroll;
  }

  const grossProfitTotal = totalRevenue - totalCogs;
  const grossProfitByProduct: Record<ProductId, number> = {
    techbook: revenueByProduct.techbook - cogsByProduct.techbook,
    zroid: revenueByProduct.zroid - cogsByProduct.zroid,
    itab: revenueByProduct.itab - cogsByProduct.itab,
  };

  // 2. Opex
  const marketingOpex = decisions.marketing.advertisingBudget || 0;

  const openingStores = currentTeam.storeCount ?? 0;
  const netStoreChange = decisions.marketing.openCloseStores || 0;
  const totalStores = Math.max(0, openingStores + netStoreChange);
  const storeRunCost = totalStores * STORE_COSTS.running;
  const storeTransCost =
    netStoreChange > 0
      ? netStoreChange * STORE_COSTS.opening
      : netStoreChange < 0
        ? Math.abs(netStoreChange) * STORE_COSTS.closing
        : 0;
  const storeOpex = storeRunCost + storeTransCost;

  const agentCommissionOpex = Math.round(
    totalRevenue * 0.52 * (decisions.marketing.agentCommission || 0)
  );

  // Non-production payroll (Engineers, Admin, CS)
  let nonProdPayroll = 0;

  const engCount = Math.max(
    0,
    (openingStaff.engineers ?? 0) + (decisions.hr.hiring?.engineers || 0)
  );
  nonProdPayroll += engCount * (decisions.hr.salaries?.engineers ?? 0) * 8;

  const adminCount = Math.max(
    0,
    (openingStaff.adminSales ?? 0) + (decisions.hr.hiring?.adminSales || 0)
  );
  nonProdPayroll += adminCount * (decisions.hr.salaries?.adminSales ?? 0) * 8;

  const csCount = Math.max(
    0,
    (openingStaff.customerService ?? 0) +
      (decisions.hr.hiring?.customerService || 0)
  );
  nonProdPayroll += csCount * (decisions.hr.salaries?.customerService ?? 0) * 8;

  let trainingOpex = 0;
  (['engineers', 'technicians', 'semiSkilled', 'adminSales', 'customerService'] as const).forEach(
    (r) => {
      const count = Math.max(
        0,
        (openingStaff[r] ?? 0) + (decisions.hr.hiring?.[r] || 0)
      );
      const level = decisions.hr?.trainingLevels?.[r] || 'None';
      trainingOpex += count * getTrainingCostPerEmployee(level);
    }
  );
  const rdOpex = decisions.operations.rdBudget || 0;

  const subtotalOpex =
    marketingOpex + storeOpex + agentCommissionOpex + nonProdPayroll + trainingOpex + rdOpex;
  const year0OtherOpexSum =
    YEAR_0_RECORD.opex.marketing +
    YEAR_0_RECORD.opex.store +
    YEAR_0_RECORD.opex.agents +
    YEAR_0_RECORD.opex.payroll +
    YEAR_0_RECORD.opex.training +
    YEAR_0_RECORD.opex.rd;
  const otherOpexRatio = YEAR_0_RECORD.opex.other / year0OtherOpexSum;
  const otherOpex = Math.round(subtotalOpex * otherOpexRatio);
  const totalOpex = subtotalOpex + otherOpex;

  const opexBreakdown = {
    marketing: marketingOpex,
    store: storeOpex,
    agents: agentCommissionOpex,
    payroll: nonProdPayroll,
    training: trainingOpex,
    rd: rdOpex,
    other: otherOpex,
    total: totalOpex,
  };

  const ebitda = grossProfitTotal - maxRevenuePenalty - totalOpex;

  // 3. Depreciation & Fixed Assets (matches SimulationEngine.ts: only capacity expansion is CapEx; store opening is OpEx)
  const currentFixedAssets = actuals.balanceSheet.fixedAssets;
  const totalCapEx = calculateCapacityExpansionCost(decisions.operations.capacityChange);
  const depreciation = YEAR_0_RECORD.depreciation; // 1,535,965
  const fixedAssets = currentFixedAssets + totalCapEx - depreciation;

  // 4. Debt, Overdraft & Interest Expense
  const openingCash = actuals.balanceSheet.cash;
  const currentDebt = actuals.balanceSheet.longTermDebt ?? 0;
  const debtChange = decisions.finance.debtChange || 0;
  const longTermDebt = Math.max(0, currentDebt + debtChange);
  const longTermDebtInterest = longTermDebt * FINANCE_CONSTANTS.interestRate;
  const overdraftInterest =
    openingCash < 0
      ? Math.abs(openingCash) * (FINANCE_CONSTANTS.overdraftInterestRate || 0.15)
      : 0;
  const interest = longTermDebtInterest + overdraftInterest;

  const ebt = ebitda - depreciation - interest;
  const tax = ebt > 0 ? ebt * FINANCE_CONSTANTS.taxRate : 0;

  // Live Zen B2B Profit Preview (Other Income for owning teams in Year 3 once auction is awarded)
  const zenForecast = computeTeamZenForecast(
    currentTeam.id,
    currentPeriod,
    allTeams,
    zenAuction
  );
  const otherIncome = zenForecast?.netOfOpportunity ?? 0;
  const netProfit = ebt - tax + otherIncome;

  // 5. Balance Sheet Items (aligned with SimulationEngine.ts)
  const openingEquity = actuals.balanceSheet.equity;
  const equityChange = decisions.finance.equityChange || 0;
  const dividends = decisions.finance.dividends || 0;
  const endingEquity = openingEquity + equityChange + netProfit - dividends;

  // Receivables using payment timing factors (preserving 0 Days)
  let collectedCashFromSales = 0;
  PRODUCTS.forEach((p) => {
    const pRev = revenueByProduct[p.id] || 0;
    const pDays = decisions.finance.debtorsDays?.[p.id] ?? 30;
    const termKey = `${pDays}_days`;
    const productTiming = (CONFIG as any).payment_timing_factors?.[p.name] || {};
    const collectionRate =
      productTiming?.[termKey]?.base_quarter ??
      productTiming?.[termKey]?.collection_pattern?.[0] ??
      1.0;
    collectedCashFromSales += pRev * collectionRate;
  });
  const changeInDebtors = totalRevenue - collectedCashFromSales;
  const startDebtors = actuals.balanceSheet.receivables ?? YEAR_0_RECORD.balanceSheet.receivables;
  const receivables = Math.max(0, startDebtors + changeInDebtors);

  // Inventory value (matches SimulationEngine.ts)
  const startInventoryValue =
    actuals.balanceSheet.inventory ?? YEAR_0_RECORD.balanceSheet.inventory;
  const productionCost = PRODUCTS.reduce(
    (sum, p) =>
      sum +
      (decisions.operations.production?.[p.id] || 0) * (productionUnitCost + laborCostPerUnit),
    0
  );
  const inventoryValue = Math.max(
    0,
    startInventoryValue + productionCost + totalComponentCost + totalFGCost - totalCogs
  );

  // Current Liabilities (Trade Payables / Creditors, matches SimulationEngine.ts)
  const startCreditors =
    actuals.balanceSheet.currentLiabilities ?? YEAR_0_RECORD.balanceSheet.currentLiabilities;
  const currentLiabilities = Math.max(
    0,
    startCreditors + totalComponentCost + totalFGCost - purchasesPaidThisPeriod
  );

  // Investments (Non-Current Asset: opening investments + current-period Zen acquisition share)
  const startInvestments = actuals.balanceSheet.investments ?? 0;
  const zenInvestmentThisPeriod = getTeamZenInvestmentShare(
    currentTeam.id,
    currentPeriod,
    zenAuction
  );
  const investments = startInvestments + zenInvestmentThisPeriod;

  // Reconciled Ending Cash (ensures Assets === Liabilities + Equity; Zen purchase share is deducted from cash)
  const endingCash =
    endingEquity +
    longTermDebt +
    currentLiabilities -
    receivables -
    inventoryValue -
    fixedAssets -
    investments;

  const totalAssets = fixedAssets + investments + endingCash + receivables + inventoryValue;
  const totalLiabilitiesAndEquity = endingEquity + longTermDebt + currentLiabilities;

  // Cash Flow Statement (reconciled to Ending Cash)
  const netCashFlow = endingCash - openingCash;
  const totalInvestingOutflow = totalCapEx + zenInvestmentThisPeriod;
  const investingCashFlow = totalInvestingOutflow === 0 ? 0 : -totalInvestingOutflow;
  const financingCashFlow = debtChange + equityChange - dividends;
  const operatingCashFlow = netCashFlow - investingCashFlow - financingCashFlow;

  const grossProfitMargin = totalRevenue > 0 ? (grossProfitTotal / totalRevenue) * 100 : 0;
  const netProfitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;
  const roe = endingEquity !== 0 ? (netProfit / endingEquity) * 100 : 0;

  return {
    revenue: {
      total: totalRevenue,
      byProduct: revenueByProduct,
    },
    cogs: {
      total: totalCogs,
      byProduct: cogsByProduct,
    },
    grossProfit: {
      total: grossProfitTotal,
      byProduct: grossProfitByProduct,
    },
    maxRevenuePenalty,
    opex: opexBreakdown,
    ebitda,
    depreciation,
    interest,
    longTermDebtInterest,
    overdraftInterest,
    ebt,
    tax,
    otherIncome,
    ...(zenForecast ? { zenForecast } : {}),
    netProfit,
    grossProfitMargin,
    netProfitMargin,
    roe,
    balanceSheet: {
      cash: endingCash,
      receivables,
      inventory: inventoryValue,
      fixedAssets,
      investments,
      totalAssets,
      equity: endingEquity,
      longTermDebt,
      currentLiabilities,
      totalLiabilitiesAndEquity,
    },
    cashFlow: {
      operating: operatingCashFlow,
      investing: investingCashFlow,
      financing: financingCashFlow,
      net: netCashFlow,
    },
  };
}

export function computeForecastSatisfaction(
  currentTeam: Team,
  decisions: TurnDecisions,
  prevKPIs?: { customerSatisfaction?: number; employeeSatisfaction?: number },
  isALPOverride?: boolean
): { forecastedCSAT: number; forecastedESAT: number } {
  const currentPeriod = currentTeam.currentPeriod || 1;
  const pastPeriod = currentPeriod - 1;
  const pastPeriodRecord =
    currentTeam.history?.[pastPeriod] ||
    (currentTeam.history as any)?.[String(pastPeriod)];
  const pastInd = pastPeriodRecord?.industry;

  const prevESAT =
    pastInd?.kpis?.employeeSatisfaction ??
    pastPeriodRecord?.kpis?.employeeSatisfaction ??
    prevKPIs?.employeeSatisfaction ??
    0.70;
  const prevCSAT =
    pastInd?.kpis?.customerSatisfaction ??
    pastPeriodRecord?.kpis?.customerSatisfaction ??
    prevKPIs?.customerSatisfaction ??
    0.70;

  const getAvailableInventory = (productId: ProductId) => {
    const opening = Number(currentTeam.inventory?.[productId]) || 0;
    const production = Number(decisions.operations.production?.[productId]) || 0;
    const reqFG = Number(decisions.operations.reqFinishedGoods?.[productId]) || 0;
    const allocFG = (
      Object.values(decisions.procurement.supplierAllocation?.[productId] || {}) as {
        finishedGoods?: number;
      }[]
    ).reduce((s, v) => s + (Number(v?.finishedGoods) || 0), 0);
    return opening + production + Math.max(reqFG, allocFG);
  };

  const baseProductivities: Record<HRRole, number> = {
    engineers: 1900,
    technicians: 1500,
    semiSkilled: 1150,
    adminSales: 2600,
    customerService: 1300,
  };
  const trainingEffects: Record<string, number> = {
    None: 0,
    Basic: 0.03,
    Moderate: 0.055,
    Advanced: 0.10,
  };
  const trainingFactorByLevel: Record<string, number> = {
    None: 0.0,
    Basic: 0.04,
    Moderate: 0.10,
    Advanced: 0.15,
  };
  const MARKET_BASE_SALARIES: Record<HRRole, number> = {
    engineers: 55000,
    technicians: 38000,
    semiSkilled: 30000,
    adminSales: 20000,
    customerService: 9250,
  };

  const openingStaff = getTeamOpeningStaffForPeriod(
    currentTeam,
    currentPeriod,
    isALPOverride
  );
  const hrRoles: HRRole[] = [
    'engineers',
    'technicians',
    'semiSkilled',
    'adminSales',
    'customerService',
  ];
  const staffCountsForecast: Record<HRRole, number> = {
    engineers: 0,
    technicians: 0,
    semiSkilled: 0,
    adminSales: 0,
    customerService: 0,
  };
  hrRoles.forEach((r) => {
    staffCountsForecast[r] = Math.max(
      0,
      (openingStaff[r] || 0) + (decisions.hr.hiring?.[r] || 0)
    );
  });

  const totalProductionUnits = PRODUCTS.reduce(
    (sum, p) => sum + (decisions.operations.production?.[p.id] || 0),
    0
  );
  let totalSalesUnits = 0;
  PRODUCTS.forEach((p) => {
    const share = decisions.marketing.forecastedMarketShare?.[p.id] || 0;
    const demand = Math.round((getMarketSize(p.id, currentPeriod) * share) / 100);
    const available = getAvailableInventory(p.id);
    totalSalesUnits += Math.min(demand, available);
  });
  const requiredCS = Math.ceil(totalSalesUnits / 1300) || 20;

  const getRoleCap = (r: HRRole) => {
    const count = staffCountsForecast[r] || 0;
    const trainLevel = decisions.hr.trainingLevels?.[r] || 'None';
    const prodEff = trainingEffects[trainLevel] ?? 0;
    return count * (baseProductivities[r] || 0) * (1 + prodEff);
  };

  const engCap = getRoleCap('engineers');
  const techCap = getRoleCap('technicians');
  const semiCap = getRoleCap('semiSkilled');
  const adminCap = getRoleCap('adminSales');
  const csCap = getRoleCap('customerService');

  const utilizationByRole: Record<HRRole, number> = {
    engineers: engCap > 0 ? totalProductionUnits / engCap : 1.0,
    technicians: techCap > 0 ? totalProductionUnits / techCap : 1.0,
    semiSkilled: semiCap > 0 ? totalProductionUnits / semiCap : 1.0,
    adminSales: adminCap > 0 ? totalSalesUnits / adminCap : 1.0,
    customerService: csCap > 0 ? totalSalesUnits / csCap : 1.0,
  };

  const prevSalaries =
    currentPeriod > 1 && pastPeriodRecord?.salaries
      ? pastPeriodRecord.salaries
      : MARKET_BASE_SALARIES;

  let totalStaffCount = 0;
  let sumSalaryChange = 0;
  let sumTrainingFactor = 0;
  let sumUtilization = 0;

  hrRoles.forEach((r) => {
    const count = staffCountsForecast[r] || 0;
    if (count <= 0) return;

    totalStaffCount += count;

    const baseSal = MARKET_BASE_SALARIES[r];
    const prevSal = prevSalaries[r] ?? baseSal;
    const newSal = decisions.hr.salaries?.[r] ?? prevSal;
    const vsBase = baseSal > 0 ? (newSal - baseSal) / baseSal : 0;
    const vsPrev = prevSal > 0 ? (newSal - prevSal) / prevSal : 0;
    const change = vsPrev < 0 ? vsPrev : 0.65 * vsBase + 0.35 * vsPrev;
    sumSalaryChange += change * count;

    const trainLevel = decisions.hr.trainingLevels?.[r] || 'None';
    const tf = trainingFactorByLevel[trainLevel] ?? 0.0;
    sumTrainingFactor += tf * count;

    const ut = utilizationByRole[r] ?? 1.0;
    sumUtilization += ut * count;
  });

  const weightedSalaryChange =
    totalStaffCount > 0
      ? Math.max(-0.20, Math.min(0.50, sumSalaryChange / totalStaffCount))
      : 0;
  const weightedTrainingFactor =
    totalStaffCount > 0 ? sumTrainingFactor / totalStaffCount : 0;
  const weightedUtilization =
    totalStaffCount > 0 ? sumUtilization / totalStaffCount : 1.0;

  const salaryEffect =
    weightedSalaryChange >= 0
      ? 0.28 * weightedSalaryChange
      : 0.45 * weightedSalaryChange;
  const utilizationEffect =
    weightedUtilization > 1.0 ? 0.25 * (weightedUtilization - 1.0) : 0.0;
  const utilizationBonus =
    weightedUtilization < 1.0 ? 0.12 * (1.0 - weightedUtilization) : 0.0;

  const rawTargetESAT =
    0.715 +
    salaryEffect +
    0.55 * weightedTrainingFactor -
    utilizationEffect +
    utilizationBonus;
  const targetESAT =
    rawTargetESAT > 0.78 ? 0.78 + 0.45 * (rawTargetESAT - 0.78) : rawTargetESAT;
  const calculatedESAT = prevESAT * 0.55 + targetESAT * 0.45;
  const esatChangeVal = calculatedESAT - prevESAT;
  const limitedESAT = prevESAT + Math.max(-0.08, Math.min(0.08, esatChangeVal));
  const forecastedESAT = Math.min(0.95, Math.max(0.10, limitedESAT));

  // CSAT (matches SimulationEngine.ts & Dashboard.tsx)
  let totalSalesUnitsForCSAT = 0;
  let sumProductCSAT = 0;

  PRODUCTS.forEach((p) => {
    const w = getProductBuyingWeights(p.id, currentPeriod, Boolean(isALPOverride));
    const sPrice = sCurve(
      decisions.marketing.prices?.[p.id] ?? 0,
      MARKET_ANCHORS.price[p.name.toLowerCase()] || MARKET_ANCHORS.price[p.id],
      false
    );
    const terms = decisions.finance.debtorsDays?.[p.id] ?? 30;
    const sTerms = sCurve(terms, MARKET_ANCHORS.paymentTerms, true);

    const productRDSplit = decisions.operations.rdSplits?.[p.id] || 0;
    const productRD = (decisions.operations.rdBudget || 0) * productRDSplit;
    const innovBase = 2000000;
    const estimatedInnovScore = Math.min(
      10,
      (productRD / innovBase) * 2 + (currentTeam.features?.[p.id] || 0) * 0.5
    );
    const sInnov = sCurve(estimatedInnovScore, MARKET_ANCHORS.innovation, true);

    const productAd =
      (decisions.marketing.advertisingBudget || 0) *
        (decisions.marketing.adSplits?.[p.id] || 0) +
      (decisions.marketing.generalAdSplit
        ? (decisions.marketing.advertisingBudget || 0) *
          decisions.marketing.generalAdSplit *
          0.5
        : 0);
    const sAd = sCurve(productAd, MARKET_ANCHORS.adSpend, true);

    const totalStores =
      (currentTeam.storeCount ?? 0) + (decisions.marketing.openCloseStores || 0);
    const sStores = sCurve(totalStores, MARKET_ANCHORS.stores, true);
    const sAgents = sCurve(
      decisions.marketing.agentCommission || 0,
      MARKET_ANCHORS.agents,
      true
    );

    const totalWeight =
      (w.price || 0) +
      (w.terms || 0) +
      (w.innov || 0) +
      (w.ad || 0) +
      (w.stores || 0) +
      (w.agents || 0);
    const rawScore =
      (sPrice * (w.price || 1) +
        sTerms * (w.terms || 1) +
        sInnov * (w.innov || 1) +
        sAd * (w.ad || 1) +
        sStores * (w.stores || 1) +
        sAgents * (w.agents || 1)) /
      Math.max(1, totalWeight);

    const share = decisions.marketing.forecastedMarketShare?.[p.id] || 0;
    const demand = Math.round((getMarketSize(p.id, currentPeriod) * share) / 100);
    const available = getAvailableInventory(p.id);
    const unitsSold = Math.min(demand, available);

    sumProductCSAT += rawScore * unitsSold;
    totalSalesUnitsForCSAT += unitsSold;
  });

  const weightedCustomerScore =
    totalSalesUnitsForCSAT > 0 ? sumProductCSAT / totalSalesUnitsForCSAT : 0.5;

  let totalSalesDemand = 0;
  let sumStockoutPenalty = 0;
  PRODUCTS.forEach((p) => {
    const share = decisions.marketing.forecastedMarketShare?.[p.id] || 0;
    const demand = Math.round((getMarketSize(p.id, currentPeriod) * share) / 100);
    const available = getAvailableInventory(p.id);
    const stockoutRatio = demand > 0 ? available / demand : 1.0;
    const effectiveRatio = Math.min(1.0, stockoutRatio / 0.90);
    const penalty = effectiveRatio < 1.0 ? 0.08 * (1.0 - effectiveRatio) : 0.0;
    sumStockoutPenalty += penalty * demand;
    totalSalesDemand += demand;
  });
  const avgStockoutPenalty =
    totalSalesDemand > 0 ? sumStockoutPenalty / totalSalesDemand : 0.0;

  const csAgentRatio =
    requiredCS > 0 ? staffCountsForecast.customerService / requiredCS : 1.0;
  const csAgentEffect =
    csAgentRatio >= 1.0
      ? Math.min(0.045, 0.015 + 0.03 * (csAgentRatio - 1.0))
      : -0.08 * (1.0 - csAgentRatio);

  const rawTargetCSAT =
    0.555 + 0.42 * weightedCustomerScore + csAgentEffect - avgStockoutPenalty;
  const targetCSAT =
    rawTargetCSAT > 0.78 ? 0.78 + 0.45 * (rawTargetCSAT - 0.78) : rawTargetCSAT;
  const calculatedCSAT = prevCSAT * 0.55 + targetCSAT * 0.45;
  const csatChangeVal = calculatedCSAT - prevCSAT;
  const limitedCSAT = prevCSAT + Math.max(-0.09, Math.min(0.09, csatChangeVal));
  const forecastedCSAT = Math.min(0.95, Math.max(0.10, limitedCSAT));

  return { forecastedCSAT, forecastedESAT };
}
