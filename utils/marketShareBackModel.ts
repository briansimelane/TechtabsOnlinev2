import { Team, TurnDecisions, ProductId, HRRole, PeriodRecord, ZenAuctionState } from '../types';
import { PRODUCTS, SUPPLIERS, HR_ROLES, INITIAL_DECISIONS, SUPPLIER_METRICS, YEAR_0_RECORD, getActiveClassIsALP } from '../constants';
import CONFIG from '../resources/config.json';
import { processTurn } from './SimulationEngine';
import { computeIndustryPerformance } from './industryPerformance';
import { getTeamZenInvestmentShare } from './zenAuctionPermissions';

const EMPLOYEE_PRODUCTIVITY = (CONFIG as any).employee_productivity || {};
const TRAINING_PROGRAMS = (CONFIG as any).training_programs || {};

// Helper: Calculate population standard deviation over exactly 10 slots
export function stdDevP(values: number[]): number {
  const n = 10; // always 10 slots in Excel backModel
  const padded = [...values];
  while (padded.length < n) {
    padded.push(0);
  }
  
  const mean = padded.reduce((sum, v) => sum + v, 0) / n;
  const variance = padded.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / n;
  return Math.sqrt(variance);
}

// Helper: Error function approximation (Abramowitz & Stegun 7.1.26)
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return sign * y;
}

// Helper: Normal cumulative distribution function
export function normCdf(x: number, mu: number, sigma: number): number {
  if (sigma <= 0) return 0.5; // fallback
  return 0.5 * (1 + erf((x - mu) / (sigma * Math.SQRT2)));
}

// Excel market demand schedule (Excel source of truth from §6 with custom per-year facilitator overrides)
export function getMarketDemandForPeriod(productId: ProductId, period: number): number {
  const pName = productId === 'techbook' ? 'TechBook' : (productId === 'zroid' ? 'Zroid' : 'iTab');

  // Check custom facilitator configuration overrides first
  try {
    const overridesRaw = localStorage.getItem('simulation_config_overrides');
    if (overridesRaw) {
      const overrides = JSON.parse(overridesRaw);
      const customYearly = overrides.market_demand?.[pName]?.yearly_units;
      if (customYearly && customYearly[period] !== undefined) {
        return Number(customYearly[period]);
      }
    }
  } catch (e) {}

  const baseDemands: Record<ProductId, number[]> = {
    techbook: [288750, 187588, 240800, 82500],
    zroid: [179888, 260242, 287930, 160000],
    itab: [89750, 127559, 251407, 180000]
  };

  const productBase = baseDemands[productId];
  if (!productBase) return 0;
  
  if (period < productBase.length) {
    return productBase[period];
  }

  const cagr = productId === 'techbook' ? 0.055 : (productId === 'zroid' ? 0.075 : 0.105);
  let val = productBase[productBase.length - 1];
  for (let p = productBase.length; p <= period; p++) {
    val = Math.ceil(val * (1 + cagr));
  }
  return val;
}

