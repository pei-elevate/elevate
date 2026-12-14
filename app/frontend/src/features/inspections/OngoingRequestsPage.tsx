import { RequestCard } from '@/features/dashboard/RequestCard';
import { RequestCardsSkeleton } from '@/features/inspections/RequestCardsSkeleton';
import { listRequests } from '@/features/inspections/api';
import type { ListParams } from '@/shared/api/page';
import { useServerList } from '@/shared/lib/useServerList';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Empty } from '@/shared/ui/Empty';
import { Heading } from '@/shared/ui/Heading';
import { ServerPagination } from '@/shared/ui/Pagination';
import { expectedRows, Loading, Txt } from '@/shared/ui/Skeleton';
import { usePrototype } from '@/app/state';

// Só os pedidos por concluir, os que mudaram por último à frente (ELEV-87). A página fica no URL;
// a pesquisa e o estado, que esta página não tem, são ignorados se vierem no endereço.
const ongoingOptions = {
  fixed: { open: 'true', sort: 'updated_at', dir: 'desc' },
  size: 6,
  allowed: { q: [], status: [] },
};
const skeletonCards = expectedRows(undefined, 1, ongoingOptions.size);

/** Os pedidos de inspeção em curso dos elevadores do proprietário, página a página. */
export function OngoingRequestsPage() {
  const role = usePrototype().route.role;
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listRequests(role, params, signal),
    ongoingOptions,
  );

  return (
    <>
      <Heading
        title="Pedidos em curso"
        description="Pedidos de inspeção dos seus elevadores que ainda não estão concluídos."
      />
      {list.error ? (
        <Banner tone="warning" action={<Button onClick={list.reload}>Tentar novamente</Button>}>
          Não foi possível carregar os pedidos em curso.
        </Banner>
      ) : !list.items ? (
        // Os cartões e o rodapé, como a lista que vai aparecer (ELEV-93). Quantos pedidos vêm só se
        // sabe quando a lista chega.
        <Loading label="A carregar pedidos…">
          <RequestCardsSkeleton count={skeletonCards} />
          <div className="panel-footer">
            <span>
              <Txt>{`${skeletonCards} pedido(s) em curso`}</Txt>
            </span>
          </div>
        </Loading>
      ) : list.items.length ? (
        <div className="request-cards">
          {list.items.map((r) => (
            <RequestCard key={r.id} request={r} />
          ))}
        </div>
      ) : (
        <Empty>Não há pedidos de inspeção em curso.</Empty>
      )}
      {list.items && !list.error && list.items.length > 0 && (
        <div className="panel-footer">
          <span role="status">{list.total} pedido(s) em curso</span>
          <ServerPagination
            page={list.page}
            pages={list.pages}
            size={list.size}
            total={list.total}
            onChange={list.setPage}
          />
        </div>
      )}
    </>
  );
}
