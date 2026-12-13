import { canViewElevators, detailPage } from '@/features/elevators/links';
import type { Request } from '@/features/inspections/types';
import { formatDate } from '@/shared/lib/dates';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import type { SortState } from '@/shared/ui/SortHeader';
import { Empty } from '@/shared/ui/Empty';
import { Icon } from '@/shared/ui/Icon';
import { usePrototype } from '@/app/state';
import { useReportDownload } from '@/features/inspections/useReportDownload';
import { RequestMarks } from '@/features/inspections/RequestMarks';

export function RequestTable({
  items,
  assigned = false,
  open = false,
  unscheduled = false,
  sort,
}: {
  items: Request[];
  assigned?: boolean;
  open?: boolean;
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
  const headers = [
    { label: 'Processo / data', field: 'process_number' },
    'Ref. interna / DGE',
    'Morada / EMA',
    'Âmbito',
    ...(unscheduled ? [] : ['Estado']),
    ...(open || unscheduled ? [] : [{ label: 'Data da inspeção', field: 'scheduled_at' }]),
    ...(!open && assigned ? ['Ação'] : []),
  ];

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
            {!open && (
              <>
                {!unscheduled && (
                  <td>
                    {formatDate(r.scheduled)}
                    {r.scheduled && <small>{r.scheduled.slice(11)}</small>}
                  </td>
                )}
                {assigned && (
                  <td>
                    {r.status === 'Por agendar' ? (
                      <Button
                        variant="primary"
                        onClick={() => s.go('agendar', String(r.key ?? r.id))}
                      >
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
              </>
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
