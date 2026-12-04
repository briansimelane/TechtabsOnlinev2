import assert from 'assert';
import { INITIAL_DECISIONS, INITIAL_STATE, YEAR_0_RECORD, FINANCE_CONSTANTS } from '../constants';
import { Team, TurnDecisions } from '../types';
import { processTurn } from '../utils/SimulationEngine';
import { computeIndustryPerformance } from '../utils/industryPerformance';
import {
  computeFinancialForecast,
  computeForecastSatisfaction,
  getTeamOpeningBalanceSheet,
  getTrainingCostPerEmployee,
} from '../utils/financialForecast';

function makeTeam(overrides: Partial<Team> = {}): Team {
  return {
    ...INITIAL_STATE.currentTeam,
    id: 'team_fin_test',
    name: 'Finance Test Team',
    universeId: 'class_fin_test',
    currentPeriod: 1,
    cashBalance: YEAR_0_RECORD.balanceSheet.cash,
    longTermDebt: 0,
    shareholdersEquity: YEAR_0_RECORD.balanceSheet.equity,
    history: { 0: YEAR_0_RECORD },
    ...overrides,
  };
}

function makeDecisions(overrides: Partial<TurnDecisions> = {}): TurnDecisions {
  const base: TurnDecisions = JSON.parse(JSON.stringify(INITIAL_DECISIONS));
  return {
    ...base,
    ...overrides,
    marketing: { ...base.marketing, ...(overrides.marketing || {}) },
    operations: { ...base.operations, ...(overrides.operations || {}) },
    hr: { ...base.hr, ...(overrides.hr || {}) },
    procurement: { ...base.procurement, ...(overrides.procurement || {}) },
    finance: { ...base.finance, ...(overrides.finance || {}) },
  };
}

console.log('--- Running Financial Fixes & Balance Sheet Integrity Tests ---');

// Test 1: Zero long-term debt & positive cash => R0 interest in Forecast, Industry Performance, and SimulationEngine
{
  const team = makeTeam({ longTermDebt: 0, cashBalance: 147305847 });
  const decs = makeDecisions({ finance: { ...INITIAL_DECISIONS.finance, debtChange: 0 } });
  team.draftDecisions = decs;

  const ind = computeIndustryPerformance([team], 1)[0];
  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.strictEqual(ind.financeCharges, 0, 'Zero-debt team with positive cash must have R0 financeCharges (no || 50000000 fallback)');
  assert.strictEqual(turn.periodRecord.interest, 0, 'Zero-debt team with positive cash must have R0 engine interest');
  assert.strictEqual(fcst.interest, 0, 'Zero-debt team with positive cash must have R0 forecast interest');
  console.log('✅ Test 1 Passed: Zero debt + positive cash produces R0 interest across engine, industry performance, and forecast');
}

// Test 2: Raising long-term debt in the current period charges 6.5% consistently across all 3 calculations
{
  const team = makeTeam({ longTermDebt: 0, cashBalance: 100000000 });
  const decs = makeDecisions({ finance: { ...INITIAL_DECISIONS.finance, debtChange: 15000000 } });
  team.draftDecisions = decs;

  const expectedInterest = 15000000 * FINANCE_CONSTANTS.interestRate; // 975,000
  const ind = computeIndustryPerformance([team], 1)[0];
  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.strictEqual(ind.financeCharges, expectedInterest, 'Industry performance must charge 6.5% on R15m closing debt');
  assert.strictEqual(turn.periodRecord.interest, expectedInterest, 'Engine must charge 6.5% on R15m closing debt');
  assert.strictEqual(fcst.interest, expectedInterest, 'Forecast must charge 6.5% on R15m closing debt');
  assert.strictEqual(fcst.balanceSheet.longTermDebt, 15000000);
  console.log('✅ Test 2 Passed: Newly raised debt (R15m) charges R975,000 interest consistently across engine, industry, and forecast');
}

