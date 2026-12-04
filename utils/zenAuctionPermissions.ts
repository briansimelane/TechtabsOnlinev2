import { Role, ZenAuctionState } from '../types';
import { ZEN_RESERVE_PRICE } from '../constants';

export function canSubmitZenBid(params: {
  isDemoMode: boolean;
  currentRole: Role;
  teamCeoPin?: string | number | null;
  localPin: string | null;
}): boolean {
  const { isDemoMode, currentRole, teamCeoPin, localPin } = params;
  if (isDemoMode) return true;
  if (currentRole === 'FACILITATOR' || currentRole === 'ADMIN') return true;
  if (currentRole === 'STUDENT') {
    if (teamCeoPin === undefined || teamCeoPin === null || String(teamCeoPin).trim() === '') {
      return false;
    }
    return localPin !== null && localPin === String(teamCeoPin);
  }
  return false;
}

/**
 * Returns a team's Zen acquisition purchase price share for Period 3,
 * derived idempotently from the current zenAuction award & JV splits.
 * - Before award: 0
 * - Upon award (100% solo): 100% of winningAmount
 * - After JV split confirmation/edits: exact ownershipPct% of winningAmount (never double-charged)
 */
export function getTeamZenInvestmentShare(
  teamId: string,
  period: number,
  zenAuction?: ZenAuctionState
): number {
  if (period !== 3 || !zenAuction?.isAwarded) return 0;
  const winningAmount = zenAuction.winningAmount || ZEN_RESERVE_PRICE;
  const splits = zenAuction.jvSplits;
  if (splits && Object.keys(splits).length > 0) {
    const pct = Number(splits[teamId]) || 0;
    return pct > 0 ? Math.round(winningAmount * (pct / 100)) : 0;
  }
  if (zenAuction.winningTeamId === teamId) {
    return Math.round(winningAmount);
  }
  return 0;
}
