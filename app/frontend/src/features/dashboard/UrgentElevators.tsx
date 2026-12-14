import { ElevatorsState } from '@/features/elevators/ElevatorsState';
import { ElevatorTable } from '@/features/elevators/ElevatorTable';
import { listElevators } from '@/features/elevators/api';
import type { ListParams } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';
import { useServerList } from '@/shared/lib/useServerList';
import { expectedRows } from '@/shared/ui/Skeleton';

// Pela ordem do servidor: em atraso, reprovados, a vencer, por inspecionar e válidos (ELEV-85).
const urgentOptions = { inUrl: false, size: 5, fixed: { sort: 'urgency' } };

/**
 * Os cinco elevadores que precisam de ação mais depressa, no painel do proprietário e da empresa
 * de manutenção. `total`, o número de elevadores do perfil (das contagens do painel), dá ao
 * esqueleto as linhas que a tabela vai ter, se já tiver chegado.
 */
export function UrgentElevators({ role, total }: { role: Role; total?: number }) {
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listElevators(role, params, signal),
    urgentOptions,
  );

  if (!list.items || list.error)
    return (
      <ElevatorsState
        role={role}
        error={list.error}
        onRetry={list.reload}
        rows={expectedRows(total, 1, urgentOptions.size)}
        registry={role === 'manutencao'}
      />
    );

  return (
    <ElevatorTable
      items={list.items}
      registry={role === 'manutencao'}
      empty="Ainda não há elevadores registados."
    />
  );
}