// Test 3: Overdraft (negative opening cash, e.g. Alpha -R99,656,278) charges 15% overdraft interest everywhere
{
  const overdraftCash = -99656278;
  const team = makeTeam({ longTermDebt: 0, cashBalance: overdraftCash });
  const decs = makeDecisions({ finance: { ...INITIAL_DECISIONS.finance, debtChange: 0 } });
  team.draftDecisions = decs;

  const expectedOverdraftInterest = Math.abs(overdraftCash) * FINANCE_CONSTANTS.overdraftInterestRate; // 14,948,441.7
  const ind = computeIndustryPerformance([team], 1)[0];
  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, {
    balanceSheet: { ...YEAR_0_RECORD.balanceSheet, cash: overdraftCash },
  });

  assert.strictEqual(ind.financeCharges, Math.round(expectedOverdraftInterest), 'Industry performance must charge 15% overdraft interest');
  assert.ok(Math.abs(turn.periodRecord.interest - expectedOverdraftInterest) < 1, 'Engine must charge 15% overdraft interest');
  assert.ok(Math.abs(fcst.interest - expectedOverdraftInterest) < 1, 'Forecast must charge 15% overdraft interest');
  assert.ok(Math.abs(fcst.overdraftInterest - expectedOverdraftInterest) < 1, 'Forecast overdraftInterest breakdown must match');
  console.log('✅ Test 3 Passed: Negative opening cash (-R99.66m) charges 15% overdraft interest (R14.95m) everywhere');
}

// Test 4: Combined debt + overdraft interest
{
  const team = makeTeam({ longTermDebt: 10000000, cashBalance: -20000000 });
  const decs = makeDecisions({ finance: { ...INITIAL_DECISIONS.finance, debtChange: 5000000 } });
  team.draftDecisions = decs;

  const expected = 15000000 * 0.065 + 20000000 * 0.15; // 975,000 + 3,000,000 = 3,975,000
  const ind = computeIndustryPerformance([team], 1)[0];
  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, {
    balanceSheet: { ...YEAR_0_RECORD.balanceSheet, longTermDebt: 10000000, cash: -20000000 },
  });

  assert.strictEqual(ind.financeCharges, expected);
  assert.strictEqual(turn.periodRecord.interest, expected);
  assert.strictEqual(fcst.interest, expected);
  console.log('✅ Test 4 Passed: Combined debt + overdraft interest equals R3,975,000 everywhere');
}

// Test 5: Forecast Current Liabilities never collapse to R0 when opening payables exist, and Balance Sheet balances exactly
{
  const highEquityBS = {
    cash: 215144966,
    receivables: 265868657,
    inventory: 136676830,
    fixedAssets: 348887605,
    equity: 719539957,
    longTermDebt: 0,
    currentLiabilities: 247038101,
  };
  const team = makeTeam({
    currentPeriod: 3,
    cashBalance: highEquityBS.cash,
    longTermDebt: 0,
    shareholdersEquity: highEquityBS.equity,
  });
  const decs = makeDecisions({
    finance: { ...INITIAL_DECISIONS.finance, equityChange: -100000000, dividends: 10000000, debtChange: 0 },
    marketing: { ...INITIAL_DECISIONS.marketing, openCloseStores: 2 },
    operations: { ...INITIAL_DECISIONS.operations, capacityChange: 10000 },
  });

  const fcst = computeFinancialForecast(team, decs, { balanceSheet: highEquityBS });
  assert.ok(fcst.balanceSheet.currentLiabilities >= highEquityBS.currentLiabilities, 'Forecast Current Liabilities must be >= opening payables (not clamped to 0)');
  assert.ok(Math.abs(fcst.balanceSheet.totalAssets - fcst.balanceSheet.totalLiabilitiesAndEquity) < 0.01, 'Forecast Balance Sheet must balance (Total Assets === Total Liabilities & Equity)');
  const sumAssets = fcst.balanceSheet.fixedAssets + fcst.balanceSheet.cash + fcst.balanceSheet.receivables + fcst.balanceSheet.inventory;
  assert.ok(Math.abs(sumAssets - fcst.balanceSheet.totalAssets) < 0.01, 'Total Assets must equal Fixed Assets + Cash + Receivables + Inventory');
  assert.strictEqual(fcst.depreciation, YEAR_0_RECORD.depreciation, 'Forecast depreciation must match engine (R1,535,965)');
  assert.strictEqual(fcst.cashFlow.investing, -7500000, 'Investing CF must only reflect capacity CapEx (not double-counted store opening)');
  assert.strictEqual(fcst.cashFlow.financing, -110000000, 'Financing CF must reflect equityChange - dividends');
  assert.ok(Math.abs((highEquityBS.cash + fcst.cashFlow.net) - fcst.balanceSheet.cash) < 0.01, 'Opening Cash + Net CF must equal Ending Cash');
  console.log('✅ Test 5 Passed: Forecast Current Liabilities, Total Assets (incl. cash), Depreciation, CapEx, and Cash Flow all reconcile exactly');
}

