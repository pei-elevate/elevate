import { listAssignedRequests } from '@/features/inspections/api';
import {
  RequestTable,
  requestSkeletonRows,
  requestTableHeaders,
} from '@/features/inspections/RequestTable';
import type { ListParams } from '@/shared/api/page';
import { useServerList } from '@/shared/lib/useServerList';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { ServerPagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import {
  expectedRows,
  Loading,
  SkeletonPagination,
  SkeletonTable,
  SkeletonTotal,
} from '@/shared/ui/Skeleton';
import { usePrototype } from '@/app/state';

const options = {
  fixed: { status: 'awaiting_scheduling' },
  // Nenhum pedido por agendar tem data da inspeção: ordenar por ela não mudava nada.
  allowed: { sort: ['process_number', 'submitted_at'], dir: ['asc', 'desc'] },
};

// Ponto de partida do menu «Agendar»: os pedidos atribuídos (da API) que ainda não têm data.
// Depois de agendar, o formulário volta aqui e a página monta de novo, por isso a lista é
// pedida outra vez e o pedido agendado já não aparece.
export function SchedulePage() {
  const s = usePrototype();
  // Os pedidos por agendar, das contagens do menu, se já chegaram: a forma do esqueleto.
  const awaiting = s.counts?.assigned.byStatus['Por agendar'];
  const role = s.route.role;
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listAssignedRequests(role, params, signal),
    options,
  );

  return (
    <>
      <Heading
        title="Agendar inspeções"
        description="Escolha um pedido e defina a data e a hora da inspeção."
      />
      {list.error && (
        <Banner tone="warning" action={<Button onClick={list.reload}>Tentar novamente</Button>}>
          Não foi possível carregar os pedidos atribuídos.
        </Banner>
      )}
      <Panel>
        {!list.items ? (
          !list.error && (
            <Loading label="A carregar pedidos…">
              <SkeletonTable
                headers={requestTableHeaders(true, true)}
                row={requestSkeletonRows}
                rows={expectedRows(awaiting, list.page, list.size)}
                sortable
              />
            </Loading>
          )
        ) : (
          <RequestTable
            items={list.items}
            assigned
            unscheduled
            sort={{
              sort: typeof list.params.sort === 'string' ? list.params.sort : undefined,
              dir: typeof list.params.dir === 'string' ? list.params.dir : undefined,
              onSort: list.setSort,
            }}
          />
        )}
        <div className="panel-footer">
          <span>
            {list.items || list.error ? (
              `${list.total} pedido(s)`
            ) : (
              <SkeletonTotal text={`${awaiting ?? list.size} pedido(s)`} />
            )}
          </span>
          <ServerPagination
            page={list.page}
            pages={list.pages}
            size={list.size}
            total={list.total}
            onChange={list.setPage}
          />
          {!list.items && !list.error && <SkeletonPagination total={awaiting} size={list.size} />}
        </div>
      </Panel>
    </>
  );
}
