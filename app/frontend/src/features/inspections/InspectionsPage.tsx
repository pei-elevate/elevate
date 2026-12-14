import { MaintenanceRowsSkeleton } from '@/features/inspections/MaintenanceRowsSkeleton';
import { useEffect, useState } from 'react';
import { listElevators, load } from '@/features/elevators/api';
import {
  getAssignedCounts,
  listAssignedRequests,
  listRequests,
  requestStatusLabels,
} from '@/features/inspections/api';
import type { RequestCounts } from '@/features/inspections/api';
import {
  RequestTable,
  requestSkeletonRows,
  requestTableHeaders,
} from '@/features/inspections/RequestTable';
import type { ListParams } from '@/shared/api/page';
import { formatDate } from '@/shared/lib/dates';
import { useServerList } from '@/shared/lib/useServerList';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { Metric, metricValue } from '@/shared/ui/Metric';
import { ServerPagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Search } from '@/shared/ui/Search';
import { Tabs } from '@/shared/ui/Tabs';
import { usePrototype } from '@/app/state';
import {
  expectedRows,
  Loading,
  SkeletonPagination,
  SkeletonTable,
  SkeletonTotal,
} from '@/shared/ui/Skeleton';
import type { Role } from '@/shared/auth/roles';

const sortable = {
  sort: ['process_number', 'submitted_at', 'scheduled_at'],
  dir: ['asc', 'desc'],
};
const statusKeys = Object.keys(requestStatusLabels);
const listOptions = { allowed: { ...sortable, status: statusKeys } };
// A empresa de manutenção não tem o filtro do estado: um endereço com ele não filtra às escondidas.
const maintenanceOptions = { fixed: { open: 'true' }, allowed: { ...sortable, status: [] } };
// A empresa de manutenção e o gestor acompanham os pedidos em aberto: os concluídos ficam no histórico de cada elevador.
const managerOptions = { ...listOptions, fixed: { open: 'true' } };
const deadlineOptions = { inUrl: false, fixed: { status: 'due_soon' }, size: 5 };
const visitOptions = { inUrl: false, fixed: { status: 'scheduled' }, size: 5 };

const labelOf = (status: string | string[] | undefined) =>
  typeof status === 'string'
    ? requestStatusLabels[status as keyof typeof requestStatusLabels]
    : 'Todos';
const keyOf = (label: string) =>
  statusKeys.find((k) => requestStatusLabels[k as keyof typeof requestStatusLabels] === label);