// Buying criteria driver weights config (§3 with custom per-year facilitator overrides)
export function getCriterionRating(criterionId: number, productId: ProductId, period: number): number {
  const pName = productId === 'techbook' ? 'TechBook' : (productId === 'zroid' ? 'Zroid' : 'iTab');
  const criteriaKeyMap: Record<number, string> = {
    1: 'Price',
    2: 'Payment_Terms',
    3: 'Availability',
    4: 'Stores',
    5: 'Agents',
    6: 'Staff_Availability',
    7: 'Product_Innovation',
    8: 'Company_Advertising',
    9: 'Product_Advertising'
  };

  // Check custom facilitator configuration overrides first
  try {
    const overridesRaw = localStorage.getItem('simulation_config_overrides');
    if (overridesRaw) {
      const overrides = JSON.parse(overridesRaw);
      const factorKey = criteriaKeyMap[criterionId];
      if (factorKey) {
        const yearWeights = overrides.customer_buying_criteria?.[pName]?.[`${factorKey}_by_year`];
        if (yearWeights && yearWeights[period] !== undefined) {
          return Number(yearWeights[period]);
        }
        const flatWeight = overrides.customer_buying_criteria?.[pName]?.[factorKey];
        if (typeof flatWeight === 'number') {
          return Number(flatWeight);
        }
      }
    }
  } catch (e) {}

  // 1-based indexing for criterionId matching the spec table
  switch (criterionId) {
    case 1: // Price
      if (productId === 'techbook') return 10;
      if (productId === 'zroid') return 5;
      if (productId === 'itab') return (period === 3 || (getActiveClassIsALP() && period >= 3)) ? 8 : 3;
      return 0;
    case 2: // Payment Terms
      if (productId === 'techbook') return 9;
      if (productId === 'zroid') return 3;
      if (productId === 'itab') return 2;
      return 0;
    case 3: // Availability
      if (productId === 'techbook') return 7;
      if (productId === 'zroid') return 6;
      if (productId === 'itab') return 9;
      return 0;
    case 4: // Stores
      if (productId === 'techbook') return 8;
      if (productId === 'zroid') return 8;
      if (productId === 'itab') return 5;
      return 0;
    case 5: // Agents
      if (productId === 'techbook') return 4;
      if (productId === 'zroid') return 7;
      if (productId === 'itab') return 6;
      return 0;
    case 6: // Staff Availability
      if (productId === 'techbook') return 3;
      if (productId === 'zroid') return 4;
      if (productId === 'itab') return 8;
      return 0;
    case 7: // Product Innovation
      if (productId === 'techbook') return 8;
      if (productId === 'zroid') return 8;
      if (productId === 'itab') return 10;
      return 0;
    case 8: // Company Advertising
      if (productId === 'techbook') return 6;
      if (productId === 'zroid') return 9;
      if (productId === 'itab') return 4;
      return 0;
    case 9: // Product Advertising
      if (productId === 'techbook') return 5;
      if (productId === 'zroid') return 10;
      if (productId === 'itab') return 7;
      return 0;
    case 10: // Other
      return 0;
    default:
      return 0;
  }
}

export const BASE_OPENING_STAFF: Record<HRRole, number> = {
  engineers: 22,
  technicians: 28,
  semiSkilled: 37,
  adminSales: 29,
  customerService: 58,
};

export interface RoleHeadcountBreakdown {
  opening: number;
  hire: number;
  closingBeforeAttrition: number;
  closingEsat: number;
  baseAttrition: number;
  additionalAttrition: number;
  attrition: number;
  nextOpening: number;
  salaryPaid: number;
}

