import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { toQuery } from '@/shared/api/page';
import type { ListParams, Page } from '@/shared/api/page';
import { PAGE_SIZE } from '@/shared/ui/Pagination';

/** Tempo sem escrever até a pesquisa seguir para o servidor. */
export const SEARCH_DELAY = 300;

/** O servidor recusa pesquisas mais longas. */
export const SEARCH_MAX_LENGTH = 100;

/** Valores válidos de uma chave: uma lista fechada, ou o formato que têm de ter. */
export type Allowed = readonly string[] | RegExp;

export type FetchPage<T> = (params: ListParams, signal: AbortSignal) => Promise<Page<T>>;

export type ServerListOptions = {
  /** Valores a usar quando o URL não traz a chave. */
  defaults?: ListParams;
  /** Parâmetros sempre enviados e nunca escritos no URL (ex.: o estado de uma vista fixa). */
  fixed?: ListParams;
  /** Guardar o estado no URL (por omissão) ou só no componente. */
  inUrl?: boolean;
  size?: number;
  /** Valores válidos por chave; os outros (ex.: colados à mão no URL) são ignorados. */
  allowed?: Record<string, Allowed>;
};

/** Os parâmetros do URL que valem: páginas inteiras ≥ 1 e só os valores permitidos. */
function readParams(
  source: URLSearchParams,
  defaults: ListParams,
  allowed: Record<string, Allowed>,
): ListParams {
  const params: ListParams = { ...defaults };
  for (const key of new Set(source.keys())) {
    const raw = source.getAll(key);
    const values = raw.filter(
      (v) => v !== '' && isAllowed(allowed[key], v) && (key !== 'page' || /^[1-9]\d*$/.test(v)),
    );
    if (!values.length) continue;
    params[key] = raw.length > 1 ? values : values[0];
  }
  params.page = typeof params.page === 'string' ? params.page : '1';
  return params;
}

function isAllowed(rule: Allowed | undefined, value: string) {
  if (!rule) return true;
  return rule instanceof RegExp ? rule.test(value) : rule.includes(value);
}

function clean(params: ListParams): ListParams {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v.length !== 0),
  );
}

/**
 * Lista paginada, filtrada e ordenada no servidor. O estado (pesquisa, filtros, ordenação e
 * página) fica no URL, por isso sobrevive ao F5, ao botão voltar e a um link partilhado.
 *
 * A pesquisa `q` aparece logo no campo, mas só segue para o servidor `SEARCH_DELAY` ms depois
 * da última alteração. Cada pedido cancela o anterior, e uma resposta atrasada é ignorada.
 * Se a página pedida passar do fim (o total encolheu), passa-se à última.
 */
export function useServerList<T>(fetchPage: FetchPage<T>, options: ServerListOptions = {}) {
  const { defaults = {}, fixed = {}, inUrl = true, size = PAGE_SIZE, allowed = {} } = options;
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const [local, setLocal] = useState(() => new URLSearchParams());
  const source = inUrl ? searchParams : local;
  const params = readParams(source, defaults, allowed);

  const q = typeof params.q === 'string' ? params.q : '';
  const [searched, setSearched] = useState(q);
  const searching = q !== searched;
  useEffect(() => {
    if (q === searched) return;
    const timer = setTimeout(() => setSearched(q), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [q, searched]);

  const request = clean({
    ...params,
    q: searched.slice(0, SEARCH_MAX_LENGTH),
    ...fixed,
    size: String(size),
  });
  const key = toQuery(request);
  const latest = useRef({ request, fetchPage });
  latest.current = { request, fetchPage };
  // O estado do histórico leva o perfil (ver readRoute): mudar o URL não o pode perder.
  const historyState = useRef(location.state);
  historyState.current = location.state;

  const update = useCallback(
    (change: (next: URLSearchParams) => void, replace = false) => {
      const apply = (previous: URLSearchParams) => {
        const next = new URLSearchParams(previous);
        change(next);
        return next;
      };
      if (inUrl) setSearchParams(apply, { replace, state: historyState.current });
      else setLocal(apply);
    },
    [inUrl, setSearchParams],
  );

  const setPage = useCallback(
    (page: number, replace = false) =>
      update((next) => {
        if (page > 1) next.set('page', String(page));
        else next.delete('page');
      }, replace),
    [update],
  );

  const [result, setResult] = useState<Page<T> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloads, setReloads] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: key e reloads são os gatilhos; o pedido e a função vêm da ref
  useEffect(() => {
    if (searching) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    latest.current
      .fetchPage(latest.current.request, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        if (!page.items.length && page.total > 0 && page.page > 1) {
          setPage(Math.ceil(page.total / page.size), true);
          return;
        }
        setResult(page);
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError(true);
        setLoading(false);
      });
    return () => controller.abort();
  }, [key, reloads, searching, setPage]);

  const total = result?.total ?? 0;

  return {
    items: result?.items ?? null,
    total,
    page: Number(params.page),
    pages: Math.max(1, Math.ceil(total / size)),
    size,
    loading,
    error,
    params,
    /** Muda uma chave (sem valor, apaga-a) e volta à primeira página. */
    setParam(name: string, value: string | string[] | undefined) {
      update(
        (next) => {
          next.delete(name);
          for (const v of Array.isArray(value) ? value : [value]) {
            if (v !== undefined && v !== '') next.append(name, v);
          }
          if (name !== 'page') next.delete('page');
        },
        // Cada tecla da pesquisa substitui a entrada do histórico, em vez de criar uma nova.
        name === 'q',
      );
    },
    setPage: (page: number) => setPage(page),
    /** Ordena pelo campo: ascendente, depois descendente, depois sem ordenação. */
    setSort(field: string) {
      update((next) => {
        if (next.get('sort') !== field) {
          next.set('sort', field);
          next.set('dir', 'asc');
        } else if (next.get('dir') !== 'desc') {
          next.set('dir', 'desc');
        } else {
          next.delete('sort');
          next.delete('dir');
        }
        next.delete('page');
      });
    },
    /** Tira a pesquisa e os filtros, mantendo a ordenação. */
    clearFilters() {
      update((next) => {
        for (const name of [...new Set(next.keys())]) {
          if (name !== 'sort' && name !== 'dir') next.delete(name);
        }
      });
    },
    reload: () => setReloads((n) => n + 1),
  };
}

export type ServerList<T> = ReturnType<typeof useServerList<T>>;
