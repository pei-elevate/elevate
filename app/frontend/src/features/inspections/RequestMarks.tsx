import type { Request } from '@/features/inspections/types';
import { Badge } from '@/shared/ui/Badge';

/**
 * As marcas de uma reinspeção para o proprietário e o gestor (ELEV-76): pedida antes de a
 * manutenção confirmar a correção (fica à espera, sem chegar à empresa de inspeção) e pedida
 * depois do prazo. Só informam.
 */
export function RequestMarks({ request }: { request: Request }) {
  return (
    <>
      {request.correctionPending && <Badge>Correção por confirmar</Badge>}
      {request.pastDeadline && <Badge>Fora do prazo</Badge>}
    </>
  );
}
