import { formatDate } from '@/shared/lib/dates';
import { Badge } from '@/shared/ui/Badge';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Empty } from '@/shared/ui/Empty';
import { Icon } from '@/shared/ui/Icon';
import { Panel } from '@/shared/ui/Panel';
import { usePrototype } from '@/app/state';
import { RequestMarks } from '@/features/inspections/RequestMarks';
import { RequestCardsSkeleton } from '@/features/inspections/RequestCardsSkeleton';
import { Loading } from '@/shared/ui/Skeleton';

/**
 * Pedidos de inspeção por concluir mais recentes, no painel do gestor (ELEV-55, ELEV-85): o
 * estado e a data marcada.
 */
export function RecentRequests() {
  const s = usePrototype();
  const items = s.recentRequests ?? [];

  return (
    <Panel
      title="Pedidos de inspeção"
      tools={
        <button className="text-button" onClick={() => s.go('pedidos')}>
          Ver todos os pedidos <Icon name="arrow" />
        </button>
      }
    >
      <DataTable
        headers={['Processo / data', 'Ref. interna', 'Âmbito', 'Estado', 'Data da inspeção']}
      >
        {items.map((r) => (
          <tr key={r.id}>
            <td>
              <strong>{r.id}</strong>
              <small>{formatDate(r.date)}</small>
            </td>
            <td>
              {r.elevator}
              <small>{r.address}</small>
            </td>
            <td>{r.scope}</td>
            <td>
              <Badge>{r.status}</Badge>
              <RequestMarks request={r} />
            </td>
            <td>
              {formatDate(r.scheduled)}
              {r.scheduled && <small>{r.scheduled.slice(11)}</small>}
            </td>
          </tr>
        ))}
        {!s.recentRequests || s.recentError ? (
          <tr>
            <td colSpan={5}>
              <RecentRequestsState />
            </td>
          </tr>
        ) : (
          !items.length && (
            <tr>
              <td colSpan={5}>
                <Empty>Não há pedidos de inspeção por concluir.</Empty>
              </td>
            </tr>
          )
        )}
      </DataTable>
    </Panel>
  );
}

/** A carregar, ou o erro com «Tentar novamente». */
export function RecentRequestsState() {
  const s = usePrototype();

  return s.recentError ? (
    <Banner
      tone="warning"
      action={<Button onClick={s.reloadRecentRequests}>Tentar novamente</Button>}
    >
      Não foi possível carregar os pedidos de inspeção.
    </Banner>
  ) : (
    <Loading label="A carregar pedidos…">
      <RequestCardsSkeleton count={2} />
    </Loading>
  );
}
