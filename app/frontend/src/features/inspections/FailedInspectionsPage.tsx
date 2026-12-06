import { detailPage } from '@/features/elevators/links';
import { failedStatusFilters, listFailedInspections } from '@/features/inspections/failed';
import type { FailedInspection } from '@/features/inspections/failed';
import { ResolveCorrection } from '@/features/inspections/ResolveCorrection';
import { useReportDownload } from '@/features/inspections/useReportDownload';
import type { ListParams } from '@/shared/api/page';
import { formatDate, localToday } from '@/shared/lib/dates';
import { useServerList } from '@/shared/lib/useServerList';
import { Badge } from '@/shared/ui/Badge';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Empty } from '@/shared/ui/Empty';
import { Heading } from '@/shared/ui/Heading';
import { Icon } from '@/shared/ui/Icon';
import { ServerPagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Search } from '@/shared/ui/Search';
import { Tabs } from '@/shared/ui/Tabs';
import { usePrototype } from '@/app/state';

type Filter = keyof typeof failedStatusFilters;

const listOptions = { allowed: { failed_status: Object.values(failedStatusFilters) } };

const labelOf = (status: string | string[] | undefined) =>
  (Object.keys(failedStatusFilters) as Filter[]).find((k) => failedStatusFilters[k] === status) ??
  'Todas';

// Reprovadas da API (ELEV-62): as dos elevadores da empresa de manutenção, ou todas para o
// gestor. Só a manutenção confirma a correção, por isso só ela tem a coluna «Ação».
export function FailedInspectionsPage() {
  const s = usePrototype();
  const role = s.route.role;
  const manager = role === 'gestor';
  const report = useReportDownload();
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listFailedInspections(role, params, signal),
    listOptions,
  );
  const status = labelOf(list.params.failed_status);

  // «Assinalar como corrigido»: ao confirmar, a lista e o contador do menu voltam a ser pedidos.
  function correct(f: FailedInspection) {
    s.setModal({
      title: 'Assinalar como corrigido',
      bare: true,
      body: (
        <ResolveCorrection
          failed={f}
          onResolved={() => {
            list.reload();
            s.reloadFailedPending();
          }}
        />
      ),
    });
  }
  const query = typeof list.params.q === 'string' ? list.params.q : '';

  return (
    <>
      <Heading
        title="Inspeções reprovadas"
        description={
          manager
            ? 'Acompanhar as correções e o processo de reinspeção.'
            : 'Acompanhe as correções pedidas e o estado da reinspeção.'
        }
      />
      {list.error && (
        <Banner tone="warning" action={<Button onClick={list.reload}>Tentar novamente</Button>}>
          Não foi possível carregar as inspeções reprovadas.
        </Banner>
      )}
      <Panel>
        <div className="filters">
          <Tabs
            items={['Todas', ...Object.keys(failedStatusFilters)]}
            value={status}
            onChange={(label) =>
              list.setParam('failed_status', failedStatusFilters[label as Filter])
            }
            label="Correções"
          />
          <Search value={query} onChange={(q) => list.setParam('q', q)} />
          <button className="text-button clear-filters" onClick={list.clearFilters}>
            Limpar filtros
          </button>
        </div>
        {!list.items ? (
          !list.error && <p role="status">A carregar inspeções reprovadas…</p>
        ) : (
          <DataTable
            headers={[
              'Elevador / morada',
              'Reprovada em',
              'Prazo de correção',
              'Correções',
              'Reinspeção',
              'Relatório',
              ...(manager ? [] : ['Ação']),
            ]}
          >
            {list.items.map((f) => (
              <tr key={f.key}>
                <td>
                  <button
                    className="text-button"
                    aria-label={`Consultar ${f.elevator}`}
                    onClick={() => s.go(detailPage(role), String(f.elevatorKey))}
                  >
                    {f.elevator}
                  </button>
                  <small>{f.address}</small>
                </td>
                <td>{formatDate(f.performed)}</td>
                <td>
                  <Deadline failed={f} />
                </td>
                <td>
                  <Badge>{f.resolved ? 'Corrigida' : 'Não corrigida'}</Badge>
                </td>
                <td>{f.reinspection ? <Badge>{f.reinspection}</Badge> : '—'}</td>
                <td>
                  <button
                    className="text-button"
                    aria-label={`Descarregar relatório ${f.elevator}`}
                    onClick={() => report({ id: f.elevator, key: f.requestKey })}
                  >
                    <Icon name="download" />
                    Descarregar relatório
                  </button>
                </td>
                {!manager && (
                  <td>
                    {!f.resolved ? (
                      <Button className="primary nowrap" onClick={() => correct(f)}>
                        <span aria-hidden="true">✓</span> Corrigido
                      </Button>
                    ) : (
                      <span className="muted">Correção comunicada</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {!list.items.length && (
              <tr>
                <td colSpan={manager ? 6 : 7}>
                  <Empty />
                </td>
              </tr>
            )}
          </DataTable>
        )}
        <ServerPagination
          page={list.page}
          pages={list.pages}
          size={list.size}
          total={list.total}
          onChange={list.setPage}
          footer
        />
      </Panel>
    </>
  );
}

/**
 * O prazo de correção e quanto falta (ou o atraso). Depois de corrigida, já não há prazo a
 * contar: fica só a data. Sem prazo (dados antigos), um traço.
 */
function Deadline({ failed }: { failed: FailedInspection }) {
  if (!failed.deadline) return <>—</>;
  if (failed.resolved) return <>{formatDate(failed.deadline)}</>;

  const days = Math.round(
    (new Date(`${failed.deadline}T12:00:00`).getTime() -
      new Date(`${localToday()}T12:00:00`).getTime()) /
      86400000,
  );

  return (
    <>
      {formatDate(failed.deadline)}
      <small className={days < 0 ? 'danger-text' : ''}>
        {days < 0
          ? `${Math.abs(days)} dia(s) de atraso`
          : days === 0
            ? 'Termina hoje'
            : `${days} dia(s) restantes`}
      </small>
    </>
  );
}