export function getTeamRoleHeadcountForPeriod(
  team: Team,
  role: HRRole,
  targetPeriod: number,
  isALPOverride?: boolean
): RoleHeadcountBreakdown {
  let opening = team.history?.[0]?.staffCounts?.[role] ?? BASE_OPENING_STAFF[role];
  if (targetPeriod <= 1 && !team.history?.[1] && !(team.history as any)?.['1']) {
    opening = team.staffCounts?.[role] ?? BASE_OPENING_STAFF[role];
  }

  let hire = 0;
  let closingBeforeAttrition = opening;
  let closingEsat = 0.70;
  let baseAttrition = 0;
  let additionalAttrition = 0;
  let attrition = 0;
  let nextOpening = opening;
  let salaryPaid = 0;

  const isALP = isALPOverride !== undefined ? isALPOverride : getActiveClassIsALP();
  const maxP = Math.max(1, targetPeriod);
  for (let p = 1; p <= maxP; p++) {
    if (p > 1) {
      const prevRec = team.history?.[p - 1] || (team.history as any)?.[String(p - 1)];
      if (prevRec) {
        opening = nextOpening;
      } else if (p === team.currentPeriod) {
        opening = team.staffCounts?.[role] ?? BASE_OPENING_STAFF[role];
      } else {
        opening = nextOpening;
      }
    }

    const dec = getDecisionsForTeamPeriod(team, p);
    const rec = team.history?.[p] || (team.history as any)?.[String(p)];
    const closedPeriodIndustryStaff =
      p < (team.currentPeriod || 1)
        ? (rec?.industry?.staffCounts?.[role] ?? rec?.staffCounts?.[role])
        : undefined;

    if (typeof closedPeriodIndustryStaff === 'number' && Number.isFinite(closedPeriodIndustryStaff)) {
      closingBeforeAttrition = closedPeriodIndustryStaff;
      hire = closingBeforeAttrition - opening;
    } else if (!rec?.decisions && !rec?.draftDecisions && p === 1 && rec?.staffCounts?.[role] !== undefined) {
      closingBeforeAttrition = rec.staffCounts[role];
      hire = closingBeforeAttrition - opening;
    } else {
      hire = dec.hr?.hiring?.[role] ?? 0;
      closingBeforeAttrition = Math.max(0, opening + hire);
    }
    closingEsat = rec?.kpis?.employeeSatisfaction ?? 0.70;
    baseAttrition = Math.floor(closingBeforeAttrition * Math.max(0, 1 - closingEsat));
    salaryPaid = rec?.salaries?.[role] ?? dec.hr?.salaries?.[role] ?? (role === 'engineers' ? 55000 : 0);

    if (isALP && p === 2 && role === 'engineers') {
      additionalAttrition = salaryPaid < 60000 ? 2 : 0;
      attrition = Math.min(closingBeforeAttrition, baseAttrition + additionalAttrition);
      nextOpening = Math.max(0, closingBeforeAttrition - attrition);
    } else {
      additionalAttrition = 0;
      const storedAttr = rec?.staffAttrition?.[role];
      const storedNext = rec?.closingStaffAfterAttrition?.[role];
      const storedConsistent =
        storedAttr !== undefined &&
        storedNext !== undefined &&
        closingBeforeAttrition - storedAttr === storedNext;
      attrition = storedConsistent ? storedAttr : baseAttrition;
      nextOpening = storedConsistent ? storedNext : Math.max(0, closingBeforeAttrition - attrition);
    }
  }

  return {
    opening,
    hire,
    closingBeforeAttrition,
    closingEsat,
    baseAttrition,
    additionalAttrition,
    attrition,
    nextOpening,
    salaryPaid,
  };
}

export function getTeamOpeningStaffForPeriod(
  team: Team,
  targetPeriod = team.currentPeriod,
  isALPOverride?: boolean
): Record<HRRole, number> {
  return {
    engineers: getTeamRoleHeadcountForPeriod(team, 'engineers', targetPeriod, isALPOverride).opening,
    technicians: getTeamRoleHeadcountForPeriod(team, 'technicians', targetPeriod, isALPOverride).opening,
    semiSkilled: getTeamRoleHeadcountForPeriod(team, 'semiSkilled', targetPeriod, isALPOverride).opening,
    adminSales: getTeamRoleHeadcountForPeriod(team, 'adminSales', targetPeriod, isALPOverride).opening,
    customerService: getTeamRoleHeadcountForPeriod(team, 'customerService', targetPeriod, isALPOverride).opening,
  };
}

