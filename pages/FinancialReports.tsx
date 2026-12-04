import React, { useState, useMemo } from 'react';
import { useSimulation } from '../contexts/SimulationContext';
import { PRODUCTS, MARKET_SIZES, STORE_COSTS, HR_CONSTANTS, FINANCE_CONSTANTS, COMPONENT_COSTS, FINISHED_GOODS_COSTS, SUPPLIERS, LAST_YEAR_DATA, YEAR_0_RECORD, getMarketSize } from '../constants';
import { ProductId, HRRole, PeriodRecord } from '../types';
import { FileText, PieChart as PieChartIcon, TrendingUp, DollarSign, Activity, BarChart as BarChartIcon, Globe, Scale, Shield } from 'lucide-react';
import { 
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, 
  ComposedChart, Line, Cell
} from 'recharts';
import { formatCurrency, formatNumber, formatPercent } from '../utils/numberFormat';
import { computeIndustryPerformance, getSupplierComponentCost } from '../utils/industryPerformance';
import { computeFinancialForecast } from '../utils/financialForecast';
import { getTeamZenInvestmentShare } from '../utils/zenAuctionPermissions';
import { processTurn } from '../utils/SimulationEngine';
import { getDecisionsForTeamPeriod, computeTeamPeriodBalanceSheet } from '../utils/marketShareBackModel';
import { getEdition } from '../utils/editions';
import { processTurnGlobalMarkets } from '../utils/editions/globalMarkets/engine';
import { ExposureReport, ValueCreationReport, CovenantsFundingReport, MarketDeskReport } from './editions/globalMarkets/GlobalMarketsReports';
import { capacityExpansionCost as calculateCapacityExpansionCost } from '../utils/capex';

// --- Types & Interfaces for Reports ---
type ReportTab = 'summary' | 'income' | 'balance' | 'cashflow' | 'exposure' | 'valueCreation' | 'covenantsFunding' | 'marketDesk';

