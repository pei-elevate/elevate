import { detailPage } from '@/features/elevators/links';
import {
  failedStatusFilters,
  listFailedInspections,
  substatusLabels,
} from '@/features/inspections/failed';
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
import {
  expectedRows,
  Loading,
  SkeletonBadge,
  SkeletonButton,
  SkeletonLink,
  SkeletonTable,
  Txt,
} from '@/shared/ui/Skeleton';
import { Select } from '@/shared/ui/Select';
import { Tabs } from '@/shared/ui/Tabs';
import { usePrototype } from '@/app/state';

type Filter = keyof typeof failedStatusFilters;

const listOptions = {
  allowed: {
    failed_status: Object.values(failedStatusFilters),
    substatus: Object.keys(substatusLabels),
  },
};

// Linhas de exemplo para o esqueleto da tabela: uma por corrigir e outra já corrigida, com o
// texto típico de cada coluna, para as colunas ficarem com as larguras que os dados lhes dão.
const failedSkeletonRows = [
  {
    'Elevador / morada': (
      <>
        <span className="text-button">
          <Txt>01.05.0285</Txt>
        </span>
        <small>
          <Txt>Rua da Pega 14</Txt>
        </small>
      </>
    ),
    'Prazo de correção': (
      <>
        <Txt>27/12/2026</Txt>
        <small>
          <Txt>13 dia(s) restantes</Txt>
        </small>
      </>
    ),
    Situação: <SkeletonBadge>A aguardar correção</SkeletonBadge>,
    Correções: <SkeletonBadge>Não corrigida</SkeletonBadge>,
    Reinspeção: <SkeletonBadge>Por agendar</SkeletonBadge>,
    Relatório: <SkeletonLink>Descarregar relatório</SkeletonLink>,
    Ação: (
      <SkeletonButton className="primary nowrap" icon>
        Corrigido
      </SkeletonButton>
    ),
  },
  {
    'Elevador / morada': (
      <>
        <span className="text-button">
          <Txt>01.05.0231</Txt>
        </span>
        <small>
          <Txt>Rua Eng. Von Haff 40</Txt>
        </small>
      </>
    ),
    'Prazo de correção': <Txt>18/10/2026</Txt>,
    Situação: <SkeletonBadge>Reinspeção em curso</SkeletonBadge>,
    Correções: <SkeletonBadge>Corrigida</SkeletonBadge>,
    Reinspeção: <SkeletonBadge>Por agendar</SkeletonBadge>,
    Relatório: <SkeletonLink>Descarregar relatório</SkeletonLink>,
    Ação: (
      <span className="muted">
        <Txt>Correção comunicada</Txt>
      </span>
    ),
  },
];

const substatusOptions = [
  { value: '', label: 'Todas' },
  ...Object.entries(substatusLabels).map(([value, label]) => ({ value, label })),
];

const labelOf = (status: string | string[] | undefined) =>
  (Object.keys(failedStatusFilters) as Filter[]).find((k) => failedStatusFilters[k] === status) ??
  'Todas';

// Reprovadas da API (ELEV-62): as dos elevadores da empresa de manutenção, ou todas para o
// gestor. Só a manutenção confirma a correção, por isso só ela tem a coluna «Ação». O gestor
// vê também onde está cada uma e filtra por isso, para ver o que pede atenção (ELEV-65).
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
      kind: 'content',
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
  const headers = [
    'Elevador / morada',
    'Reprovada em',
    'Prazo de correção',
    ...(manager ? ['Situação'] : []),
    'Correções',
    'Reinspeção',
    'Relatório',
    ...(manager ? [] : ['Ação']),
  ];
  const query = typeof list.params.q === 'string' ? list.params.q : '';
  const substatus = typeof list.params.substatus === 'string' ? list.params.substatus : '';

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
          {manager && (
            <Select
              label="Situação"
              value={substatus}
              onChange={(v) => list.setParam('substatus', v)}
              options={substatusOptions}
              inline
            />
          )}
          <Search value={query} onChange={(q) => list.setParam('q', q)} />
          <button className="text-button clear-filters" onClick={list.clearFilters}>
            Limpar filtros
          </button>
        </div>
        {!list.items ? (
          !list.error && (
            <Loading label="A carregar inspeções reprovadas…">
              <SkeletonTable
                headers={headers}
                row={failedSkeletonRows}
                rows={expectedRows(undefined, list.page, list.size)}
              />
            </Loading>
          )
        ) : (
          <DataTable headers={headers}>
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
                {manager && (
                  <td>
                    <Badge>{f.substatus}</Badge>
                  </td>
                )}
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
                      <Button variant="primary" className="nowrap" onClick={() => correct(f)}>
                        <Icon name="tick" />
                        Corrigido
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
                <td colSpan={7}>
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
