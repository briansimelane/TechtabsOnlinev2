import { Role } from '../types';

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
