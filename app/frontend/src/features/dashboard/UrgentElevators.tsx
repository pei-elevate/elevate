import { ElevatorsState } from '@/features/elevators/ElevatorsState';
import { ElevatorTable } from '@/features/elevators/ElevatorTable';
import { listElevators } from '@/features/elevators/api';
import type { ListParams } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';
import { useServerList } from '@/shared/lib/useServerList';

// Pela ordem do servidor: em atraso, reprovados, a vencer, por inspecionar e válidos (ELEV-85).
const urgentOptions = { inUrl: false, size: 5, fixed: { sort: 'urgency' } };

/**
 * Os cinco elevadores que precisam de ação mais depressa, no painel do proprietário e da empresa
 * de manutenção.
 */
export function UrgentElevators({ role }: { role: Role }) {
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listElevators(role, params, signal),
    urgentOptions,
  );

  if (!list.items || list.error) return <ElevatorsState error={list.error} onRetry={list.reload} />;

  return (
    <ElevatorTable
      items={list.items}
      registry={role === 'manutencao'}
      empty="Ainda não há elevadores registados."
    />
  );
}
