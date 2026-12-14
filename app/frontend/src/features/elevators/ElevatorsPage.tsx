import { useEffect, useState } from 'react';
import { ElevatorTable } from '@/features/elevators/ElevatorTable';
import { ElevatorsState } from '@/features/elevators/ElevatorsState';
import { RegisterElevatorButton } from '@/features/elevators/RegisterElevatorButton';
import { useElevatorCounts } from '@/features/elevators/useElevatorCounts';
import {
  certificateLabels,
  getElevatorFilters,
  listElevators,
  load,
} from '@/features/elevators/api';
import type { ElevatorFilterOptions } from '@/features/elevators/api';
import { useServerList } from '@/shared/lib/useServerList';
import { Heading } from '@/shared/ui/Heading';
import { ServerPagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Search } from '@/shared/ui/Search';
import { Select } from '@/shared/ui/Select';
import { usePrototype } from '@/app/state';
import { expectedRows, SkeletonPagination, SkeletonTotal } from '@/shared/ui/Skeleton';

const statusOptions = Object.entries(certificateLabels).map(([value, label]) => ({
  value,
  label,
}));

// Um filtro que o perfil não tem (a empresa, só do gestor; o ano do processo, retirado) é
// ignorado se vier no endereço, para não filtrar às escondidas.
const allowed = {
  status: Object.keys(certificateLabels),
  sort: ['reference', 'valid_until'],
  dir: ['asc', 'desc'],
  company: [],
  year: [],
};
const listOptions = { allowed };
const managerOptions = { allowed: { ...allowed, company: /^\d+$/ } };

const single = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? '';

export function ElevatorsPage() {
  const s = usePrototype();
  const role = s.route.role;
  const owner = role === 'proprietario',
    manager = role === 'gestor';
  // O servidor pesquisa, filtra, ordena e pagina; a página só guarda a página atual.
  const list = useServerList(
    (params, signal) => listElevators(role, params, signal),
    manager ? managerOptions : listOptions,
  );
  const { params, setParam } = list;
  const query = single(params.q);
  const setQuery = (q: string) => setParam('q', q);
  // Opções dos filtros, entre todos os elevadores que o perfil vê (não só os da página). O
  // proprietário só tem a pesquisa.
  const [options, setOptions] = useState<ElevatorFilterOptions | null>(null);
  useEffect(() => {
    if (owner) return;
    return load(
      () => getElevatorFilters(role),
      setOptions,
      () => setOptions(null),
    );
  }, [role, owner]);
  // Totais do âmbito do perfil, para o rodapé.
  const counts = useElevatorCounts(role);
  // Sem filtros nem pesquisa, a lista tem todos os elevadores do perfil: a forma do esqueleto.
  const filtered = Object.entries(params).some(
    ([key, value]) => !['page', 'sort', 'dir'].includes(key) && !!value,
  );
  const expected = filtered ? undefined : counts?.total;

  return (
    <>
      <Heading
        title={owner ? 'Os meus elevadores' : 'Elevadores registados'}
        description={
          manager
            ? 'Todos os elevadores registados no município.'
            : owner
              ? 'Consulte os elevadores sob a sua propriedade.'
              : 'Todos os elevadores abrangidos pelo seu contrato de manutenção.'
        }
        action={!owner && !manager && <RegisterElevatorButton />}
      />
      <Panel tools={owner && <Search value={query} onChange={setQuery} />}>
        {!owner && (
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
            {manager && (
              <Select
                label="Empresa de manutenção"
                value={single(params.company)}
                onChange={(v) => setParam('company', v)}
                options={[
                  { value: '', label: 'Todas' },
                  ...(options?.companies ?? []).map((c) => ({
                    value: String(c.id),
                    label: c.name,
                  })),
                ]}
              />
            )}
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
              registry={!owner}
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
          <ElevatorsState
            role={role}
            error={list.error}
            onRetry={list.reload}
            registry={!owner}
            rows={expectedRows(expected, list.page, list.size)}
            sortable
          />
        )}
        {/* O rodapé enquanto carrega: o total e, se houver mais do que uma página, a navegação. */}
        {!list.items && !list.error && (
          <div className="panel-footer" aria-hidden="true">
            <SkeletonTotal
              text={`${expected ?? list.size} de ${counts?.total ?? list.size} elevadores`}
            />
            <SkeletonPagination total={expected} size={list.size} />
          </div>
        )}
      </Panel>
    </>
  );
}