// Calculate scaled production for capacity checks
export function getScaledProduction(team: Team, decisions: TurnDecisions): Record<ProductId, number> {
  const staffToConfigKey: Record<string, string> = {
    engineers: 'Engineers',
    technicians: 'Technicians',
    semiSkilled: 'Semi-Skilled',
    adminSales: 'Admin & Sales',
    customerService: 'Customer Service'
  };

  const openingStaff = getTeamOpeningStaffForPeriod(team, team.currentPeriod);
  let staffBasedCapacity = 0;
  Object.keys(openingStaff).forEach((r: string) => {
    const count = openingStaff[r as HRRole] || 0;
    const configKey = staffToConfigKey[r] || r;
    const baseUnits = EMPLOYEE_PRODUCTIVITY[configKey]?.base_units_per_employee || 0;
    const trainingLevel = decisions.hr?.trainingLevels?.[r as HRRole] || 'None';
    const trainingEffect = TRAINING_PROGRAMS[trainingLevel]?.productivity_effect || 0;
    staffBasedCapacity += Math.floor(count * baseUnits * (1 + trainingEffect));
  });

  const availableCapacity = Math.max(0, Math.min(team.factoryCapacity || 0, staffBasedCapacity));
  const plannedTotalProduction = Object.values(decisions.operations?.production || {}).reduce((a, b) => a + (b || 0), 0);
  const productionScale = plannedTotalProduction > 0 && plannedTotalProduction > availableCapacity ? (availableCapacity / plannedTotalProduction) : 1;

  const scaled: Record<ProductId, number> = {
    techbook: 0,
    zroid: 0,
    itab: 0
  };
  
  PRODUCTS.forEach(p => {
    const planned = decisions.operations?.production?.[p.id] ?? 0;
    scaled[p.id] = Math.floor(planned * productionScale);
  });

  return scaled;
}

// Helper: Calculate baseline starting capacity before simulation period 1
function getTeamBaseCapacity(team: Team): number {
  if ((team.history?.[0] as any)?.factoryCapacity) return (team.history[0] as any).factoryCapacity;
  let executedChanges = 0;
  for (let p = 1; p < team.currentPeriod; p++) {
    const rec = team.history?.[p] || team.history?.[String(p)];
    if (rec?.decisions?.operations?.capacityChange) {
      executedChanges += rec.decisions.operations.capacityChange;
    }
  }
  return Math.max(0, (team.factoryCapacity ?? 40000) - executedChanges);
}

// Helper: Get total factory capacity for a specific period P
export function getTeamCapacityForPeriod(team: Team, targetPeriod: number): number {
  const baseCap = getTeamBaseCapacity(team);
  let cumulativeChanges = 0;
  for (let p = 1; p <= targetPeriod; p++) {
    const dec = getDecisionsForTeamPeriod(team, p);
    cumulativeChanges += dec.operations?.capacityChange ?? 0;
  }
  return Math.max(0, baseCap + cumulativeChanges);
}

// Helper: Calculate baseline starting stores before simulation period 1
function getTeamBaseStores(team: Team): number {
  if ((team.history?.[0] as any)?.storeCount) return (team.history[0] as any).storeCount;
  let executedChanges = 0;
  for (let p = 1; p < team.currentPeriod; p++) {
    const rec = team.history?.[p] || team.history?.[String(p)];
    if (rec?.decisions?.marketing?.openCloseStores) {
      executedChanges += rec.decisions.marketing.openCloseStores;
    }
  }
  return Math.max(0, (team.storeCount ?? 5) - executedChanges);
}

// Helper: Get total stores for a specific period P
export function getTeamStoreCountForPeriod(team: Team, targetPeriod: number): number {
  const baseStores = getTeamBaseStores(team);
  let cumulativeChanges = 0;
  for (let p = 1; p <= targetPeriod; p++) {
    const dec = getDecisionsForTeamPeriod(team, p);
    cumulativeChanges += dec.marketing?.openCloseStores ?? 0;
  }
  return Math.max(0, baseStores + cumulativeChanges);
}

// Helper: Get total CS headcount for a specific period P
export function getTeamCSHeadcountForPeriod(team: Team, targetPeriod: number): number {
  return getTeamRoleHeadcountForPeriod(team, 'customerService', targetPeriod).closingBeforeAttrition;
}

