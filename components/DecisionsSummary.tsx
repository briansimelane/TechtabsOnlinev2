import React, { useMemo } from 'react';
import { DollarSign, TrendingUp, Users, Smile, Percent, Shield } from 'lucide-react';
import { useSimulation } from '../contexts/SimulationContext';
import { formatNumber, formatPercent } from '../utils/numberFormat';
import { getEdition } from '../utils/editions';
import { processTurnGlobalMarkets } from '../utils/editions/globalMarkets/engine';
import {
  computeFinancialForecast,
  computeForecastSatisfaction,
  getTeamOpeningBalanceSheet,
} from '../utils/financialForecast';

const DecisionsSummary: React.FC = () => {
  const { decisions, currentTeam, lastPeriodKPIs, isReadOnly, currentRole, classes, currentClassId } = useSimulation();

  const currentClass = classes?.find(c => c.id === currentClassId);
  const edition = getEdition(currentClass);
  const isGlobalMarkets = edition?.id === 'global-markets';
  const isALP = Boolean(currentClass?.isActionLearningProject);
  const currentPeriod = currentTeam.currentPeriod;

  const realTeams = useMemo(() => {
    return currentClass?.teams
      ? currentClass.teams.filter(t => !t.isArchived).sort((a, b) => a.id.localeCompare(b.id))
      : [];
  }, [currentClass]);

  const openingActuals = useMemo(
    () => getTeamOpeningBalanceSheet(currentTeam, realTeams, currentClass?.zenAuction),
    [currentTeam, realTeams, currentClass?.zenAuction]
  );

  const domesticForecast = useMemo(
    () => computeFinancialForecast(currentTeam, decisions, openingActuals, isALP, currentClass?.zenAuction, realTeams),
    [currentTeam, decisions, openingActuals, isALP, currentClass?.zenAuction, realTeams]
  );

  const gmRec = useMemo(() => {
    if (!isGlobalMarkets || !edition) return null;
    try {
      return processTurnGlobalMarkets(currentTeam, decisions, [], edition).periodRecord;
    } catch (e) {
      return null;
    }
  }, [isGlobalMarkets, currentTeam, decisions, edition]);

  const finalRevenue = gmRec ? gmRec.revenue.total : domesticForecast.revenue.total;
  const finalNetProfit = gmRec ? gmRec.netProfit : domesticForecast.netProfit;
  const finalEquity = gmRec ? gmRec.balanceSheet.equity : domesticForecast.balanceSheet.equity;

  const netProfitPercent = finalRevenue !== 0 ? (finalNetProfit / finalRevenue) * 100 : 0;
  const roe = finalEquity !== 0 ? (finalNetProfit / finalEquity) * 100 : 0;

  const { forecastedCSAT, forecastedESAT } = useMemo(
    () => computeForecastSatisfaction(currentTeam, decisions, lastPeriodKPIs, isALP),
    [currentTeam, decisions, lastPeriodKPIs, isALP]
  );

  const metrics = [
    { 
      label: `Revenue (Y${currentPeriod} Fc)`, 
      value: `R ${formatNumber(finalRevenue / 1000000, 2)}M`, 
      icon: DollarSign,
      color: 'text-blue-600',
      bg: 'bg-blue-50'
    },
    { 
      label: `Net Profit % (Y${currentPeriod} Fc)`, 
      value: formatPercent(netProfitPercent, 2, false), 
      icon: TrendingUp,
      color: 'text-emerald-600',
      bg: 'bg-emerald-50'
    },
    { 
      label: `Cust. Sat (Y${currentPeriod} Fc)`, 
      value: formatPercent(forecastedCSAT, 2), 
      icon: Users,
      color: 'text-violet-600',
      bg: 'bg-violet-50'
    },
    { 
      label: `Emp. Sat (Y${currentPeriod} Fc)`, 
      value: formatPercent(forecastedESAT, 2), 
      icon: Smile,
      color: 'text-amber-600',
      bg: 'bg-amber-50'
    },
    { 
      label: `ROE (Y${currentPeriod} Fc)`, 
      value: formatPercent(roe, 2, false), 
      icon: Percent,
      color: 'text-indigo-600',
      bg: 'bg-indigo-50'
    },
  ];

  return (
    <>
      {currentRole === 'STUDENT' && isReadOnly && (
        <div className="mb-4 p-3 bg-blue-50 border border-blue-200 text-blue-900 rounded-xl text-xs font-semibold flex items-center justify-between shadow-sm animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <Shield size={16} className="text-blue-600 flex-shrink-0" />
            <span>
              <strong>Viewing Director Mode (Read-Only):</strong> You can adjust inputs to run local forecasts, but changes will not be saved. Only CEO <strong className="text-slate-900">{currentTeam.ceoName || 'Not Appointed'}</strong> can save decisions.
            </span>
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4 mb-6">
        {metrics.map((metric, index) => (
          <div key={index} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">{metric.label}</p>
              <p className="text-lg font-bold text-slate-900 mt-1">{metric.value}</p>
            </div>
            <div className={`p-2 rounded-lg ${metric.bg} ${metric.color}`}>
              <metric.icon size={18} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
};

export default React.memo(DecisionsSummary);
