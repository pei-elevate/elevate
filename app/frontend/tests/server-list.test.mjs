// @vitest-environment jsdom
// Listas no servidor (ELEV-64): o hook useServerList guarda o estado no URL, espera 300 ms
// pela pesquisa, cancela pedidos antigos e corrige a página quando o total encolhe.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, test, vi } from 'vitest';
import { toQuery } from '@/shared/api/page';
import { useServerList } from '@/shared/lib/useServerList';
import { DataTable } from '@/shared/ui/DataTable';
import { ServerPagination } from '@/shared/ui/Pagination';
import { SortHeader } from '@/shared/ui/SortHeader';

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

let root;
let router;
let list;
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  router = undefined;
  list = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

const page = (fields = {}) => ({ items: [1, 2], total: 2, page: 1, size: 10, ...fields });

/** Usa o hook e guarda o que devolve em `list`, para os testes o lerem e acionarem. */
function Probe({ fetchPage, options }) {
  list = useServerList(fetchPage, options);
  return null;
}

/** Monta o Probe num router em memória a começar em `entry` (um URL ou uma localização). */
async function mount(fetchPage, options = {}, entry = '/lista') {
  const element = createElement(Probe, { fetchPage, options });
  router = createMemoryRouter([{ path: '/lista', element }], { initialEntries: [entry] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(RouterProvider, { router })));
}

const flush = () => act(async () => {});
const sent = (fetchPage, call = -1) => fetchPage.mock.calls.at(call)[0];

test('toQuery omite os vazios, repete os arrays e ordena as chaves', () => {
  assert.equal(
    toQuery({ status: ['overdue', 'failed'], q: '', page: '2', year: undefined }),
    'page=2&status=overdue&status=failed',
  );
  assert.equal(toQuery({}), '');
});

test('lê os parâmetros iniciais do URL, mais os fixos e o tamanho', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage, { fixed: { open: 'true' } }, '/lista?q=rua&page=2');

  assert.equal(fetchPage.mock.calls.length, 1);
  assert.deepEqual(sent(fetchPage), { q: 'rua', page: '2', open: 'true', size: '10' });
  assert.equal(list.params.q, 'rua');
  assert.equal(list.page, 2);
  assert.ok(fetchPage.mock.calls[0][1] instanceof AbortSignal);
});

test('a pesquisa só segue 300 ms depois da última tecla', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage);
  assert.equal(fetchPage.mock.calls.length, 1);

  await act(async () => list.setParam('q', 'r'));
  await act(async () => list.setParam('q', 'ru'));
  // O campo mostra logo o que se escreveu.
  assert.equal(list.params.q, 'ru');
  await act(async () => vi.advanceTimersByTime(299));
  assert.equal(fetchPage.mock.calls.length, 1);

  await act(async () => vi.advanceTimersByTime(1));
  assert.equal(fetchPage.mock.calls.length, 2);
  assert.equal(sent(fetchPage).q, 'ru');
  // A pesquisa substitui a entrada do histórico, em vez de criar uma por tecla.
  assert.equal(router.state.historyAction, 'REPLACE');
});

test('mudar um filtro volta à página 1 e fica no histórico', async () => {
  const fetchPage = vi.fn(async () => page({ total: 40 }));
  await mount(fetchPage, {}, '/lista?page=3');

  await act(async () => list.setParam('parish', 'Esgueira'));

  assert.deepEqual(sent(fetchPage), { parish: 'Esgueira', page: '1', size: '10' });
  assert.equal(router.state.location.search, '?parish=Esgueira');
  assert.equal(router.state.historyAction, 'PUSH');
});

test('o estado do histórico (o perfil) mantém-se ao mudar o URL', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage, {}, { pathname: '/lista', state: { role: 'gestor' } });

  await act(async () => list.setPage(2));

  assert.equal(router.state.location.search, '?page=2');
  assert.deepEqual(router.state.location.state, { role: 'gestor' });
});

test('cancela o pedido anterior e ignora a resposta que chega tarde', async () => {
  const pending = [];
  const fetchPage = vi.fn(
    (_params, signal) => new Promise((resolve) => pending.push({ resolve, signal })),
  );
  await mount(fetchPage);

  await act(async () => list.setParam('status', 'overdue'));
  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true);

  await act(async () => pending[1].resolve(page({ items: ['novo'], total: 1 })));
  await act(async () => pending[0].resolve(page({ items: ['antigo'], total: 1 })));

  assert.deepEqual(list.items, ['novo']);
  assert.equal(list.loading, false);
});

test('corrige para a última página quando a página passa do fim', async () => {
  const fetchPage = vi.fn(async (params) =>
    params.page === '5' ? page({ items: [], total: 12, page: 5 }) : page({ total: 12, page: 2 }),
  );
  await mount(fetchPage, {}, '/lista?page=5');
  await flush();

  assert.equal(sent(fetchPage).page, '2');
  assert.equal(list.page, 2);
  assert.equal(list.pages, 2);
});