// Helper: Get total closing features for product up to a specific period P
export function getTeamFeaturesForPeriod(team: Team, targetPeriod: number, productId: ProductId): number {
  let features = team.history?.[0]?.features?.[productId] ?? 0;
  for (let p = 1; p <= targetPeriod; p++) {
    const dec = getDecisionsForTeamPeriod(team, p);
    const splitVal = Number(dec.operations?.rdSplits?.[productId]) || 0;
    const investment = Number(dec.operations?.rdBudget ?? 0) * splitVal;
    
    const alloc = dec.procurement?.supplierAllocation?.[productId] || {};
    let totalAlloc = 0;
    let sumInnov = 0;
    SUPPLIERS.forEach(s => {
      const compVal = Number(alloc[s]?.components) || 0;
      const fgVal = Number(alloc[s]?.finishedGoods) || 0;
      const totalVal = compVal + fgVal;
      if (totalVal > 0) {
        const supplierInnov = dec.supplierOverrides?.innovation?.[s] ?? SUPPLIER_METRICS[s as keyof typeof SUPPLIER_METRICS]?.innovation ?? 5.0;
        sumInnov += supplierInnov * totalVal;
        totalAlloc += totalVal;
      }
    });
    const supplierInnovScore = totalAlloc > 0 ? (sumInnov / totalAlloc) : 6.0;
    const baseFeatures = investment / 2000000;
    const featuresDeveloped = baseFeatures * (supplierInnovScore / 6.0);
    const developed = Math.min(10, Math.ceil(featuresDeveloped));
    features += developed;
  }
  return features;
}

// Calculate closing features developed
export function getClosingFeatures(team: Team, decisions: TurnDecisions, productId: ProductId): number {
  return getTeamFeaturesForPeriod(team, team.currentPeriod, productId);
}

export interface CriterionBreakdown {
  id: number;
  name: string;
  rating: number;
  lowerIsBetter: boolean;
  rawByTeam: number[]; // size = sortedTeams.length
  mu: number;
  sigma: number;
  scoreByTeam: number[];
  weightedByTeam: number[];
}

export interface ProductMarketShareResult {
  productId: ProductId;
  period: number;
  activeByTeam: boolean[];
  activeCount: number;
  criteria: CriterionBreakdown[];
  totalScoreByTeam: number[];
  marketShareByTeam: number[];
  marketDemand: number;
  demandUnitsByTeam: number[];
  availableByTeam: number[];
  unitsSoldByTeam: number[];
}

export function getDecisionsForTeamPeriod(team: Team, period: number): TurnDecisions {
  const rec = team.history?.[period] || team.history?.[String(period)];
  if (rec?.decisions) return rec.decisions;
  if (rec?.draftDecisions) return rec.draftDecisions;

  // Reconstruct executed decisions from history record if rec exists for past period
  if (period < team.currentPeriod && rec) {
    return {
      ...INITIAL_DECISIONS,
      marketing: {
        ...INITIAL_DECISIONS.marketing,
        prices: rec.prices || INITIAL_DECISIONS.marketing.prices,
        advertisingBudget: rec.opex?.marketing ?? INITIAL_DECISIONS.marketing.advertisingBudget,
      },
      hr: {
        ...INITIAL_DECISIONS.hr,
        salaries: rec.salaries || INITIAL_DECISIONS.hr.salaries,
      },
      finance: {
        ...INITIAL_DECISIONS.finance,
        debtorsDays: rec.debtorDays || INITIAL_DECISIONS.finance.debtorsDays,
      }
    };
  }

  // Active period
  if (period === team.currentPeriod && team.draftDecisions) {
    return team.draftDecisions;
  }

  return INITIAL_DECISIONS;
}