// Test 6: 0 Days debtors days is preserved (not overridden to 30 days)
{
  const team = makeTeam();
  const decs = makeDecisions({
    finance: { ...INITIAL_DECISIONS.finance, debtorsDays: { techbook: 0, zroid: 0, itab: 0 } },
  });

  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.deepStrictEqual(turn.periodRecord.debtorDays, { techbook: 0, zroid: 0, itab: 0 }, 'Engine must record 0 debtorDays, not 30');
  assert.strictEqual(turn.periodRecord.balanceSheet.receivables, YEAR_0_RECORD.balanceSheet.receivables, '0 Days terms collects 100% of current revenue (0 change in debtors)');
  assert.strictEqual(fcst.balanceSheet.receivables, YEAR_0_RECORD.balanceSheet.receivables, 'Forecast with 0 Days terms collects 100% of current revenue');
  console.log('✅ Test 6 Passed: 0 Days payment terms preserved across engine and forecast (100% cash collection)');
}

// Test 7: Moderate training level calculates R32,000 per employee across engine, industry performance, and forecast
{
  const team = makeTeam();
  const decs = makeDecisions({
    hr: {
      ...INITIAL_DECISIONS.hr,
      trainingLevels: {
        engineers: 'Moderate',
        technicians: 'Moderate',
        semiSkilled: 'Moderate',
        adminSales: 'Moderate',
        customerService: 'Moderate',
      },
    },
  });
  team.draftDecisions = decs;

  const totalStaff = 22 + 28 + 37 + 29 + 58; // 174
  const expectedTraining = totalStaff * 32000; // 5,568,000
  const ind = computeIndustryPerformance([team], 1)[0];
  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.strictEqual(ind.opex.training, expectedTraining, 'Industry performance Moderate training must be R32,000/employee');
  assert.strictEqual(turn.periodRecord.opex.training, expectedTraining, 'Engine Moderate training must be R32,000/employee');
  assert.strictEqual(fcst.opex.training, expectedTraining, 'Forecast Moderate training must be R32,000/employee');
  console.log('✅ Test 7 Passed: Moderate training level computes R32,000/employee consistently (was R0 before)');
}

