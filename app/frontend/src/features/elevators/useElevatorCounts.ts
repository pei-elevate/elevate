import { useEffect, useState } from 'react';
import { getElevatorCounts, load } from '@/features/elevators/api';
import type { ElevatorCounts } from '@/features/elevators/api';
import type { Role } from '@/shared/auth/roles';

/**
 * As contagens de todos os elevadores do perfil, no servidor: `undefined` enquanto carregam e
 * `null` se o pedido falhou. Guardadas com o perfil, para nunca mostrar as de outro enquanto as
 * novas carregam.
 */
export function useElevatorCounts(role: Role): ElevatorCounts | null | undefined {
  const [saved, setSaved] = useState<{ role: Role; counts: ElevatorCounts | null } | null>(null);
  useEffect(
    () =>
      load(
        () => getElevatorCounts(role),
        (counts) => setSaved({ role, counts }),
        () => setSaved({ role, counts: null }),
      ),
    [role],
  );

  return saved?.role === role ? saved.counts : undefined;
}
