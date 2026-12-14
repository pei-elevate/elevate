import { detailPage } from '@/features/elevators/links';
import type { Elevator } from '@/features/elevators/types';
import { formatDate } from '@/shared/lib/dates';
import { Badge } from '@/shared/ui/Badge';
import { DataTable } from '@/shared/ui/DataTable';
import type { Header } from '@/shared/ui/DataTable';
import type { Role } from '@/shared/auth/roles';
import type { SortState } from '@/shared/ui/SortHeader';
import { Empty } from '@/shared/ui/Empty';
import { Icon } from '@/shared/ui/Icon';
import { usePrototype } from '@/app/state';
import { SkeletonBadge, SkeletonLink, Txt } from '@/shared/ui/Skeleton';

/** As colunas da tabela de elevadores de cada perfil (também as do esqueleto enquanto carrega). */
export function elevatorTableHeaders(role: Role): Header[] {
  // A empresa de manutenção não precisa de ver empresas: os elevadores são todos dela.
  const company =
    role === 'gestor' ? 'EMA' : role === 'proprietario' ? 'Empresa de inspeção' : null;
  return [
    { label: 'Ref. interna', field: 'reference' },
    'N.º DGE',
    'Entidade / morada',
    ...(company ? [company] : []),
    { label: 'Válido até', field: 'valid_until' },
    'Estado',
    '',
  ];
}

// Uma linha de exemplo para o esqueleto da tabela, com o texto de cada coluna.
function sampleElevator(role: Role, owner: string, address: string, status: string) {
  return {
    'Ref. interna': (
      <strong>
        <Txt>01.05.0079</Txt>
      </strong>
    ),
    'N.º DGE': <Txt>DGE-10079</Txt>,
    'Entidade / morada':
      role === 'proprietario' ? (
        <Txt>{address}</Txt>
      ) : (
        <>
          <strong className="regular">
            <Txt>{owner}</Txt>
          </strong>
          <small>
            <Txt>{address}</Txt>
          </small>
        </>
      ),
    EMA: <Txt>Elevar, Lda.</Txt>,
    'Empresa de inspeção': <Txt>Inspeave, Lda.</Txt>,
    'Válido até': <Txt>12/12/2026</Txt>,
    Estado: <SkeletonBadge>{status}</SkeletonBadge>,
    '': <SkeletonLink>Detalhes</SkeletonLink>,
  };
}

/**
 * Linhas de exemplo de cada perfil para o esqueleto, com a variedade típica dos elevadores
 * (moradas e estados longos e curtos): as colunas ficam com as larguras que os dados lhes dão.
 */
export function elevatorSkeletonRows(role: Role) {
  return [
    sampleElevator(role, 'Condomínio Edifício Ria', 'Rua de Viseu 12', 'Em atraso'),
    sampleElevator(
      role,
      'Condomínio Edifício Ria',
      'Av. Dr. Lourenço Peixinho 85',
      'Por inspecionar',
    ),
    sampleElevator(role, 'Condomínio Von Haff 40', 'Rua Eng. Von Haff 40', 'Válida'),
  ];
}

// No painel do proprietário e da empresa de manutenção, guardar a origem para os detalhes oferecerem o regresso ao painel.
function dashboardOrigin(page: string) {
  return page === 'painel' ? { page: 'painel', label: 'Painel geral' } : null;
}

export function ElevatorTable({
  items,
  registry = false,
  empty = 'Experimente outra pesquisa ou altere os filtros.',
  sort,
}: {
  items: Elevator[];
  /** Nas listas do gestor e da manutenção: cartões em ecrãs estreitos e colunas com o mesmo espaço. */
  registry?: boolean;
  /** O que dizer quando não há elevadores. */
  empty?: string;
  /** Ordenação no servidor: por referência e por validade. */
  sort?: SortState;
}) {
  const s = usePrototype();
  const role = s.route.role;
  const headers = elevatorTableHeaders(role);

  return (
    <DataTable stacked={registry} even={registry} sort={sort} headers={headers}>
      {items.map((e) => (
        <tr key={e.id}>
          <td>
            <strong>{e.id}</strong>
          </td>
          <td>{e.dge}</td>
          <td>
            {s.route.role === 'proprietario' ? (
              e.address
            ) : (
              <>
                <strong className="regular">{e.owner}</strong>
                <small>{e.address}</small>
              </>
            )}
          </td>
          {(role === 'gestor' || role === 'proprietario') && (
            <td>{role === 'gestor' ? e.company : e.inspector}</td>
          )}
          <td>{formatDate(e.validUntil)}</td>
          <td>
            <Badge>{e.status}</Badge>
          </td>
          <td>
            <button
              className="text-button"
              aria-label={`Consultar ${e.id}`}
              onClick={() =>
                s.go(
                  detailPage(s.route.role),
                  String(e.key ?? e.id),
                  s.route.role,
                  dashboardOrigin(s.route.page),
                )
              }
            >
              {s.route.role === 'manutencao' ? 'Histórico' : 'Detalhes'}
              <Icon name="arrow" />
            </button>
          </td>
        </tr>
      ))}
      {!items.length && (
        <tr>
          <td colSpan={headers.length}>
            <Empty>{empty}</Empty>
          </td>
        </tr>
      )}
    </DataTable>
  );
}
