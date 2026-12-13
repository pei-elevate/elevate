import { useEffect, useState } from 'react';
import { ElevatorTable } from '@/features/elevators/ElevatorTable';
import { ElevatorsState } from '@/features/elevators/ElevatorsState';
import { registrationStatusLabels } from '@/features/elevators/registration';
import { RecentRequests } from '@/features/inspections/RecentRequests';
import {
  certificateLabels,
  getElevatorCounts,
  getElevatorFilters,
  listElevators,
  load,
} from '@/features/elevators/api';
import type { ElevatorCounts, ElevatorFilterOptions } from '@/features/elevators/api';
import { useServerList } from '@/shared/lib/useServerList';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { Metric } from '@/shared/ui/Metric';
import { Pagination, ServerPagination, usePagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Search } from '@/shared/ui/Search';
import { Select } from '@/shared/ui/Select';
import { usePrototype } from '@/app/state';

const statusOptions = Object.entries(certificateLabels).map(([value, label]) => ({
  value,
  label,
}));

const listOptions = {
  allowed: {
    status: Object.keys(certificateLabels),
    sort: ['reference', 'valid_until'],
    dir: ['asc', 'desc'],
    year: /^\d{4}$/,
    company: /^\d+$/,
  },
};

const single = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? '';

export function ElevatorsPage() {
  const s = usePrototype();
  const role = s.route.role;
  const owner = role === 'proprietario',
    manager = role === 'gestor';
  // O servidor pesquisa, filtra, ordena e pagina; a página só guarda a página atual.
  const list = useServerList((params, signal) => listElevators(role, params, signal), listOptions);
  const { params, setParam } = list;
  const query = single(params.q);
  const setQuery = (q: string) => setParam('q', q);
  // Opções dos filtros do gestor, entre todos os elevadores que vê (não só os da página).
  const [options, setOptions] = useState<ElevatorFilterOptions | null>(null);
  useEffect(() => {
    if (!manager) return;
    return load(
      () => getElevatorFilters(role),
      setOptions,
      () => setOptions(null),
    );
  }, [role, manager]);
  // Totais do âmbito do perfil, para as métricas e o rodapé.
  const [counts, setCounts] = useState<ElevatorCounts | null>(null);
  useEffect(
    () =>
      load(
        () => getElevatorCounts(role),
        setCounts,
        () => setCounts(null),
      ),
    [role],
  );
  // Só a empresa de manutenção os tem (o backend devolve apenas os que ela submeteu).
  const submitted = s.submittedRegistrations ?? [];
  const submittedPages = usePagination(submitted);

  return (
    <>
      <Heading
        title={manager ? 'Elevadores registados' : owner ? 'Os meus elevadores' : 'Painel geral'}
        description={
          manager
            ? 'Todos os elevadores registados no município.'
            : owner
              ? 'Consulte os elevadores sob a sua propriedade.'
              : 'Elevadores abrangidos pelo seu contrato de manutenção.'
        }
      />
      {!owner && !manager && (
        <section className="metrics">
          <Metric label="Elevadores" value={counts?.total ?? 0} description="Em manutenção" />
          {['A vencer', 'Em atraso', 'Reprovada'].map((st) => (
            <Metric
              key={st}
              tone={st === 'A vencer' ? 'yellow' : 'red'}
              label={st === 'Reprovada' ? 'Reprovados' : st}
              value={counts?.byStatus[st] ?? 0}
              description={
                st === 'A vencer'
                  ? 'Prazo próximo do fim'
                  : st === 'Em atraso'
                    ? 'Certificado caducado'
                    : 'Necessitam de intervenção'
              }
            />
          ))}
        </section>
      )}
      <Panel
        title={manager || owner ? undefined : 'Todos os elevadores'}
        tools={
          owner ? (
            <Search value={query} onChange={setQuery} />
          ) : (
            !manager && (
              <>
                <Search value={query} onChange={setQuery} />
                <Button variant="primary" className="add-button" onClick={() => s.go('registar')}>
                  <span aria-hidden="true">+</span> Registar elevador
                </Button>
              </>
            )
          )
        }
      >
        {manager && (
          <div className="filters">
            <Select
              label="Estado"
              value={single(params.status)}
              onChange={(v) => setParam('status', v)}
              options={[{ value: '', label: 'Todos' }, ...statusOptions]}
            />
            <Select
              label="Freguesia"
              value={single(params.parish)}
              onChange={(v) => setParam('parish', v)}
              options={[
                { value: '', label: 'Todas' },
                ...(options?.parishes ?? []).map((p) => ({ value: p, label: p })),
              ]}
            />
            <Select
              label="Ano do processo"
              value={single(params.year)}
              onChange={(v) => setParam('year', v)}
              options={[
                { value: '', label: 'Todos' },
                ...(options?.years ?? []).map((y) => ({ value: String(y), label: String(y) })),
              ]}
            />
            <Select
              label="Empresa de manutenção"
              value={single(params.company)}
              onChange={(v) => setParam('company', v)}
              options={[
                { value: '', label: 'Todas' },
                ...(options?.companies ?? []).map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
            <Search value={query} onChange={setQuery} />
            <button className="text-button clear-filters" onClick={list.clearFilters}>
              Limpar filtros
            </button>
          </div>
        )}
        {list.items && !list.error ? (
          <>
            <ElevatorTable
              items={list.items}
              registry={manager}
              sort={{ sort: single(params.sort), dir: single(params.dir), onSort: list.setSort }}
            />
            <div className="panel-footer">
              <span role="status">
                {counts ? `${list.total} de ${counts.total}` : list.total} elevadores
              </span>
              <ServerPagination
                page={list.page}
                pages={list.pages}
                size={list.size}
                total={list.total}
                onChange={list.setPage}
              />
            </div>
          </>
        ) : (
          <ElevatorsState error={list.error} onRetry={list.reload} />
        )}
      </Panel>
      {!owner && !manager && <RecentRequests page="inspecoes" />}
      {!owner && !manager && submitted.length > 0 && (
        <Panel title="Registos submetidos">
          {submittedPages.items.map((r) => (
            <div className="pending-row" key={r.id}>
              <div>
                <strong>{r.address}</strong>
                <small>{r.owner.name}</small>
              </div>
              <Badge>{registrationStatusLabels[r.registration_status]}</Badge>
              <span>
                {r.registration_status === 'rejected'
                  ? r.rejected_reason
                  : 'A aguardar referência interna'}
              </span>
              {r.registration_status === 'rejected' && (
                <Button onClick={() => s.go('registar', String(r.id))}>
                  Corrigir e voltar a submeter
                </Button>
              )}
            </div>
          ))}
          <Pagination pagination={submittedPages} footer />
        </Panel>
      )}
    </>
  );
}
