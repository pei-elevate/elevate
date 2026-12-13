import { useEffect, useState } from 'react';
import { getElevatorCounts, load } from '@/features/elevators/api';
import type { ElevatorCounts } from '@/features/elevators/api';
import type { Role } from '@/shared/auth/roles';

/** As contagens de todos os elevadores do perfil, no servidor. null enquanto carregam. */
export function useElevatorCounts(role: Role) {
  const [counts, setCounts] = useState<ElevatorCounts | null>(null);
  useEffect(
    () =>
      load(
        () => getElevatorCounts(role),
        setCounts,
        () => setCounts(null),
      ),
    [role],
  );

  return counts;
}