export function InspectionsPage() {
  const s = usePrototype();
  const role = s.route.role;
  const maintenance = role === 'manutencao',
    assigned = role === 'inspecao';
  // A empresa de inspeção vê os pedidos que lhe estão atribuídos; a empresa de manutenção e
  // o gestor, os que acompanham. O servidor pesquisa, filtra, ordena e pagina.
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) =>
      assigned ? listAssignedRequests(role, params, signal) : listRequests(role, params, signal),
    assigned ? listOptions : maintenance ? maintenanceOptions : managerOptions,
  );
  // Prazos da empresa de manutenção: os seus elevadores com o certificado a vencer.
  const deadlines = useServerList(
    (params: ListParams, signal: AbortSignal) =>
      maintenance
        ? listElevators(role, params, signal)
        : Promise.resolve({ items: [], total: 0, page: 1, size: 5 }),
    deadlineOptions,
  );
  const visits = useServerList(
    (params: ListParams, signal: AbortSignal) =>
      maintenance
        ? listRequests(role, params, signal)
        : Promise.resolve({ items: [], total: 0, page: 1, size: 5 }),
    visitOptions,
  );
  // Métricas da empresa de inspeção, sobre todos os pedidos atribuídos (não só a página).
  // Guardadas com o perfil: `undefined` enquanto carregam, `null` se o pedido falhou.
  const [saved, setSaved] = useState<{ role: Role; counts: RequestCounts | null } | null>(null);
  useEffect(() => {
    if (!assigned) return;
    return load(
      () => getAssignedCounts(role),
      (counts) => setSaved({ role, counts }),
      () => setSaved({ role, counts: null }),
    );
  }, [role, assigned]);
  const counts = saved?.role === role ? saved.counts : undefined;
  const query = typeof list.params.q === 'string' ? list.params.q : '';
  const status = labelOf(list.params.status);
  // Quantos pedidos a lista vai ter, das contagens (as do menu, se já chegaram): as linhas do
  // esqueleto. Com pesquisa, não se sabe.
  const known = s.counts?.assigned ?? counts;
  const expected =
    !assigned || query ? undefined : status === 'Todos' ? known?.total : known?.byStatus[status];

  return (
    <>
      <Heading
        title={assigned ? 'Inspeções atribuídas' : 'Pedidos de inspeção'}
        description={
          maintenance
            ? 'Prazos, visitas agendadas e estado dos pedidos.'
            : assigned
              ? 'Pedidos de inspeção encaminhados pela Câmara Municipal de Aveiro.'
              : 'Acompanhar os pedidos desde a submissão até ao resultado.'
        }
      />
      {maintenance && (
        <div className="two-columns">
          <Panel title="Prazos próximos">
            {deadlines.error ? (
              <p>Não foi possível carregar os prazos.</p>
            ) : (
              !deadlines.items && (
                <Loading label="A carregar prazos…">
                  <MaintenanceRowsSkeleton count={deadlineOptions.size} kind="deadline" />
                </Loading>
              )
            )}
            {deadlines.items?.map((e) => (
              <div className="deadline-row" key={e.id}>
                <div>
                  <strong>{e.id}</strong>
                  <p>{e.address}</p>
                </div>
                <div>
                  <strong>{formatDate(e.validUntil)}</strong>
                  <small>Fim de validade do certificado</small>
                </div>
              </div>
            ))}
            <ServerPagination
              page={deadlines.page}
              pages={deadlines.pages}
              size={deadlines.size}
              total={deadlines.total}
              onChange={deadlines.setPage}
              footer
            />
          </Panel>
          <Panel title="Visitas agendadas">
            {!visits.items && !visits.error && (
              <Loading label="A carregar visitas…">
                <MaintenanceRowsSkeleton count={visitOptions.size} kind="visit" />
              </Loading>
            )}
            {visits.items?.map((r) => (
              <div className="scheduled-visit" key={r.id}>
                <span className="calendar-day full-date">{formatDate(r.scheduled)}</span>
                <div>
                  <strong>
                    {r.elevator} · {r.scope}
                  </strong>
                  <p>
                    {r.address} · {r.scheduled.slice(11)}
                  </p>
                  <small>{r.inspectionCompany}</small>
                </div>
              </div>
            ))}
            <ServerPagination
              page={visits.page}
              pages={visits.pages}
              size={visits.size}
              total={visits.total}
              onChange={visits.setPage}
              footer
            />
          </Panel>
        </div>
      )}
      {list.error && (
        <Banner tone="warning" action={<Button onClick={list.reload}>Tentar novamente</Button>}>
          {assigned
            ? 'Não foi possível carregar os pedidos atribuídos.'
            : 'Não foi possível carregar os pedidos de inspeção.'}
        </Banner>
      )}
      {assigned && (
        <section className="metrics three">
          <Metric
            label="Por agendar"
            value={metricValue(counts, (c) => c.byStatus['Por agendar'])}
            description="Definir data e hora"
            tone="yellow"
          />
          <Metric
            label="Agendadas"
            value={metricValue(counts, (c) => c.byStatus.Agendado)}
            description="A aguardar realização"
            tone="blue"
          />
          <Metric
            label="Concluídas"
            value={metricValue(counts, (c) => c.byStatus.Concluído)}
            description="Resultados submetidos"
            tone="green"
          />
        </section>
      )}
      <Panel title={maintenance ? 'Pedidos de inspeção' : undefined}>
        {!maintenance && (
          <div className="filters">
            <Tabs
              items={
                assigned
                  ? ['Todos', 'Por agendar', 'Agendado', 'Concluído']
                  : ['Todos', 'Por agendar', 'Agendado']
              }
              value={status}
              onChange={(label) => list.setParam('status', keyOf(label))}
            />
            <Search value={query} onChange={(q) => list.setParam('q', q)} />
            <button className="text-button clear-filters" onClick={list.clearFilters}>
              Limpar filtros
            </button>
          </div>
        )}
        {!list.items ? (
          !list.error && (
            <Loading label="A carregar pedidos…">
              <SkeletonTable
                headers={requestTableHeaders(assigned)}
                row={requestSkeletonRows}
                rows={expectedRows(expected, list.page, list.size)}
                sortable
              />
            </Loading>
          )
        ) : (
          <RequestTable
            items={list.items}
            assigned={assigned}
            sort={{
              sort: typeof list.params.sort === 'string' ? list.params.sort : undefined,
              dir: typeof list.params.dir === 'string' ? list.params.dir : undefined,
              onSort: list.setSort,
            }}
          />
        )}
        <div className="panel-footer">
          <span role="status">
            {list.items || list.error ? (
              `${list.total} pedido(s)`
            ) : (
              <SkeletonTotal text={`${expected ?? list.size} pedido(s)`} />
            )}
          </span>
          <ServerPagination
            page={list.page}
            pages={list.pages}
            size={list.size}
            total={list.total}
            onChange={list.setPage}
          />
          {!list.items && !list.error && <SkeletonPagination total={expected} size={list.size} />}
        </div>
      </Panel>
    </>
  );
}
