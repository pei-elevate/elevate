import { elevatorSkeletonRows, elevatorTableHeaders } from '@/features/elevators/ElevatorTable';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import type { Role } from '@/shared/auth/roles';
import { Loading, SkeletonTable } from '@/shared/ui/Skeleton';

/** Em vez da tabela, enquanto a lista da API carrega ou quando falhou. */
export function ElevatorsState({
  role,
  error,
  onRetry,
  rows,
  registry = false,
  sortable = false,
}: {
  /** O perfil, para o esqueleto ter as colunas da tabela dele. */
  role: Role;
  error: boolean;
  onRetry: () => void;
  /** Linhas do esqueleto: as que a tabela vai ter (ex.: 5 no painel). */
  rows?: number;
  /** Como o `registry` do ElevatorTable: cartões em ecrãs estreitos e colunas iguais. */
  registry?: boolean;
  /** A tabela verdadeira tem cabeçalhos ordenáveis. */
  sortable?: boolean;
}) {
  if (error)
    return (
      <Banner tone="warning" action={<Button onClick={onRetry}>Tentar de novo</Button>}>
        Não foi possível carregar os elevadores.
      </Banner>
    );

  return (
    <Loading label="A carregar elevadores…">
      <SkeletonTable
        headers={elevatorTableHeaders(role)}
        row={elevatorSkeletonRows(role)}
        rows={rows}
        stacked={registry}
        even={registry}
        sortable={sortable}
      />
    </Loading>
  );
}
