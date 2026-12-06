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
  /** Só pedidos ainda sem data: a data da inspeção não ordena nada. */
  unscheduled?: boolean;
  /** Ordenação no servidor: n.º de processo e data da inspeção. */
  sort?: SortState;
}) {
  const s = usePrototype();
  const download = useReportDownload();

  return (
    <DataTable
      sort={sort}
      headers={[
        { label: 'Processo / data', field: 'process_number' },
        'Ref. interna / DGE',
        'Morada / EMA',
        'Âmbito',
        'Estado',
        ...(open
          ? []
          : [
              unscheduled
                ? 'Data da inspeção'
                : { label: 'Data da inspeção', field: 'scheduled_at' },
              ...(assigned ? ['Ação'] : []),
            ]),
      ]}
    >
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
            <td>
              <Badge>{r.status}</Badge>
              <RequestMarks request={r} />
            </td>
            {!open && (
              <>
                <td>
                  {formatDate(r.scheduled)}
                  {r.scheduled && <small>{r.scheduled.slice(11)}</small>}
                </td>
                {assigned && (
                  <td>
                    {r.status === 'Por agendar' ? (
                      <Button
                        className="primary small"
                        onClick={() => s.go('agendar', String(r.key ?? r.id))}
                      >
                        Agendar
                      </Button>
                    ) : r.status === 'Agendado' ? (
                      // Reagendar fica para mais tarde: quem pede a nova data ainda está por decidir.
                      <div className="row-actions">
                        <Button
                          className="primary small"
                          onClick={() => s.go('resultado', String(r.key ?? r.id))}
                        >
                          Submeter resultado
                        </Button>
                      </div>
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
          <td colSpan={open ? 5 : assigned ? 7 : 6}>
            <Empty>Não há pedidos com os filtros selecionados.</Empty>
          </td>
        </tr>
      )}
    </DataTable>
  );
}
