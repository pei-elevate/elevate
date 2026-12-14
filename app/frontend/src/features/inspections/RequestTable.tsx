import type { ReactNode } from 'react';
import { canViewElevators, detailPage } from '@/features/elevators/links';
import type { Request } from '@/features/inspections/types';
import { formatDate } from '@/shared/lib/dates';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import type { Header } from '@/shared/ui/DataTable';
import type { SortState } from '@/shared/ui/SortHeader';
import { Empty } from '@/shared/ui/Empty';
import { Icon } from '@/shared/ui/Icon';
import { usePrototype } from '@/app/state';
import { useReportDownload } from '@/features/inspections/useReportDownload';
import { RequestMarks } from '@/features/inspections/RequestMarks';
import { SkeletonBadge, SkeletonButton, SkeletonLink, Txt } from '@/shared/ui/Skeleton';

// Uma linha de exemplo para o esqueleto da tabela, com o texto de cada coluna.
function sampleRequest(
  process: string,
  address: string,
  scope: string,
  status: string,
  scheduled: [string, string] | null,
  action: ReactNode,
) {
  return {
    'Processo / data': (
      <>
        <strong>
          <Txt>{process}</Txt>
        </strong>
        <small>
          <Txt>07/10/2026</Txt>
        </small>
      </>
    ),
    'Ref. interna / DGE': (
      <>
        <strong>
          <Txt>01.05.0247</Txt>
        </strong>
        <small>
          <Txt>DGE-10247</Txt>
        </small>
      </>
    ),
    'Morada / EMA': (
      <>
        <Txt>{address}</Txt>
        <small>
          <Txt>Elevar, Lda.</Txt>
        </small>
      </>
    ),
    Âmbito: <Txt>{scope}</Txt>,
    Estado: <SkeletonBadge>{status}</SkeletonBadge>,
    'Data da inspeção': scheduled ? (
      <>
        <Txt>{scheduled[0]}</Txt>
        <small>
          <Txt>{scheduled[1]}</Txt>
        </small>
      </>
    ) : (
      <Txt>—</Txt>
    ),
    Ação: action,
  };
}

/**
 * Linhas de exemplo para o esqueleto, com a variedade típica dos pedidos (moradas longas e
 * curtas, âmbitos, com e sem data): as colunas ficam com as larguras que os dados lhes dão.
 */
export const requestSkeletonRows = [
  sampleRequest(
    '2026/0369',
    'Rua Eng. Von Haff 40',
    'Inspeção extraordinária',
    'Por agendar',
    null,
    <SkeletonButton className="primary" icon>
      Agendar
    </SkeletonButton>,
  ),
  sampleRequest(
    '2026/0377',
    'Rua João Mendonça 5',
    'Reinspeção',
    'Agendado',
    ['19/11/2026', '10:00'],
    <SkeletonButton className="primary" icon>
      Submeter resultado
    </SkeletonButton>,
  ),
  sampleRequest(
    '2026/0341',
    'Rua do Gravito 18',
    'Inspeção',
    'Concluído',
    ['20/06/2026', '10:00'],
    <SkeletonLink>Descarregar relatório</SkeletonLink>,
  ),
];

/**
 * As colunas da tabela de pedidos (também as do esqueleto enquanto carrega). Os pedidos por
 * agendar (`unscheduled`) não têm o estado nem a data da inspeção, iguais em todas as linhas.
 */
export function requestTableHeaders(assigned: boolean, unscheduled = false): Header[] {
  return [
    { label: 'Processo / data', field: 'process_number' },
    'Ref. interna / DGE',
    'Morada / EMA',
    'Âmbito',
    ...(unscheduled ? [] : ['Estado']),
    ...(unscheduled ? [] : [{ label: 'Data da inspeção', field: 'scheduled_at' }]),
    ...(assigned ? ['Ação'] : []),
  ];
}

export function RequestTable({
  items,
  assigned = false,
  unscheduled = false,
  sort,
}: {
  items: Request[];
  assigned?: boolean;
  /**
   * Só pedidos por agendar (da empresa de inspeção): o estado e a data da inspeção seriam iguais
   * em todas as linhas, por isso essas colunas saem. Estes pedidos não trazem avisos.
   */
  unscheduled?: boolean;
  /** Ordenação no servidor: n.º de processo e data da inspeção. */
  sort?: SortState;
}) {
  const s = usePrototype();
  const download = useReportDownload();
  const headers = requestTableHeaders(assigned, unscheduled);

  return (
    <DataTable sort={sort} headers={headers}>
      {items.map((r) => {
        const e = s.elevators.find((e) => e.id === r.elevator);

        return (
          <tr key={r.id}>
            <td>
              <strong>{r.id}</strong>
              <small>{formatDate(r.date)}</small>
            </td>
            <td>
              {canViewElevators(s.route.role) ? (
                <button
                  className="text-button"
                  onClick={() =>
                    // Os pedidos da API trazem o id do elevador; os de exemplo, só a referência.
                    s.go(detailPage(s.route.role), String(r.elevatorKey ?? r.elevator))
                  }
                >
                  {r.elevator}
                </button>
              ) : (
                <strong>{r.elevator}</strong>
              )}
              <small>{r.dge ?? e?.dge}</small>
            </td>
            <td>
              {r.address ?? e?.address}
              <small>{r.company ?? e?.company}</small>
            </td>
            <td>{r.scope}</td>
            {!unscheduled && (
              <td>
                <Badge>{r.status}</Badge>
                <RequestMarks request={r} />
              </td>
            )}
            {!unscheduled && (
              <td>
                {formatDate(r.scheduled)}
                {r.scheduled && <small>{r.scheduled.slice(11)}</small>}
              </td>
            )}
            {assigned && (
              <td>
                {r.status === 'Por agendar' ? (
                  <Button variant="primary" onClick={() => s.go('agendar', String(r.key ?? r.id))}>
                    <Icon name="calendar" />
                    Agendar
                  </Button>
                ) : r.status === 'Agendado' ? (
                  // Reagendar fica para mais tarde: quem pede a nova data ainda está por decidir.
                  <Button
                    variant="primary"
                    onClick={() => s.go('resultado', String(r.key ?? r.id))}
                  >
                    <Icon name="tick" />
                    Submeter resultado
                  </Button>
                ) : (
                  r.status === 'Concluído' && (
                    <button className="text-button" onClick={() => download(r)}>
                      <Icon name="download" />
                      Descarregar relatório
                    </button>
                  )
                )}
              </td>
            )}
          </tr>
        );
      })}
      {!items.length && (
        <tr>
          <td colSpan={headers.length}>
            <Empty>Não há pedidos com os filtros selecionados.</Empty>
          </td>
        </tr>
      )}
    </DataTable>
  );
}