// Main BackModel Market Share calculator
export function computeMarketShareBackModel(
  teams: Team[],
  period: number,
  numberOfTeams = teams.length
): ProductMarketShareResult[] {
  const sortedTeams = [...teams].sort((a, b) => a.id.localeCompare(b.id));
  
  const criteriaMeta = [
    { id: 1, name: 'Price', lowerIsBetter: true },
    { id: 2, name: 'Payment Terms', lowerIsBetter: false },
    { id: 3, name: 'Availability', lowerIsBetter: false },
    { id: 4, name: 'Stores', lowerIsBetter: false },
    { id: 5, name: 'Agents', lowerIsBetter: false },
    { id: 6, name: 'Staff Availability', lowerIsBetter: false },
    { id: 7, name: 'Product Innovation', lowerIsBetter: false },
    { id: 8, name: 'Company Advertising', lowerIsBetter: false },
    { id: 9, name: 'Product Advertising', lowerIsBetter: false },
    { id: 10, name: 'Other', lowerIsBetter: false }
  ];

  return PRODUCTS.map(p => {
    let activeByTeam = sortedTeams.map((t, idx) => {
      if (idx >= numberOfTeams) return false;
      const dec = getDecisionsForTeamPeriod(t, period);
      const price = dec.marketing?.prices?.[p.id] ?? 0;
      const forecastedShare = dec.marketing?.forecastedMarketShare?.[p.id] ?? 0;
      const histRev = t.history?.[period]?.revenue?.byProduct?.[p.id] ?? 0;
      return price > 0 || histRev > 0 || forecastedShare >= 0.000001;
    });

    if (!activeByTeam.some(Boolean)) {
      activeByTeam = sortedTeams.map((_, idx) => idx < numberOfTeams);
    }

    const activeCount = activeByTeam.filter(Boolean).length;

    // 2. Collect raw inputs for each criterion
    const criteria: CriterionBreakdown[] = criteriaMeta.map(meta => {
      const rating = getCriterionRating(meta.id, p.id, period);
      
      const rawByTeam = sortedTeams.map((t, idx) => {
        if (!activeByTeam[idx]) return 0;
        const dec = getDecisionsForTeamPeriod(t, period);
        
        switch (meta.id) {
          case 1: // Price
            return dec.marketing?.prices?.[p.id] ?? 0;
          case 2: // Payment Terms
            return dec.finance?.debtorsDays?.[p.id] ?? 0;
          case 3: // Availability
            return getTeamCapacityForPeriod(t, period);
          case 4: // Stores
            return getTeamStoreCountForPeriod(t, period);
          case 5: // Agents
            return dec.marketing?.agentCommission ?? 0;
          case 6: // Staff Availability (CS headcount)
            return getTeamCSHeadcountForPeriod(t, period);
          case 7: // Product Innovation (Closing features)
            return getTeamFeaturesForPeriod(t, period, p.id);
          case 8: // Company Advertising
            return (dec.marketing?.advertisingBudget ?? 0) * (dec.marketing?.generalAdSplit ?? 0);
          case 9: // Product Advertising
            return (dec.marketing?.advertisingBudget ?? 0) * (dec.marketing?.adSplits?.[p.id] ?? 0);
          case 10: // Other
            return 0;
          default:
            return 0;
        }
      });

      // Calculate stats (pad raw values array to length 10 with 0s for STDEVP)
      const rawStdDev = stdDevP(rawByTeam);
      const sigma = rawStdDev * 1 + (rawStdDev === 0 ? 1 : 0); // defaulting sigma to 1 if stddev is 0
      
      // Calculate mu over active teams
      const activeSum = rawByTeam.reduce((sum, v) => sum + v, 0);
      const mu = activeCount === 0 ? 0 : activeSum / activeCount;

      // Compute scores and weighted scores
      const scoreByTeam = rawByTeam.map((raw, idx) => {
        if (!activeByTeam[idx] || raw === 0) return 0;
        
        if (meta.lowerIsBetter) {
          return (1 - normCdf(raw, mu, sigma));
        } else {
          return normCdf(raw, mu, sigma);
        }
      });

      const weightedByTeam = scoreByTeam.map(score => score * rating);

      return {
        id: meta.id,
        name: meta.name,
        rating,
        lowerIsBetter: meta.lowerIsBetter,
        rawByTeam,
        mu,
        sigma,
        scoreByTeam,
        weightedByTeam
      };
    });

    // 3. Total score per team (sum over criteria)
    const totalScoreByTeam = sortedTeams.map((t, tIdx) => {
      if (!activeByTeam[tIdx]) return 0;
      if (period < t.currentPeriod) {
        const rec = t.history?.[period] || (t.history as any)?.[String(period)];
        const snapScore = rec?.industry?.totalScore?.[p.id];
        if (typeof snapScore === 'number' && Number.isFinite(snapScore) && snapScore > 0) {
          return snapScore;
        }
      }
      return criteria.reduce((sum, c) => sum + c.weightedByTeam[tIdx], 0);
    });

    // 4. Market Share per team
    const grandTotal = totalScoreByTeam.reduce((sum, s) => sum + s, 0);
    const marketShareByTeam = sortedTeams.map((t, tIdx) => {
      if (!activeByTeam[tIdx] || grandTotal === 0) return 0;
      if (period < t.currentPeriod) {
        const rec = t.history?.[period] || (t.history as any)?.[String(period)];
        const snapShare = rec?.industry?.marketShare?.[p.id];
        if (typeof snapShare === 'number' && Number.isFinite(snapShare) && snapShare > 0) {
          return snapShare;
        }
      }
      return totalScoreByTeam[tIdx] / grandTotal;
    });

    // 5. Demand & Units Sold
    const marketDemand = getMarketDemandForPeriod(p.id, period);
    const demandUnitsByTeam = marketShareByTeam.map((share, idx) => {
      const t = sortedTeams[idx];
      if (t && period < t.currentPeriod) {
        const rec = t.history?.[period] || (t.history as any)?.[String(period)];
        const snapDemand = rec?.industry?.units?.[p.id]?.demand;
        if (typeof snapDemand === 'number' && Number.isFinite(snapDemand) && snapDemand > 0) {
          return snapDemand;
        }
      }
      return share * marketDemand;
    });
    
    const availableByTeam = sortedTeams.map((t, idx) => {
      if (!activeByTeam[idx]) return 0;

      // CLOSED period: t.inventory / staffing are now the *latest* state, not that period's
      // opening state, so recomputing would drop the opening stock. Use what the engine
      // recorded when the period was run (opening + production + purchases).
      if (period < t.currentPeriod) {
        const rec = t.history?.[period] || t.history?.[String(period)];
        const snap = rec?.industry?.units?.[p.id]?.available;
        if (typeof snap === 'number' && Number.isFinite(snap)) return snap;
        const stored = rec?.market?.availableUnits?.[p.id];
        if (typeof stored === 'number' && Number.isFinite(stored)) return stored;
      }

      const dec = getDecisionsForTeamPeriod(t, period);
      const scaledProd = getScaledProduction(t, dec)[p.id] || 0;
      const reqFG = Number(dec.operations?.reqFinishedGoods?.[p.id]) || 0;
      const allocFG = Object.values(dec.procurement?.supplierAllocation?.[p.id] || {}).reduce((s: number, v: any) => s + (Number(v.finishedGoods) || 0), 0);
      const purchased = Math.max(reqFG, allocFG);
      const opening = Number(t.inventory?.[p.id]) || 0;
      return opening + scaledProd + purchased;
    });

    const unitsSoldByTeam = demandUnitsByTeam.map((demandVal, idx) => {
      if (!activeByTeam[idx]) return 0;
      const t = sortedTeams[idx];
      if (t && period < t.currentPeriod) {
        const rec = t.history?.[period] || (t.history as any)?.[String(period)];
        const snapActual = rec?.industry?.units?.[p.id]?.actual;
        if (typeof snapActual === 'number' && Number.isFinite(snapActual) && snapActual > 0) {
          return snapActual;
        }
      }
      return Math.min(demandVal, availableByTeam[idx]);
    });

    return {
      productId: p.id,
      period,
      activeByTeam,
      activeCount,
      criteria,
      totalScoreByTeam,
      marketShareByTeam,
      marketDemand,
      demandUnitsByTeam,
      availableByTeam,
      unitsSoldByTeam
    };
  });
}