// Test 8: Zero stores and zero staff do not fall back to hardcoded defaults
{
  const team = makeTeam({
    storeCount: 0,
    staffCounts: { engineers: 0, technicians: 0, semiSkilled: 0, adminSales: 0, customerService: 0 },
  });
  const decs = makeDecisions({
    marketing: { ...INITIAL_DECISIONS.marketing, openCloseStores: 0 },
    hr: {
      ...INITIAL_DECISIONS.hr,
      hiring: { engineers: 0, technicians: 0, semiSkilled: 0, adminSales: 0, customerService: 0 },
    },
  });
  team.draftDecisions = decs;

  const ind = computeIndustryPerformance([team], 1)[0];
  const fcst = computeFinancialForecast(team, decs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.strictEqual(ind.opex.store, 0, '0 stores must incur R0 store costs (not fallback to 5 stores)');
  assert.strictEqual(fcst.opex.store, 0, 'Forecast 0 stores must incur R0 store costs');
  assert.strictEqual(ind.opex.payroll, 0, '0 non-prod staff must incur R0 opex payroll');
  assert.strictEqual(fcst.opex.payroll, 0, 'Forecast 0 non-prod staff must incur R0 opex payroll');
  console.log('✅ Test 8 Passed: Zero stores and zero staff do not fall back to non-zero defaults');
}

// Test 9: Forecast derived ratios (GP%, NP%, ROE) match exact recalculation from Income Statement & Balance Sheet
{
  const team = makeTeam({ longTermDebt: 5000000, cashBalance: -25000000 });
  const decs = makeDecisions({
    finance: { ...INITIAL_DECISIONS.finance, debtChange: 5000000, equityChange: -20000000, dividends: 5000000 },
  });
  const openingBS = getTeamOpeningBalanceSheet(team, [team]);
  const fcst = computeFinancialForecast(team, decs, openingBS, false);

  const manualGpPct = (fcst.grossProfit.total / fcst.revenue.total) * 100;
  const manualNpPct = (fcst.netProfit / fcst.revenue.total) * 100;
  const manualRoe = (fcst.netProfit / fcst.balanceSheet.equity) * 100;

  assert.ok(Math.abs(fcst.grossProfitMargin - manualGpPct) < 1e-9, 'GP% must equal Gross Profit / Revenue * 100');
  assert.ok(Math.abs(fcst.netProfitMargin - manualNpPct) < 1e-9, 'NP% must equal Net Profit / Revenue * 100');
  assert.ok(Math.abs(fcst.roe - manualRoe) < 1e-9, 'ROE must equal Net Profit / Ending Equity * 100');
  console.log('✅ Test 9 Passed: Forecast GP%, NP%, and ROE match exact manual recalculation from Financial Reports');
}

// Test 10: Max Revenue Penalty is reflected in forecast EBITDA and Net Profit
{
  const team = makeTeam();
  const baseDecs = makeDecisions({ marketing: { ...INITIAL_DECISIONS.marketing, prices: { techbook: 6000, zroid: 8250, itab: 11850 } } });
  const overDecs = makeDecisions({ marketing: { ...INITIAL_DECISIONS.marketing, prices: { techbook: 7000, zroid: 8250, itab: 11850 } } });
  const baseFcst = computeFinancialForecast(team, baseDecs, { balanceSheet: YEAR_0_RECORD.balanceSheet });
  const overFcst = computeFinancialForecast(team, overDecs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.strictEqual(baseFcst.maxRevenuePenalty, 0, 'Prices at cap must incur R0 maxRevenuePenalty');
  assert.ok(overFcst.maxRevenuePenalty > 0, 'Prices above cap must incur positive maxRevenuePenalty');
  assert.strictEqual(
    overFcst.ebitda,
    overFcst.grossProfit.total - overFcst.maxRevenuePenalty - overFcst.opex.total,
    'Forecast EBITDA must deduct maxRevenuePenalty'
  );
  console.log('✅ Test 10 Passed: Max Revenue Penalty flows through forecast EBITDA and Net Profit');
}

// Test 11: Unified training cost helper & shared CSAT/ESAT forecast helper
{
  assert.strictEqual(getTrainingCostPerEmployee('None'), 0);
  assert.strictEqual(getTrainingCostPerEmployee('Basic'), 9600);
  assert.strictEqual(getTrainingCostPerEmployee('Moderate'), 32000);
  assert.strictEqual(getTrainingCostPerEmployee('Advanced'), 48000);

  const team = makeTeam();
  const decs = makeDecisions();
  const sat = computeForecastSatisfaction(team, decs, { customerSatisfaction: 0.70, employeeSatisfaction: 0.70 }, false);
  assert.ok(sat.forecastedCSAT >= 0.10 && sat.forecastedCSAT <= 0.95, 'CSAT must be within [0.10, 0.95]');
  assert.ok(sat.forecastedESAT >= 0.10 && sat.forecastedESAT <= 0.95, 'ESAT must be within [0.10, 0.95]');
  console.log('✅ Test 11 Passed: Unified training costs & shared CSAT/ESAT forecast verified');
}

// Test 12: South African corporate tax rate is 27% across engine, industry performance, and forecast
{
  assert.strictEqual(FINANCE_CONSTANTS.taxRate, 0.27, 'FINANCE_CONSTANTS.taxRate must be 0.27 (27%)');
  const team = makeTeam();
  const decs = makeDecisions();
  team.draftDecisions = decs;

  const ind = computeIndustryPerformance([team], 1)[0];
  const turn = processTurn(team, decs, []);
  const fcst = computeFinancialForecast(team, decs, { balanceSheet: YEAR_0_RECORD.balanceSheet });

  assert.ok(turn.periodRecord.ebt > 0, 'EBT must be positive for tax test');
  assert.strictEqual(ind.taxation, Math.round(ind.ebt * 0.27), 'Industry performance tax must be 27% of EBT');
  assert.ok(Math.abs(turn.periodRecord.tax - turn.periodRecord.ebt * 0.27) < 0.01, 'Engine tax must be 27% of EBT');
  assert.ok(Math.abs(fcst.tax - fcst.ebt * 0.27) < 0.01, 'Forecast tax must be 27% of EBT');
  assert.ok(Math.abs(fcst.netProfit - (fcst.ebt - fcst.tax)) < 0.01, 'Forecast Net Profit must equal EBT - 27% Tax');
  console.log('✅ Test 12 Passed: South African corporate tax rate is 27% across engine, industry performance, and forecast');
}

console.log('🎉 All Financial Fixes & Balance Sheet Integrity tests passed successfully!');