test('ignora valores inválidos colados no URL', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(
    fetchPage,
    { allowed: { status: ['overdue'], sort: ['reference'], dir: ['asc', 'desc'] } },
    '/lista?page=abc&status=foo&status=overdue&sort=owner&dir=up',
  );

  assert.deepEqual(sent(fetchPage), { page: '1', status: ['overdue'], size: '10' });
  assert.equal(list.page, 1);
  assert.equal(list.params.sort, undefined);
});

test('setSort alterna ascendente → descendente → sem ordenação', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage);

  await act(async () => list.setSort('valid_until'));
  assert.deepEqual([list.params.sort, list.params.dir], ['valid_until', 'asc']);
  await act(async () => list.setSort('valid_until'));
  assert.deepEqual([list.params.sort, list.params.dir], ['valid_until', 'desc']);
  await act(async () => list.setSort('valid_until'));
  assert.deepEqual([list.params.sort, list.params.dir], [undefined, undefined]);
  assert.equal(sent(fetchPage).sort, undefined);
});

test('sem URL, o estado fica local', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage, { inUrl: false, size: 5, fixed: { status: 'due_soon' } });

  await act(async () => list.setPage(2));

  assert.deepEqual(sent(fetchPage), { page: '2', size: '5', status: 'due_soon' });
  assert.equal(router.state.location.search, '');
});

test('reload volta a pedir a mesma página; uma falha fica em error', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage);
  fetchPage.mockRejectedValueOnce(new Error('rede'));

  await act(async () => list.reload());

  assert.equal(fetchPage.mock.calls.length, 2);
  assert.equal(list.error, true);
  await act(async () => list.reload());
  assert.equal(list.error, false);
});

test('ServerPagination mostra o intervalo com o total do servidor', () => {
  const html = renderToString(
    createElement(ServerPagination, { page: 2, pages: 3, size: 10, total: 25, onChange() {} }),
  );
  assert.match(html, /11<!-- -->–<!-- -->20<!-- --> de <!-- -->25/);
  assert.match(html, /aria-label="Página 2" aria-current="page"/);
  assert.equal(
    renderToString(
      createElement(ServerPagination, { page: 1, pages: 1, size: 10, total: 3, onChange() {} }),
    ),
    '',
  );
});

test('SortHeader indica a ordenação com aria-sort', () => {
  const header = (sort, dir) =>
    renderToString(
      createElement(SortHeader, {
        label: 'Validade',
        field: 'valid_until',
        sort,
        dir,
        onSort() {},
      }),
    );
  assert.match(header('valid_until', 'desc'), /aria-sort="descending"/);
  assert.match(header('valid_until', 'asc'), /aria-sort="ascending"/);
  assert.match(header('reference', 'asc'), /aria-sort="none"/);
  assert.match(header(undefined, undefined), /<button[^>]*>.*Validade/);
});

test('valores com formato errado no URL também são ignorados', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(
    fetchPage,
    { allowed: { year: /^\d{4}$/, company: /^\d+$/ } },
    '/lista?year=abc&company=2',
  );

  assert.deepEqual(sent(fetchPage), { company: '2', page: '1', size: '10' });
});

test('uma pesquisa com mais de 100 caracteres segue cortada', async () => {
  const fetchPage = vi.fn(async () => page());
  await mount(fetchPage, {}, `/lista?q=${'a'.repeat(150)}`);

  assert.equal(sent(fetchPage).q, 'a'.repeat(100));
});

test('as colunas de uma tabela ordenável não mudam de largura com outras linhas', async () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  // O jsdom não mede: cada cabeçalho «mede» o comprimento do texto da coluna mais larga.
  const widths = { Referência: 100, Morada: 300 };
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return this.tagName === 'TH' ? (widths[this.textContent.replace(/[▲▼↕]/g, '')] ?? 0) : 0;
    },
  });
  const table = (rows) =>
    createElement(
      DataTable,
      {
        headers: [{ label: 'Referência', field: 'reference' }, 'Morada'],
        sort: { onSort() {} },
      },
      rows.map((r) =>
        createElement('tr', { key: r }, createElement('td', null, r), createElement('td', null, r)),
      ),
    );
  try {
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(table(['a'])));
    const cols = () => [...container.querySelectorAll('col')].map((c) => c.style.width);
    assert.deepEqual(cols(), ['25%', '75%']);

    widths.Referência = 250;
    await act(async () => root.render(table(['uma linha muito mais comprida'])));
    assert.deepEqual(cols(), ['25%', '75%']);
    assert.ok(container.querySelector('table').classList.contains('fixed-columns'));
    assert.equal(container.querySelector('table').style.getPropertyValue('--table-width'), '400px');
  } finally {
    if (descriptor) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', descriptor);
    else delete HTMLElement.prototype.offsetWidth;
  }
});