export function computeTeamPeriodBalanceSheet(
  team: Team,
  targetPeriod: number,
  allTeams?: Team[],
  zenAuction?: ZenAuctionState
): PeriodRecord['balanceSheet'] & { openingEquity: number; netProfit: number } {
  if (targetPeriod <= 0) {
    return {
      ...YEAR_0_RECORD.balanceSheet,
      openingEquity: 309707584,
      netProfit: YEAR_0_RECORD.netProfit
    };
  }

  let currentTeamState: Team = {
    ...team,
    currentPeriod: 1,
    cashBalance: YEAR_0_RECORD.balanceSheet.cash,
    factoryCapacity: 14000,
    storeCount: 5,
    inventory: { techbook: 0, zroid: 0, itab: 0 },
    longTermDebt: YEAR_0_RECORD.balanceSheet.longTermDebt,
    shareholdersEquity: YEAR_0_RECORD.balanceSheet.equity,
    history: { 0: YEAR_0_RECORD }
  };

  let lastBs = YEAR_0_RECORD.balanceSheet;
  let lastNetProfit = YEAR_0_RECORD.netProfit;
  let lastOpeningEquity = YEAR_0_RECORD.balanceSheet.equity;

  for (let p = 1; p <= targetPeriod; p++) {
    const decs = getDecisionsForTeamPeriod(team, p);
    const zenInvestment = getTeamZenInvestmentShare(team.id, p, zenAuction);
    const result = processTurn(currentTeamState, decs, [], undefined, undefined, zenInvestment);
    lastOpeningEquity = currentTeamState.shareholdersEquity;
    
    // Ensure Net Profit matches computeIndustryPerformance single source of truth exactly
    try {
      const rec = team.history?.[p] || (team.history as any)?.[String(p)];
      const perfList = computeIndustryPerformance(allTeams && allTeams.length > 0 ? allTeams : [team], p, p === 3 ? zenAuction : undefined);
      const teamPerf = (p < team.currentPeriod && rec?.industry) ? rec.industry : perfList.find(item => item.teamId === team.id);
      if (p < team.currentPeriod && rec?.balanceSheet && rec?.industry && Math.abs((rec.balanceSheet.equity || 0) - (rec.industry.equity || 0)) < 10) {
        lastNetProfit = rec.industry.netProfit ?? rec.netProfit;
        lastBs = rec.balanceSheet;
      } else if (teamPerf) {
        lastNetProfit = teamPerf.netProfit;
        // Re-reconcile equity and cash balance with official industry net profit
        const netProfitDiff = lastNetProfit - result.periodRecord.netProfit;
        const adjustedEquity = teamPerf.equity ?? (result.periodRecord.balanceSheet.equity + netProfitDiff);
        const adjustedCash = result.periodRecord.balanceSheet.cash + (adjustedEquity - result.periodRecord.balanceSheet.equity);
        const invVal = result.periodRecord.balanceSheet.investments || 0;
        lastBs = {
          ...result.periodRecord.balanceSheet,
          equity: adjustedEquity,
          cash: adjustedCash,
          totalAssets: result.periodRecord.balanceSheet.fixedAssets + invVal + adjustedCash + result.periodRecord.balanceSheet.receivables + result.periodRecord.balanceSheet.inventory,
          totalLiabilitiesAndEquity: adjustedEquity + result.periodRecord.balanceSheet.longTermDebt + result.periodRecord.balanceSheet.currentLiabilities
        };
      } else {
        lastBs = result.periodRecord.balanceSheet;
        lastNetProfit = result.periodRecord.netProfit;
      }
    } catch (e) {
      lastBs = result.periodRecord.balanceSheet;
      lastNetProfit = result.periodRecord.netProfit;
    }

    currentTeamState = {
      ...result.newTeamState,
      cashBalance: lastBs.cash,
      shareholdersEquity: lastBs.equity,
    };
  }

  return {
    ...lastBs,
    openingEquity: lastOpeningEquity,
    netProfit: lastNetProfit
  };
}