const FinancialReports: React.FC = () => {
  const { decisions, currentTeam, lastPeriodKPIs, classes, currentClassId } = useSimulation();
  const [activeTab, setActiveTab] = useState<ReportTab>('summary');

  const currentClass = classes.find(c => c.id === currentClassId);
  const edition = getEdition(currentClass);
  const isGlobalMarkets = edition?.id === 'global-markets';
  const prevPeriod = Math.max(0, currentTeam.currentPeriod - 1);
  const [selectedGmPeriod, setSelectedGmPeriod] = useState<number>(currentTeam.currentPeriod);

  const realTeams = useMemo(() => {
    return currentClass?.teams ? currentClass.teams.filter(t => !t.isArchived).sort((a, b) => a.id.localeCompare(b.id)) : [];
  }, [currentClass]);

  const actuals = useMemo(() => {
    const prevPeriod = Math.max(0, currentTeam.currentPeriod - 1);
    const rawRec = currentTeam.history?.[prevPeriod] || currentTeam.history?.[String(prevPeriod)];

    // Direct tie-back to Industry Performance snapshot
    let ind = rawRec?.industry;
    if (!ind && prevPeriod >= 1 && realTeams.length > 0) {
      try {
        const perfList = computeIndustryPerformance(realTeams, prevPeriod, currentClass?.zenAuction);
        ind = perfList.find(p => p.teamId === currentTeam.id);
      } catch (e) {
        console.warn("Could not compute prior industry performance fallback:", e);
      }
    }

    const bs = computeTeamPeriodBalanceSheet(currentTeam, prevPeriod, realTeams, currentClass?.zenAuction);

    const prevRevenue = ind?.totalRevenue ?? rawRec?.revenue?.total ?? YEAR_0_RECORD.revenue.total;
    const prevCogs = ind?.totalCogs ?? rawRec?.cogs?.total ?? YEAR_0_RECORD.cogs.total;
    const prevGrossProfit = ind?.grossProfit ?? rawRec?.grossProfit?.total ?? YEAR_0_RECORD.grossProfit.total;
    const prevEbitda = ind?.ebitda ?? rawRec?.ebitda ?? YEAR_0_RECORD.ebitda;
    const prevDepr = ind?.depreciation ?? rawRec?.depreciation ?? YEAR_0_RECORD.depreciation;
    const prevInterest = ind?.financeCharges ?? ind?.interest ?? rawRec?.interest ?? YEAR_0_RECORD.interest;
    const prevEbt = ind?.ebt ?? rawRec?.ebt ?? YEAR_0_RECORD.ebt;
    const prevTax = ind?.taxation ?? rawRec?.tax ?? YEAR_0_RECORD.tax;
    const prevOtherIncome = ind?.otherIncome ?? rawRec?.otherIncome ?? 0;
    const prevAlpOpportunities = ind?.alpOpportunities ?? rawRec?.alpOpportunities;
    const prevNetProfit = ind?.netProfit ?? bs.netProfit;

    const prevOpex = {
      marketing: ind?.opex?.marketing ?? rawRec?.opex?.marketing ?? YEAR_0_RECORD.opex.marketing,
      store: ind?.opex?.store ?? rawRec?.opex?.store ?? YEAR_0_RECORD.opex.store,
      agents: ind?.opex?.agents ?? rawRec?.opex?.agents ?? YEAR_0_RECORD.opex.agents,
      payroll: ind?.opex?.payroll ?? rawRec?.opex?.payroll ?? YEAR_0_RECORD.opex.payroll,
      training: ind?.opex?.training ?? rawRec?.opex?.training ?? YEAR_0_RECORD.opex.training,
      rd: ind?.opex?.rd ?? rawRec?.opex?.rd ?? YEAR_0_RECORD.opex.rd,
      other: ind?.opex?.other ?? rawRec?.opex?.other ?? YEAR_0_RECORD.opex.other,
      total: ind?.opex?.total ?? ind?.totalOpex ?? rawRec?.opex?.total ?? YEAR_0_RECORD.opex.total
    };

    return {
      period: prevPeriod,
      revenue: {
        total: prevRevenue,
        byProduct: ind?.revenueByProduct || rawRec?.revenue?.byProduct || YEAR_0_RECORD.revenue.byProduct
      },
      cogs: {
        total: prevCogs,
        byProduct: ind?.cogsByProduct || rawRec?.cogs?.byProduct || YEAR_0_RECORD.cogs.byProduct
      },
      grossProfit: {
        total: prevGrossProfit,
        byProduct: ind?.gpByProduct || rawRec?.grossProfit?.byProduct || YEAR_0_RECORD.grossProfit.byProduct
      },
      ebitda: prevEbitda,
      depreciation: prevDepr,
      interest: prevInterest,
      ebt: prevEbt,
      tax: prevTax,
      otherIncome: prevOtherIncome,
      alpOpportunities: prevAlpOpportunities,
      netProfit: prevNetProfit,
      opex: prevOpex,
      balanceSheet: {
        cash: bs.cash,
        receivables: bs.receivables,
        inventory: bs.inventory,
        fixedAssets: bs.fixedAssets,
        investments: bs.investments ?? 0,
        totalAssets: bs.totalAssets,
        equity: ind?.equity ?? bs.equity,
        openingEquity: bs.openingEquity,
        netProfit: prevNetProfit,
        longTermDebt: bs.longTermDebt,
        currentLiabilities: bs.currentLiabilities,
        totalLiabilities: bs.longTermDebt + bs.currentLiabilities,
        totalLiabilitiesAndEquity: bs.totalLiabilitiesAndEquity
      }
    };
  }, [currentTeam, realTeams]);

  const prevActuals = useMemo(() => {
    const prevPrevPeriod = currentTeam.currentPeriod - 2;
    if (prevPrevPeriod >= 0 && currentTeam.history?.[prevPrevPeriod]) {
      return currentTeam.history[prevPrevPeriod];
    }
    // Fallback for Year 0's prior period (Year -1 opening balances)
    return {
      period: -1,
      revenue: { total: 0, byProduct: { techbook: 0, zroid: 0, itab: 0 } },
      cogs: { total: 0, byProduct: { techbook: 0, zroid: 0, itab: 0 } },
      grossProfit: { total: 0, byProduct: { techbook: 0, zroid: 0, itab: 0 } },
      opex: { marketing: 0, store: 0, agents: 0, payroll: 0, training: 0, rd: 0, other: 0, total: 0 },
      ebitda: 0,
      depreciation: 0,
      interest: 0,
      ebt: 0,
      tax: 0,
      netProfit: 0,
      balanceSheet: {
        cash: 106316215,
        receivables: 47500000,
        inventory: 112334926,
        fixedAssets: 285995500,
        totalAssets: 551974711,
        equity: 309707584,
        longTermDebt: 0,
        currentLiabilities: 242439057,
        totalLiabilitiesAndEquity: 551974711
      },
      cashFlow: { operating: 0, investing: 0, financing: 0, net: 0 },
      debtorDays: { techbook: 30, zroid: 30, itab: 30 },
      creditorDays: 30,
      interestCoverage: 0,
      kpis: {
        revenue: 0,
        netProfit: 0,
        marketShare: { techbook: 0, zroid: 0, itab: 0 },
        customerSatisfaction: 0,
        employeeSatisfaction: 0
      }
    } as PeriodRecord;
  }, [currentTeam]);

  // Variance helpers
  const calculateVar = (forecastVal: number, actualVal: number) => {
      if (actualVal === 0) return forecastVal > 0 ? '+100%' : '0%';
      const pct = ((forecastVal - actualVal) / actualVal) * 100;
      return `${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%`;
  };
  const getVarColor = (forecastVal: number, actualVal: number, isExpense = false) => {
      if (forecastVal === actualVal) return 'text-slate-500';
      const isHigher = forecastVal > actualVal;
      const isGood = isExpense ? !isHigher : isHigher;
      return isGood ? 'text-emerald-600 font-bold' : 'text-red-500 font-bold';
  };

  // --- Calculations (Forecast Logic) ---

  const forecast = useMemo(() => {
    if (isGlobalMarkets && edition) {
      try {
        const gmResult = processTurnGlobalMarkets(currentTeam, decisions, [], edition);
        const rec = gmResult.periodRecord;
        return {
          revenue: rec.revenue,
          cogs: rec.cogs,
          grossProfit: rec.grossProfit,
          opex: rec.opex,
          ebitda: rec.ebitda,
          depreciation: rec.depreciation,
          interest: rec.interest,
          ebt: rec.ebt,
          tax: rec.tax,
          netProfit: rec.netProfit,
          balanceSheet: rec.balanceSheet,
          cashFlow: rec.cashFlow,
          gm: rec.gm
        };
      } catch (err) {
        console.error('Error generating GM pro-forma forecast:', err);
      }
    }

    return computeFinancialForecast(
      currentTeam,
      decisions,
      actuals,
      Boolean(currentClass?.isActionLearningProject),
      currentClass?.zenAuction,
      realTeams
    );
  }, [decisions, currentTeam, actuals, isGlobalMarkets, edition, currentClass?.isActionLearningProject, currentClass?.zenAuction, realTeams]);

  const currentPeriodZenInvestment = useMemo(
    () => getTeamZenInvestmentShare(currentTeam.id, currentTeam.currentPeriod, currentClass?.zenAuction),
    [currentTeam.id, currentTeam.currentPeriod, currentClass?.zenAuction]
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-24">
      
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900">Financial Reports</h1>
          <p className="text-slate-500 mt-1">Comprehensive financial analysis and decision summary (Actuals tied to Industry Performance).</p>
        </div>
        
        {/* Tabs */}
        <div className="bg-white p-1 rounded-lg border border-slate-200 shadow-sm flex overflow-x-auto max-w-full whitespace-nowrap">
            {[
                { id: 'summary', label: 'Decisions Summary', icon: FileText },
                { id: 'income', label: 'Income Statement', icon: DollarSign },
                { id: 'balance', label: 'Balance Sheet', icon: PieChartIcon },
                { id: 'cashflow', label: 'Cash Flow', icon: Activity },
                ...(isGlobalMarkets ? [
                  { id: 'exposure', label: 'Exposure Report', icon: Globe },
                  { id: 'valueCreation', label: 'Value Creation Report', icon: TrendingUp },
                  { id: 'covenantsFunding', label: 'Covenants & Funding', icon: Scale },
                  { id: 'marketDesk', label: 'Market Desk', icon: BarChartIcon },
                ] : [])
            ].map((tab) => (
                <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as ReportTab)}
                    className={`flex items-center px-3 sm:px-4 py-2 rounded-md text-xs sm:text-sm font-medium transition-all shrink-0 ${
                        activeTab === tab.id 
                        ? 'bg-blue-600 text-white shadow-sm' 
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                >
                    <tab.icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 sm:mr-2" />
                    {tab.label}
                </button>
            ))}
        </div>
      </div>

      {/* Content Area */}
      <div className="min-h-[600px]">
          
          {/* 1. DECISIONS SUMMARY */}
          {activeTab === 'summary' && (
             <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                 
                 {/* Team Details */}
                 <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                     <div className="bg-blue-600 px-4 py-2 text-white font-bold text-sm">Team & Period Details</div>
                     <div className="p-4 space-y-3 text-sm">
                         <div className="flex justify-between border-b border-slate-100 pb-2">
                             <span className="text-slate-600">Current Period:</span>
                             <span className="font-bold">Year {currentTeam.currentPeriod}</span>
                         </div>
                         <div className="flex justify-between border-b border-slate-100 pb-2">
                             <span className="text-slate-600">Team Name:</span>
                             <span className="font-bold">{currentTeam.name}</span>
                         </div>
                         <div className="flex justify-between border-b border-slate-100 pb-2">
                             <span className="text-slate-600">Cash Balance{currentPeriodZenInvestment > 0 ? ' (after Zen Investment)' : ''}:</span>
                             <span className={`font-mono font-bold ${(currentTeam.cashBalance - currentPeriodZenInvestment) < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                               {formatCurrency(currentTeam.cashBalance - currentPeriodZenInvestment)}
                             </span>
                         </div>
                         {currentPeriodZenInvestment > 0 && (
                           <div className="flex justify-between border-b border-slate-100 pb-2">
                               <span className="text-slate-600">Zen Investment (JV Share):</span>
                               <span className="font-mono text-indigo-700 font-bold">{formatCurrency(currentPeriodZenInvestment)}</span>
                           </div>
                         )}
                         <div className="flex justify-between">
                             <span className="text-slate-600">Store Count:</span>
                             <span className="font-bold">{currentTeam.storeCount}</span>
                         </div>
                     </div>
                 </div>

                 {/* Marketing */}
                 <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                     <div className="bg-blue-600 px-4 py-2 text-white font-bold text-sm">Marketing Decisions</div>
                     <div className="p-4 space-y-3 text-sm">
                         <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Prices</p>
                             {PRODUCTS.map(p => (
                                 <div key={p.id} className="flex justify-between py-1">
                                     <span className="text-slate-600">{p.name}</span>
                                     <span className="font-mono">R {decisions.marketing.prices[p.id]?.toLocaleString() || 0}</span>
                                 </div>
                             ))}
                         </div>
                         <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Forecasted Share</p>
                             {PRODUCTS.map(p => (
                                 <div key={p.id} className="flex justify-between py-1">
                                     <span className="text-slate-600">{p.name}</span>
                                     <span className="font-mono">{formatPercent(decisions.marketing.forecastedMarketShare[p.id] || 0, 2)}</span>
                                 </div>
                             ))}
                         </div>
                         <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Advertising</p>
                             <div className="flex justify-between py-1">
                                 <span className="text-slate-600">Budget</span>
                                 <span className="font-mono">R {decisions.marketing.advertisingBudget.toLocaleString()}</span>
                             </div>
                         </div>
                         {Boolean(currentClass?.isActionLearningProject) && (currentTeam.currentPeriod === 2 || currentTeam.currentPeriod === 3) && (
                           <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Regional Market Opportunities</p>
                             <div className="flex justify-between items-center py-1">
                               <span className="text-slate-600">Botswana (Alliance)</span>
                               <span className={`font-bold text-xs px-2 py-0.5 rounded ${decisions.marketing.alpOpportunities?.botswana ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                                 {decisions.marketing.alpOpportunities?.botswana ? 'Entering Market' : 'Not Entering'}
                               </span>
                             </div>
                             {currentTeam.currentPeriod === 2 ? (
                               <div className="flex justify-between items-center py-1">
                                 <span className="text-slate-600">Mozambique (Agent)</span>
                                 <span className={`font-bold text-xs px-2 py-0.5 rounded ${decisions.marketing.alpOpportunities?.mozambique ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                                   {decisions.marketing.alpOpportunities?.mozambique ? 'Entering Market' : 'Not Entering'}
                                 </span>
                               </div>
                             ) : (
                               <div className="flex justify-between items-center py-1">
                                 <span className="text-slate-600">Mozambique</span>
                                 <span className="text-xs text-amber-700 font-semibold">Closed (Import Restrictions)</span>
                               </div>
                             )}
                           </div>
                         )}
                     </div>
                 </div>

                 {/* Operations */}
                 <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                     <div className="bg-blue-600 px-4 py-2 text-white font-bold text-sm">Operations Decisions</div>
                     <div className="p-4 space-y-3 text-sm">
                         <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Production Units</p>
                             {PRODUCTS.map(p => (
                                 <div key={p.id} className="flex justify-between py-1">
                                     <span className="text-slate-600">{p.name}</span>
                                     <span className="font-mono">{decisions.operations.production[p.id]?.toLocaleString() || 0}</span>
                                 </div>
                             ))}
                         </div>
                         <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Purchase Units (FG)</p>
                             {PRODUCTS.map(p => (
                                 <div key={p.id} className="flex justify-between py-1">
                                     <span className="text-slate-600">{p.name}</span>
                                     <span className="font-mono">{decisions.operations.reqFinishedGoods[p.id]?.toLocaleString() || 0}</span>
                                 </div>
                             ))}
                         </div>
                         <div>
                             <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">Expansion</p>
                             <div className="flex justify-between py-1">
                                 <span className="text-slate-600">Capacity Change</span>
                                 <span className="font-mono">{decisions.operations.capacityChange.toLocaleString()}</span>
                             </div>
                         </div>
                         <div>
                              <p className="font-bold text-slate-800 mb-1 border-b border-slate-100">R & D</p>
                              <div className="flex justify-between py-1">
                                  <span className="text-slate-600">Budget</span>
                                  <span className="font-mono">R {decisions.operations.rdBudget.toLocaleString()}</span>
                              </div>
                              {PRODUCTS.map(p => (
                                  <div key={p.id} className="flex justify-between py-1 pl-2 text-xs">
                                      <span className="text-slate-500">Split: {p.name}</span>
                                      <span className="font-mono">{formatPercent(decisions.operations.rdSplits[p.id] || 0, 2)}</span>
                                  </div>
                              ))}
                          </div>
                     </div>
                 </div>

                 {/* HR */}
                  <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                      <div className="bg-blue-600 px-4 py-2 text-white font-bold text-sm">Human Resources Decisions</div>
                       <div className="p-4 overflow-x-auto">
                           <table className="w-full text-xs sm:text-sm whitespace-nowrap">
                              <thead>
                                  <tr className="text-xs text-slate-500 border-b border-slate-100">
                                      <th className="text-left pb-1">Role</th>
                                      <th className="text-right pb-1 font-semibold">Recruit</th>
                                      <th className="text-right pb-1 font-semibold">Salary</th>
                                      <th className="text-right pb-1 font-semibold pl-3">Training</th>
                                  </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-50">
                                  {(['engineers', 'technicians', 'semiSkilled', 'adminSales', 'customerService'] as HRRole[]).map(r => (
                                      <tr key={r}>
                                          <td className="py-1 text-slate-700 capitalize">{r.replace(/([A-Z])/g, ' $1').trim()}</td>
                                          <td className="py-1 text-right font-mono">{decisions.hr.hiring[r]}</td>
                                          <td className="py-1 text-right font-mono">R {decisions.hr.salaries[r].toLocaleString()}</td>
                                          <td className="py-1 text-right font-mono pl-3">{decisions.hr.trainingLevels[r] || 'None'}</td>
                                      </tr>
                                  ))}
                              </tbody>
                          </table>
                      </div>
                  </div>

                  {/* Finance */}
                  <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                      <div className="bg-blue-600 px-4 py-2 text-white font-bold text-sm">Finance Decisions</div>
                      <div className="p-4 space-y-3 text-sm">
                          {PRODUCTS.map(p => (
                              <div key={p.id} className="flex justify-between border-b border-slate-100 pb-2">
                                  <span className="text-slate-600">Debtors Days ({p.name})</span>
                                  <span className="font-bold">{decisions.finance.debtorsDays[p.id] || 0} Days</span>
                              </div>
                          ))}
                          <div className="flex justify-between border-b border-slate-100 pb-2">
                              <span className="text-slate-600">Debt Change</span>
                              <span className="font-mono">R {decisions.finance.debtChange.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between">
                              <span className="text-slate-600">Equity Change</span>
                              <span className="font-mono">R {decisions.finance.equityChange.toLocaleString()}</span>
                          </div>
                      </div>
                  </div>

                  {/* Procurement */}
                  <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
                      <div className="bg-blue-600 px-4 py-2 text-white font-bold text-sm">Procurement Decisions</div>
                      <div className="p-4 space-y-3 text-sm">
                          {PRODUCTS.map(p => {
                              const alloc = decisions.procurement.supplierAllocation[p.id] || {};
                              const allocEntries = Object.entries(alloc) as [string, { components: number; finishedGoods: number }][];
                              const hasAllocations = allocEntries.some(([_, val]) => val.components > 0 || val.finishedGoods > 0);
                              
                              return (
                                  <div key={p.id} className="border-b border-slate-100 pb-2 last:border-0 last:pb-0">
                                      <p className="font-bold text-slate-800 mb-1">{p.name}</p>
                                      {hasAllocations ? (
                                          <div className="space-y-1 pl-2">
                                              {allocEntries.map(([supKey, val]) => {
                                                  if (val.components <= 0 && val.finishedGoods <= 0) return null;
                                                  return (
                                                      <div key={supKey} className="flex justify-between text-xs">
                                                          <span className="text-slate-600 capitalize">{supKey}</span>
                                                          <span className="font-mono">
                                                              {val.components > 0 && `${val.components.toLocaleString()} Comp`}
                                                              {val.components > 0 && val.finishedGoods > 0 && " | "}
                                                              {val.finishedGoods > 0 && `${val.finishedGoods.toLocaleString()} FG`}
                                                          </span>
                                                      </div>
                                                  );
                                              })}
                                          </div>
                                      ) : (
                                          <p className="text-xs text-slate-400 pl-2 italic">No allocations</p>
                                      )}
                                  </div>
                              );
                          })}
                      </div>
                  </div>

                  {/* Treasury & International Markets Decisions (Global Markets Edition) */}
                  {isGlobalMarkets && (
                    <div className="bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden md:col-span-2 xl:col-span-3">
                      <div className="bg-indigo-700 px-4 py-2.5 text-white font-bold text-sm flex justify-between items-center">
                        <div className="flex items-center gap-2">
                          <Globe size={16} />
                          <span>Treasury & International Markets Decisions</span>
                        </div>
                        <span className="text-xs font-semibold px-2 py-0.5 bg-indigo-500/40 rounded">
                          Multi-Market & Risk Desk
                        </span>
                      </div>

                      <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
                        {/* Col 1: Regional Markets Expansion */}
                        <div className="space-y-3">
                          <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-1 flex items-center gap-1.5">
                            <Globe size={13} className="text-indigo-600" />
                            <span>Regional Market Expansion</span>
                          </h4>

                          {/* South Africa */}
                          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-1 text-xs">
                            <div className="flex justify-between items-center">
                              <span className="font-bold text-slate-900">🇿🇦 South Africa (Domestic)</span>
                              <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">Active</span>
                            </div>
                            <div className="text-slate-500 text-[11px]">Channel: Company Stores and Agents</div>
                            <div className="flex justify-between pt-1 border-t border-slate-200/60 font-mono text-[11px]">
                              <span>Prices (R):</span>
                              <span>TB: R {decisions.marketing?.prices?.techbook?.toLocaleString()} | ZR: R {decisions.marketing?.prices?.zroid?.toLocaleString()} | IT: R {decisions.marketing?.prices?.itab?.toLocaleString()}</span>
                            </div>
                          </div>

                          {/* Nigeria */}
                          {(() => {
                            const m = decisions.markets?.ng;
                            const isActive = m?.active ?? false;
                            const channel = m?.channel || 'DISTRIBUTOR';
                            return (
                              <div className={`p-2.5 rounded-lg border space-y-1 text-xs ${isActive ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-100 opacity-80'}`}>
                                <div className="flex justify-between items-center">
                                  <span className="font-bold text-slate-900">🇳🇬 Nigeria</span>
                                  <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                                    {isActive ? 'Active' : 'Not Entered'}
                                  </span>
                                </div>
                                {isActive ? (
                                  <>
                                    <div className="text-slate-600 text-[11px] flex justify-between">
                                      <span>Channel:</span>
                                      <span className="font-semibold">{channel === 'OWN' ? 'Company Stores (R 12.5m CapEx)' : 'Distributor (R 5.0m CapEx, 15% cut)'}</span>
                                    </div>
                                    <div className="flex justify-between pt-1 border-t border-slate-200/60 font-mono text-[11px]">
                                      <span>Prices (₦):</span>
                                      <span>TB: ₦{m?.prices?.techbook?.toLocaleString() || '—'} | ZR: ₦{m?.prices?.zroid?.toLocaleString() || '—'} | IT: ₦{m?.prices?.itab?.toLocaleString() || '—'}</span>
                                    </div>
                                    <div className="flex justify-between text-slate-500 text-[11px]">
                                      <span>Debtor Terms:</span>
                                      <span className="font-mono">{m?.debtorDays?.techbook || 75} / {m?.debtorDays?.zroid || 75} / {m?.debtorDays?.itab || 75} Days</span>
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-slate-400 text-[11px] italic">No active operations this period</div>
                                )}
                              </div>
                            );
                          })()}

                          {/* Kenya */}
                          {(() => {
                            const m = decisions.markets?.ke;
                            const isActive = m?.active ?? false;
                            const channel = m?.channel || 'DISTRIBUTOR';
                            return (
                              <div className={`p-2.5 rounded-lg border space-y-1 text-xs ${isActive ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50 border-slate-100 opacity-80'}`}>
                                <div className="flex justify-between items-center">
                                  <span className="font-bold text-slate-900">🇰🇪 Kenya</span>
                                  <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${isActive ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                                    {isActive ? 'Active' : 'Not Entered'}
                                  </span>
                                </div>
                                {isActive ? (
                                  <>
                                    <div className="text-slate-600 text-[11px] flex justify-between">
                                      <span>Channel:</span>
                                      <span className="font-semibold">{channel === 'OWN' ? 'Company Stores (R 7.5m CapEx)' : 'Distributor (R 3.0m CapEx, 12% cut)'}</span>
                                    </div>
                                    <div className="flex justify-between pt-1 border-t border-slate-200/60 font-mono text-[11px]">
                                      <span>Prices (KSh):</span>
                                      <span>TB: {m?.prices?.techbook?.toLocaleString() || '—'} | ZR: {m?.prices?.zroid?.toLocaleString() || '—'} | IT: {m?.prices?.itab?.toLocaleString() || '—'}</span>
                                    </div>
                                    <div className="flex justify-between text-slate-500 text-[11px]">
                                      <span>Debtor Terms:</span>
                                      <span className="font-mono">{m?.debtorDays?.techbook || 40} / {m?.debtorDays?.zroid || 40} / {m?.debtorDays?.itab || 40} Days</span>
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-slate-400 text-[11px] italic">No active operations this period</div>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Col 2: FX Risk & Hedging Strategy */}
                        <div className="space-y-3">
                          <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-1 flex items-center gap-1.5">
                            <Shield size={13} className="text-indigo-600" />
                            <span>FX Risk & Hedging Desk</span>
                          </h4>

                          {(() => {
                            const hedges = decisions.treasury?.hedges || {};
                            const exposures = [
                              { id: 'USD_COSTS', label: 'USD Component Sourcing', curr: 'USD', defaultTenor: 12 },
                              { id: 'NGN_REVENUE', label: 'NGN Sales Revenue', curr: 'NGN', defaultTenor: 12 },
                              { id: 'KES_REVENUE', label: 'KES Sales Revenue', curr: 'KES', defaultTenor: 6 },
                            ];

                            return (
                              <div className="space-y-2">
                                {exposures.map(exp => {
                                  const h = hedges[exp.id];
                                  const cover = h?.coverPct ?? 0;
                                  const tenor = h?.tenorMonths ?? exp.defaultTenor;

                                  return (
                                    <div key={exp.id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex justify-between items-center text-xs">
                                      <div>
                                        <div className="font-semibold text-slate-800">{exp.label}</div>
                                        <div className="text-slate-400 text-[11px]">Tenor: {tenor} Months ({exp.curr})</div>
                                      </div>
                                      <div className="text-right">
                                        <span className={`font-mono font-bold px-2 py-0.5 rounded text-xs ${cover > 0 ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-200 text-slate-600'}`}>
                                          {cover}% Covered
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Col 3: Funding & Capital Structure */}
                        <div className="space-y-3">
                          <h4 className="font-bold text-xs uppercase tracking-wider text-slate-500 border-b border-slate-100 pb-1 flex items-center gap-1.5">
                            <DollarSign size={13} className="text-indigo-600" />
                            <span>Funding & Capital Strategy</span>
                          </h4>

                          <div className="space-y-2 text-xs">
                            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex justify-between items-center">
                              <span className="text-slate-600">Borrowing Currency:</span>
                              <span className="font-bold font-mono text-slate-900 px-2 py-0.5 bg-slate-200 rounded">
                                {decisions.treasury?.fundingCurrency || 'ZAR'}
                              </span>
                            </div>

                            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 flex justify-between items-center">
                              <span className="text-slate-600">Rate Basis:</span>
                              <span className="font-bold font-mono text-slate-900">
                                {decisions.treasury?.rateBasis === 'FLOATING' ? 'Floating (Benchmark + Spread)' : 'Fixed (Benchmark + 1.0% Fixed Premium)'}
                              </span>
                            </div>

                            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                              <div className="text-slate-600">Planned Net Profit Commitment:</div>
                              <div className="font-bold font-mono text-base text-indigo-700">
                                R {(decisions.treasury?.plannedNetProfit || 0).toLocaleString()}
                              </div>
                              <p className="text-[10px] text-slate-400">
                                Governs the Delivery Against Plan score on the Value Creation scorecard across all periods.
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

             </div>
          )}

          {/* 2. INCOME STATEMENT */}
          {activeTab === 'income' && (
              <div>
                  
                  {/* Table */}
                  <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
                      <div className="p-4 sm:p-6">
                           <h3 className="text-lg font-bold text-slate-800 mb-4">Income Statement Forecast</h3>
                           <div className="overflow-x-auto">
                               <table className="w-full text-xs sm:text-sm whitespace-nowrap">
                               <thead>
                                   <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                       <th className="py-3 px-4 text-left">Item</th>
                                       <th className="py-3 px-4 text-right">Forecast Year {currentTeam.currentPeriod}</th>
                                       <th className="py-3 px-4 text-right">Actual Year {currentTeam.currentPeriod - 1}</th>
                                       <th className="py-3 px-4 text-right w-20">Var %</th>
                                   </tr>
                               </thead>
                               <tbody className="divide-y divide-slate-100">
                                   {/* Revenue */}
                                   <tr className="font-bold bg-slate-50/50">
                                       <td className="py-2 px-4">Total Revenue</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(forecast.revenue.total)}</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(actuals.revenue.total)}</td>
                                       <td className={`py-2 px-4 text-right ${getVarColor(forecast.revenue.total, actuals.revenue.total)}`}>
                                           {calculateVar(forecast.revenue.total, actuals.revenue.total)}
                                       </td>
                                   </tr>
                                   {PRODUCTS.map(p => (
                                       <tr key={`rev-${p.id}`}>
                                           <td className="py-1 px-8 text-slate-500">- {p.name} Revenue</td>
                                           <td className="py-1 px-4 text-right">{formatCurrency(forecast.revenue.byProduct[p.id])}</td>
                                           <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.revenue.byProduct[p.id])}</td>
                                           <td className="py-1 px-4 text-right text-slate-400">{calculateVar(forecast.revenue.byProduct[p.id], actuals.revenue.byProduct[p.id])}</td>
                                       </tr>
                                   ))}
                                   
                                   {/* COGS */}
                                   <tr className="font-bold bg-slate-50/50 border-t border-slate-200">
                                       <td className="py-2 px-4">Total COGS</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(forecast.cogs.total)}</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(actuals.cogs.total)}</td>
                                       <td className={`py-2 px-4 text-right ${getVarColor(forecast.cogs.total, actuals.cogs.total, true)}`}>
                                           {calculateVar(forecast.cogs.total, actuals.cogs.total)}
                                       </td>
                                   </tr>
                                   {PRODUCTS.map(p => (
                                       <tr key={`cogs-${p.id}`}>
                                           <td className="py-1 px-8 text-slate-500">- {p.name} COGS</td>
                                           <td className="py-1 px-4 text-right">{formatCurrency(forecast.cogs.byProduct[p.id])}</td>
                                           <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.cogs.byProduct[p.id])}</td>
                                           <td className="py-1 px-4 text-right text-slate-400">{calculateVar(forecast.cogs.byProduct[p.id], actuals.cogs.byProduct[p.id])}</td>
                                       </tr>
                                   ))}

                                   {/* Gross Profit */}
                                   <tr className="font-bold bg-blue-50/30 text-blue-900 border-t border-b border-blue-100">
                                       <td className="py-2.5 px-4">Gross Profit</td>
                                       <td className="py-2.5 px-4 text-right">{formatCurrency(forecast.grossProfit.total)}</td>
                                       <td className="py-2.5 px-4 text-right">{formatCurrency(actuals.grossProfit.total)}</td>
                                       <td className={`py-2.5 px-4 text-right ${getVarColor(forecast.grossProfit.total, actuals.grossProfit.total)}`}>
                                           {calculateVar(forecast.grossProfit.total, actuals.grossProfit.total)}
                                       </td>
                                   </tr>

                                   {/* Max Revenue Penalty */}
                                   {Boolean((actuals as any)?.maxRevenuePenalty || (forecast as any)?.maxRevenuePenalty) && (
                                       <tr className="font-semibold text-amber-900 bg-amber-50/60 border-b border-amber-200">
                                           <td className="py-2 px-6 text-amber-800">Less: Max Revenue Penalty</td>
                                           <td className="py-2 px-4 text-right text-slate-400">{formatCurrency((forecast as any)?.maxRevenuePenalty || 0)}</td>
                                           <td className="py-2 px-4 text-right text-amber-700 font-bold">{formatCurrency((actuals as any)?.maxRevenuePenalty || 0)}</td>
                                           <td className="py-2 px-4 text-right text-slate-400">-</td>
                                       </tr>
                                   )}

                                   {/* Opex Header */}
                                   <tr className="font-bold bg-slate-50/50">
                                       <td className="py-2 px-4" colSpan={4}>Operating Expenses</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">Marketing & Advertising</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.marketing)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.marketing)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.marketing, actuals.opex.marketing, true)}`}>{calculateVar(forecast.opex.marketing, actuals.opex.marketing)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">Store Lease & Recurrent</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.store)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.store)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.store, actuals.opex.store, true)}`}>{calculateVar(forecast.opex.store, actuals.opex.store)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">Sales Agent Commission</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.agents)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.agents)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.agents, actuals.opex.agents, true)}`}>{calculateVar(forecast.opex.agents, actuals.opex.agents)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">Non-Prod Staff Payroll</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.payroll)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.payroll)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.payroll, actuals.opex.payroll, true)}`}>{calculateVar(forecast.opex.payroll, actuals.opex.payroll)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">Staff Development & Training</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.training)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.training)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.training, actuals.opex.training, true)}`}>{calculateVar(forecast.opex.training, actuals.opex.training)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">R & D Investment</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.rd)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.rd)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.rd, actuals.opex.rd, true)}`}>{calculateVar(forecast.opex.rd, actuals.opex.rd)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-600">Other Overhead (Admin/Util)</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.opex.other)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.opex.other)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.opex.other, actuals.opex.other, true)}`}>{calculateVar(forecast.opex.other, actuals.opex.other)}</td>
                                   </tr>
                                   
                                   <tr className="font-bold bg-slate-50 border-t border-slate-200">
                                       <td className="py-2 px-4">Total Operating Expenses</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(forecast.opex.total)}</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(actuals.opex.total)}</td>
                                       <td className={`py-2 px-4 text-right ${getVarColor(forecast.opex.total, actuals.opex.total, true)}`}>{calculateVar(forecast.opex.total, actuals.opex.total)}</td>
                                   </tr>

                                   {/* EBITDA */}
                                   <tr className="font-bold">
                                       <td className="py-2 px-4">EBITDA</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(forecast.ebitda)}</td>
                                       <td className="py-2 px-4 text-right">{formatCurrency(actuals.ebitda)}</td>
                                       <td className={`py-2 px-4 text-right ${getVarColor(forecast.ebitda, actuals.ebitda)}`}>{calculateVar(forecast.ebitda, actuals.ebitda)}</td>
                                   </tr>

                                   {/* Depreciation & Interest */}
                                   <tr>
                                       <td className="py-1 px-8 text-slate-500">Less: Depreciation</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.depreciation)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.depreciation)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.depreciation, actuals.depreciation, true)}`}>{calculateVar(forecast.depreciation, actuals.depreciation)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-500">Less: Interest Expense</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.interest)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.interest)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.interest, actuals.interest, true)}`}>{calculateVar(forecast.interest, actuals.interest)}</td>
                                   </tr>

                                   {/* EBT & Tax */}
                                   <tr className="font-bold border-t border-slate-100">
                                       <td className="py-1.5 px-4">Earnings Before Tax (EBT)</td>
                                       <td className="py-1.5 px-4 text-right">{formatCurrency(forecast.ebt)}</td>
                                       <td className="py-1.5 px-4 text-right">{formatCurrency(actuals.ebt)}</td>
                                       <td className={`py-1.5 px-4 text-right ${getVarColor(forecast.ebt, actuals.ebt)}`}>{calculateVar(forecast.ebt, actuals.ebt)}</td>
                                   </tr>
                                   <tr>
                                       <td className="py-1 px-8 text-slate-500">Less: Taxation (27%)</td>
                                       <td className="py-1 px-4 text-right">{formatCurrency(forecast.tax)}</td>
                                       <td className="py-1 px-4 text-right text-slate-400">{formatCurrency(actuals.tax)}</td>
                                       <td className={`py-1 px-4 text-right ${getVarColor(forecast.tax, actuals.tax, true)}`}>{calculateVar(forecast.tax, actuals.tax)}</td>
                                   </tr>
                                   {(Boolean(currentClass?.isActionLearningProject) || (actuals.otherIncome ?? 0) !== 0 || ((forecast as any)?.otherIncome ?? 0) !== 0) && (
                                     <tr className="font-semibold bg-indigo-50/40 text-indigo-900">
                                       <td className="py-1.5 px-4">
                                         Add: Other Income ({(forecast as any)?.zenForecast?.isOwner ? 'Zen B2B Profit / Regional Opportunities' : 'Regional Opportunities'})
                                       </td>
                                       <td className="py-1.5 px-4 text-right">
                                         {(forecast as any)?.zenForecast?.isOwner || ((forecast as any)?.otherIncome ?? 0) !== 0 ? (
                                           <span className="font-mono font-bold text-indigo-800">{formatCurrency((forecast as any)?.otherIncome ?? 0)}</span>
                                         ) : (
                                           <span className="text-xs text-indigo-600 italic">Allocated on submission</span>
                                         )}
                                       </td>
                                       <td className="py-1.5 px-4 text-right">{formatCurrency(actuals.otherIncome ?? 0)}</td>
                                       <td className="py-1.5 px-4 text-right text-slate-400">
                                         {((forecast as any)?.zenForecast?.isOwner || ((forecast as any)?.otherIncome ?? 0) !== 0)
                                           ? calculateVar((forecast as any)?.otherIncome ?? 0, actuals.otherIncome ?? 0)
                                           : '—'}
                                       </td>
                                     </tr>
                                   )}

                                   {/* Net Profit */}
                                   <tr className="font-black text-base bg-emerald-50 text-emerald-950 border-t-2 border-b-2 border-emerald-300">
                                       <td className="py-3 px-4">Net Profit After Tax</td>
                                       <td className="py-3 px-4 text-right">{formatCurrency(forecast.netProfit)}</td>
                                       <td className="py-3 px-4 text-right">{formatCurrency(actuals.netProfit)}</td>
                                       <td className={`py-3 px-4 text-right ${getVarColor(forecast.netProfit, actuals.netProfit)}`}>{calculateVar(forecast.netProfit, actuals.netProfit)}</td>
                                   </tr>
                               </tbody>
                               </table>
                           </div>
                      </div>
                  </div>

                  {(forecast as any)?.zenForecast && (
                    <div className="mt-6 bg-white rounded-lg border border-emerald-200 shadow-sm overflow-hidden">
                      <div className="bg-emerald-700 px-4 sm:px-6 py-3 text-white flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm sm:text-base font-bold">
                            Zen Acquisition &amp; Live B2B Sales Preview — Forecast Year {currentTeam.currentPeriod}
                          </h3>
                          <p className="text-xs text-emerald-100">
                            Live preview from confirmed Zen JV ownership and current third-party Zen procurement allocations
                          </p>
                        </div>
                        <span className="font-mono font-bold text-sm sm:text-base bg-emerald-800/80 px-3 py-1 rounded">
                          Forecast Other Income: +{formatCurrency((forecast as any).zenForecast.netOfOpportunity)}
                        </span>
                      </div>
                      <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs sm:text-sm">
                        <div className="border border-slate-200 rounded-lg p-4 space-y-2.5 bg-slate-50/40">
                          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                            <span className="font-bold text-slate-900">Zen Ownership &amp; Balance Sheet Impact</span>
                            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${(forecast as any).zenForecast.isOwner ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-200 text-slate-600'}`}>
                              {(forecast as any).zenForecast.isOwner ? `JV Owner (${(forecast as any).zenForecast.ownershipPct}%)` : 'External Buyer'}
                            </span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Winning Auction Bid:</span>
                            <span className="font-mono">{formatCurrency((forecast as any).zenForecast.winningBidAmount)}</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Your Investment Share (Non-Current Asset):</span>
                            <span className="font-mono font-bold text-indigo-700">{formatCurrency((forecast as any).zenForecast.purchasePriceShare)}</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Cash Impact (Investing Cash Flow):</span>
                            <span className="font-mono font-bold text-rose-600">-{formatCurrency((forecast as any).zenForecast.purchasePriceShare)}</span>
                          </div>
                        </div>

                        <div className="border border-slate-200 rounded-lg p-4 space-y-2.5 bg-slate-50/40">
                          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                            <span className="font-bold text-slate-900">Live Third-Party B2B Sales Pool</span>
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                              Live Forecast
                            </span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Third-Party Units Allocated to Zen:</span>
                            <span className="font-mono">{formatNumber((forecast as any).zenForecast.totalExternalUnitsSold, 0)} units</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Total Zen B2B Profit Pool:</span>
                            <span className="font-mono">{formatCurrency((forecast as any).zenForecast.totalZenB2BProfit)}</span>
                          </div>
                          <div className="flex justify-between font-bold pt-2 border-t border-slate-200 text-slate-900">
                            <span>Your B2B Profit Share (Added to Other Income):</span>
                            <span className="font-mono text-emerald-700">+{formatCurrency((forecast as any).zenForecast.netOfOpportunity)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {actuals.alpOpportunities && (
                    <div className="mt-6 bg-white rounded-lg border border-indigo-200 shadow-sm overflow-hidden">
                      <div className="bg-indigo-600 px-4 sm:px-6 py-3 text-white flex items-center justify-between">
                        <div>
                          <h3 className="text-sm sm:text-base font-bold">
                            Regional Market Opportunities Results — Actual Year {actuals.period} (Added to Other Income)
                          </h3>
                          <p className="text-xs text-indigo-100">
                            Net contribution from Botswana &amp; Mozambique regional market opportunities after running Year {actuals.period}
                          </p>
                        </div>
                        <span className="font-mono font-bold text-sm sm:text-base bg-indigo-700/80 px-3 py-1 rounded">
                          Other Income: {formatCurrency(actuals.alpOpportunities.totalNetOtherIncome)}
                        </span>
                      </div>
                      <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs sm:text-sm">
                        {/* Botswana */}
                        {actuals.alpOpportunities.botswana && (
                          <div className="border border-slate-200 rounded-lg p-4 space-y-2.5 bg-slate-50/40">
                            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                              <span className="font-bold text-slate-900">Botswana Opportunity (Alliance)</span>
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${actuals.alpOpportunities.botswana.entered ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                                {actuals.alpOpportunities.botswana.entered ? 'Entered Market' : 'Did Not Enter'}
                              </span>
                            </div>
                            {actuals.period === 3 && (
                              <div className="flex justify-between text-slate-600">
                                <span>Year 2 Botswana Status:</span>
                                <span className="font-semibold">
                                  {actuals.alpOpportunities.botswana.enteredInPreviousYear ? 'Entered in Year 2 (R50m Agreement)' : 'Not in Year 2 (R95m Agreement)'}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between text-slate-600">
                              <span>Allocated Units (TB / ZR / IT):</span>
                              <span className="font-mono">
                                {formatNumber(actuals.alpOpportunities.botswana.allocatedUnits.techbook, 0)} / {formatNumber(actuals.alpOpportunities.botswana.allocatedUnits.zroid, 0)} / {formatNumber(actuals.alpOpportunities.botswana.allocatedUnits.itab, 0)}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Product GP Contribution (Rev × GP%):</span>
                              <span className="font-mono">{formatCurrency(actuals.alpOpportunities.botswana.totalGrossProfit)}</span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Less: Operating Agreement Cost:</span>
                              <span className="font-mono text-red-600">-{formatCurrency(actuals.alpOpportunities.botswana.operatingCost)}</span>
                            </div>
                            {actuals.period === 3 && (
                              <div className="flex justify-between text-slate-600">
                                <span>Less: 50% Tax on Profits:</span>
                                <span className="font-mono text-red-600">-{formatCurrency(actuals.alpOpportunities.botswana.tax || 0)}</span>
                              </div>
                            )}
                            <div className="flex justify-between font-bold pt-2 border-t border-slate-200 text-slate-900">
                              <span>Botswana Net Contribution:</span>
                              <span className={`font-mono ${actuals.alpOpportunities.botswana.netOfOpportunity >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                {formatCurrency(actuals.alpOpportunities.botswana.netOfOpportunity)}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* Mozambique */}
                        {actuals.alpOpportunities.mozambique ? (
                          <div className="border border-slate-200 rounded-lg p-4 space-y-2.5 bg-slate-50/40">
                            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                              <span className="font-bold text-slate-900">Mozambique Opportunity (Agent)</span>
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${actuals.alpOpportunities.mozambique.entered ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                                {actuals.alpOpportunities.mozambique.entered ? 'Entered Market' : 'Did Not Enter'}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Allocated Units (TB / ZR / IT):</span>
                              <span className="font-mono">
                                {formatNumber(actuals.alpOpportunities.mozambique.allocatedUnits.techbook, 0)} / {formatNumber(actuals.alpOpportunities.mozambique.allocatedUnits.zroid, 0)} / {formatNumber(actuals.alpOpportunities.mozambique.allocatedUnits.itab, 0)}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Product GP Contribution (Rev × GP%):</span>
                              <span className="font-mono">{formatCurrency(actuals.alpOpportunities.mozambique.totalGrossProfit)}</span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Less: 4.5% Agent Commission:</span>
                              <span className="font-mono text-red-600">-{formatCurrency(actuals.alpOpportunities.mozambique.operatingCost)}</span>
                            </div>
                            <div className="flex justify-between font-bold pt-2 border-t border-slate-200 text-slate-900">
                              <span>Mozambique Net Contribution:</span>
                              <span className={`font-mono ${actuals.alpOpportunities.mozambique.netOfOpportunity >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                                {formatCurrency(actuals.alpOpportunities.mozambique.netOfOpportunity)}
                              </span>
                            </div>
                          </div>
                        ) : actuals.alpOpportunities.zen ? (
                          <div className="border border-slate-200 rounded-lg p-4 space-y-2.5 bg-slate-50/40">
                            <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                              <span className="font-bold text-slate-900">Zen Open-Bid Acquisition & B2B Sales</span>
                              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${actuals.alpOpportunities.zen.isOwner ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-200 text-slate-600'}`}>
                                {actuals.alpOpportunities.zen.isOwner ? `JV Owner (${actuals.alpOpportunities.zen.ownershipPct}%)` : 'External Buyer'}
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Winning Bid / Purchase Share:</span>
                              <span className="font-mono">
                                {formatCurrency(actuals.alpOpportunities.zen.winningBidAmount)} ({formatCurrency(actuals.alpOpportunities.zen.purchasePriceShare)} share)
                              </span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Third-Party Units Sold by Zen:</span>
                              <span className="font-mono">{formatNumber(actuals.alpOpportunities.zen.totalExternalUnitsSold, 0)} units</span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>Total Zen B2B Sales Profit Pool:</span>
                              <span className="font-mono">{formatCurrency(actuals.alpOpportunities.zen.totalZenB2BProfit)}</span>
                            </div>
                            <div className="flex justify-between font-bold pt-2 border-t border-slate-200 text-slate-900">
                              <span>Zen B2B Profit Credited (Other Income):</span>
                              <span className="font-mono text-emerald-700">
                                +{formatCurrency(actuals.alpOpportunities.zen.netOfOpportunity)}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="border border-slate-200 rounded-lg p-4 flex flex-col justify-center items-center text-center bg-slate-50/40 text-slate-500">
                            <span className="font-bold text-slate-700 mb-1">Mozambique Market Closed in Year 3</span>
                            <span className="text-xs">Restricted by Mozambican government import regulations in favour of local producers.</span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

              </div>
          )}

           {/* 3. BALANCE SHEET */}
           {activeTab === 'balance' && (
               <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                   
                   {/* Assets Table */}
                   <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-6">
                       <h3 className="text-lg font-bold text-slate-800 mb-4">Assets</h3>
                       <table className="w-full text-sm">
                           <thead>
                               <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                   <th className="py-2 px-3 text-left">Asset Item</th>
                                   <th className="py-2 px-3 text-right">Forecast Year {currentTeam.currentPeriod}</th>
                                   <th className="py-2 px-3 text-right">Actual Year {currentTeam.currentPeriod - 1}</th>
                               </tr>
                           </thead>
                           <tbody className="divide-y divide-slate-100">
                               <tr className="font-bold bg-slate-50/50">
                                   <td className="py-2 px-3" colSpan={3}>Non-Current Assets</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Fixed Assets (Net)</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.fixedAssets)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.fixedAssets)}</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Investments</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.investments ?? 0)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.investments ?? 0)}</td>
                               </tr>
                               <tr className="font-semibold bg-slate-100/50">
                                   <td className="py-2 px-3">Total Non-Current Assets</td>
                                   <td className="py-2 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.fixedAssets + (forecast.balanceSheet.investments ?? 0))}</td>
                                   <td className="py-2 px-3 text-right font-mono text-slate-600">{formatCurrency(actuals.balanceSheet.fixedAssets + (actuals.balanceSheet.investments ?? 0))}</td>
                               </tr>
                               <tr className="font-bold bg-slate-50/50 border-t border-slate-200">
                                   <td className="py-2 px-3" colSpan={3}>Current Assets</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Cash & Cash Equivalents</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.cash)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.cash)}</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Accounts Receivable (Debtors)</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.receivables)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.receivables)}</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Inventories (Raw + Finished Goods)</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.inventory)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.inventory)}</td>
                               </tr>
                               <tr className="font-semibold bg-slate-100/50">
                                   <td className="py-2 px-3">Total Current Assets</td>
                                   <td className="py-2 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.cash + forecast.balanceSheet.receivables + forecast.balanceSheet.inventory)}</td>
                                   <td className="py-2 px-3 text-right font-mono text-slate-600">{formatCurrency(actuals.balanceSheet.cash + actuals.balanceSheet.receivables + actuals.balanceSheet.inventory)}</td>
                               </tr>
                               <tr className="font-bold bg-blue-50 text-blue-950 border-t-2 border-slate-300">
                                   <td className="py-2.5 px-3">Total Assets</td>
                                   <td className="py-2.5 px-3 text-right font-mono text-blue-700">{formatCurrency(forecast.balanceSheet.totalAssets)}</td>
                                   <td className="py-2.5 px-3 text-right font-mono text-slate-900">{formatCurrency(actuals.balanceSheet.totalAssets)}</td>
                               </tr>
                           </tbody>
                       </table>
                   </div>

                   {/* Liabilities & Equity Table */}
                   <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-6">
                       <h3 className="text-lg font-bold text-slate-800 mb-4">Liabilities & Shareholders' Equity</h3>
                       <table className="w-full text-sm">
                           <thead>
                               <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                   <th className="py-2 px-3 text-left">Liabilities / Equity Item</th>
                                   <th className="py-2 px-3 text-right">Forecast Year {currentTeam.currentPeriod}</th>
                                   <th className="py-2 px-3 text-right">Actual Year {currentTeam.currentPeriod - 1}</th>
                               </tr>
                           </thead>
                           <tbody className="divide-y divide-slate-100">
                               <tr className="font-bold bg-slate-50/50">
                                   <td className="py-2 px-3" colSpan={3}>Shareholders' Equity</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Opening Equity</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(actuals.balanceSheet.equity)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency((actuals.balanceSheet as any).openingEquity ?? 0)}</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Net Profit for the Period</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.netProfit)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.netProfit)}</td>
                               </tr>
                               {((decisions.finance.equityChange || 0) - (decisions.finance.dividends || 0)) !== 0 && (
                                 <tr>
                                     <td className="py-1.5 px-6 text-slate-600">- Equity Raised / (Retired) &amp; Dividends</td>
                                     <td className="py-1.5 px-3 text-right font-mono">{formatCurrency((decisions.finance.equityChange || 0) - (decisions.finance.dividends || 0))}</td>
                                     <td className="py-1.5 px-3 text-right font-mono text-slate-400">—</td>
                                 </tr>
                               )}
                               <tr className="font-semibold bg-emerald-50/50 text-emerald-950">
                                   <td className="py-2 px-3">Total Shareholders' Equity</td>
                                   <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">{formatCurrency(forecast.balanceSheet.equity)}</td>
                                   <td className="py-2 px-3 text-right font-mono text-slate-700">{formatCurrency(actuals.balanceSheet.equity)}</td>
                               </tr>

                               <tr className="font-bold bg-slate-50/50 border-t border-slate-200">
                                   <td className="py-2 px-3" colSpan={3}>Liabilities</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Long-Term Loans & Debt</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.longTermDebt)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.longTermDebt)}</td>
                               </tr>
                               <tr>
                                   <td className="py-1.5 px-6 text-slate-600">- Current Liabilities (Payables/Overdraft)</td>
                                   <td className="py-1.5 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.currentLiabilities)}</td>
                                   <td className="py-1.5 px-3 text-right font-mono text-slate-400">{formatCurrency(actuals.balanceSheet.currentLiabilities)}</td>
                               </tr>
                               <tr className="font-semibold bg-slate-100/50">
                                   <td className="py-2 px-3">Total Liabilities</td>
                                   <td className="py-2 px-3 text-right font-mono">{formatCurrency(forecast.balanceSheet.longTermDebt + forecast.balanceSheet.currentLiabilities)}</td>
                                   <td className="py-2 px-3 text-right font-mono text-slate-600">{formatCurrency((actuals.balanceSheet as any).totalLiabilities ?? (actuals.balanceSheet.longTermDebt + actuals.balanceSheet.currentLiabilities))}</td>
                               </tr>
                               <tr className="font-bold bg-blue-50 text-blue-950 border-t-2 border-slate-300">
                                   <td className="py-2.5 px-3">Total Liabilities & Equity</td>
                                   <td className="py-2.5 px-3 text-right font-mono text-blue-700">{formatCurrency(forecast.balanceSheet.totalLiabilitiesAndEquity)}</td>
                                   <td className="py-2.5 px-3 text-right font-mono text-slate-900">{formatCurrency(actuals.balanceSheet.totalLiabilitiesAndEquity)}</td>
                               </tr>
                           </tbody>
                       </table>
                   </div>

               </div>
           )}

          {/* 4. CASH FLOW STATEMENT */}
          {activeTab === 'cashflow' && (
              <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-6 max-w-4xl mx-auto">
                  <h3 className="text-lg font-bold text-slate-800 mb-4">Cash Flow Statement Forecast</h3>
                  <table className="w-full text-sm">
                      <thead>
                          <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                              <th className="py-2.5 px-4 text-left">Cash Flow Activity</th>
                              <th className="py-2.5 px-4 text-right">Forecast Year {currentTeam.currentPeriod}</th>
                          </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                          <tr>
                              <td className="py-2 px-4 font-sans text-slate-700">Cash Flow from Operating Activities (incl. Working Capital)</td>
                              <td className="py-2 px-4 text-right font-bold text-slate-900">{formatCurrency(forecast.cashFlow.operating)}</td>
                          </tr>
                          <tr>
                              <td className="py-2 px-4 font-sans text-slate-700">Cash Flow from Investing Activities (CapEx / Investments)</td>
                              <td className="py-2 px-4 text-right text-rose-600">{formatCurrency(forecast.cashFlow.investing)}</td>
                          </tr>
                          <tr>
                              <td className="py-2 px-4 font-sans text-slate-700">Cash Flow from Financing Activities (Debt / Equity Changes)</td>
                              <td className="py-2 px-4 text-right text-blue-600">{formatCurrency(forecast.cashFlow.financing)}</td>
                          </tr>
                          <tr className="font-bold bg-slate-50 border-t-2 border-slate-200">
                              <td className="py-2.5 px-4 font-sans text-slate-900">Net Increase / (Decrease) in Cash</td>
                              <td className={`py-2.5 px-4 text-right font-black ${forecast.cashFlow.net >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                  {formatCurrency(forecast.cashFlow.net)}
                              </td>
                          </tr>
                          <tr>
                              <td className="py-2 px-4 font-sans text-slate-500">Add: Opening Cash Balance</td>
                              <td className="py-2 px-4 text-right text-slate-500">{formatCurrency(actuals.balanceSheet.cash)}</td>
                          </tr>
                          <tr className="font-extrabold text-base bg-blue-50 text-blue-900 border-t-2 border-b-2 border-blue-200">
                              <td className="py-3 px-4 font-sans">Ending Cash Balance</td>
                              <td className="py-3 px-4 text-right font-black">{formatCurrency(forecast.balanceSheet.cash)}</td>
                          </tr>
                      </tbody>
                  </table>
              </div>
          )}

          {/* 5. GLOBAL MARKETS TABS */}
          {isGlobalMarkets && ['exposure', 'valueCreation', 'covenantsFunding'].includes(activeTab) && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-6 bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
              <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Reporting Period:{' '}
                <span className="text-slate-900 font-mono font-bold">
                  {selectedGmPeriod === currentTeam.currentPeriod ? `Year ${selectedGmPeriod} (Forecast Pro-Forma)` : `Year ${selectedGmPeriod} (Actual)`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Array.from({ length: currentTeam.currentPeriod - 1 }, (_, i) => i + 1).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSelectedGmPeriod(p)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      selectedGmPeriod === p
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Year {p}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSelectedGmPeriod(currentTeam.currentPeriod)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    selectedGmPeriod === currentTeam.currentPeriod
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200'
                  }`}
                >
                  <TrendingUp size={13} />
                  <span>Year {currentTeam.currentPeriod} (Forecast)</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'exposure' && isGlobalMarkets && (
            <ExposureReport 
              gmRecord={selectedGmPeriod === currentTeam.currentPeriod ? forecast.gm : (currentTeam.history?.[selectedGmPeriod]?.gm || currentTeam.history?.[String(selectedGmPeriod)]?.gm)} 
              period={selectedGmPeriod} 
              editionConfig={edition} 
            />
          )}

          {activeTab === 'valueCreation' && isGlobalMarkets && (
            <ValueCreationReport 
              gmRecord={selectedGmPeriod === currentTeam.currentPeriod ? forecast.gm : (currentTeam.history?.[selectedGmPeriod]?.gm || currentTeam.history?.[String(selectedGmPeriod)]?.gm)} 
              period={selectedGmPeriod} 
              editionConfig={edition} 
            />
          )}

          {activeTab === 'covenantsFunding' && isGlobalMarkets && (
            <CovenantsFundingReport 
              gmRecord={selectedGmPeriod === currentTeam.currentPeriod ? forecast.gm : (currentTeam.history?.[selectedGmPeriod]?.gm || currentTeam.history?.[String(selectedGmPeriod)]?.gm)} 
              period={selectedGmPeriod} 
              editionConfig={edition} 
            />
          )}

          {activeTab === 'marketDesk' && isGlobalMarkets && (
            <MarketDeskReport 
              period={currentTeam.currentPeriod} 
              editionConfig={edition} 
            />
          )}

      </div>
    </div>
  );
};

export default FinancialReports;