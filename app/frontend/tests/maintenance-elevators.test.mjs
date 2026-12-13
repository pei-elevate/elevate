// @vitest-environment jsdom
// Os elevadores da empresa de manutenção (ELEV-85): no painel, os cinco que precisam de ação
// rápida; em «Elevadores registados», todos, com filtros e pesquisa.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  // O jsdom não tem estes dois.
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
});

let root;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const elevator = {
  id: 1,
  internal_reference: '01.05.0079',
  dge_number: 'DGE-10079',
  address: 'Rua de Viseu 12',
  postal_code: '3810-000',
  parish: 'Esgueira',
  building: null,
  owner: { name: 'Condomínio Edifício Ria' },
  maintenance_company: { name: 'Elevar, Lda.' },
  inspection_company: { name: 'Inspeave, Lda.' },
  certificate_status: 'overdue',
  valid_until: '2026-06-20',
  latest_request: null,
};

const filters = {
  parishes: ['Esgueira', 'Glória e Vera Cruz'],
  maintenance_companies: [{ id: 1, name: 'Elevar, Lda.' }],
  years: [],
};

/** Simula a API; `elevators` devolve a lista, ou o estado do erro. */
function stubApi(elevators = () => [elevator]) {
  const fetch = vi.fn(async (url) => {
    const { pathname } = new URL(String(url), 'http://x');
    const page = (items) => ({ items, total: items.length, page: 1, size: 10 });
    const value = elevators();
    const routes = {
      '/api/elevators': Array.isArray(value) ? page(value) : value,
      '/api/elevators/counts': { total: 12, by_status: { overdue: 3, due_soon: 4, failed: 1 } },
      '/api/elevators/filters': filters,
      '/api/registrations': [],
      '/api/elevators/1': elevator,
      '/api/elevators/1/inspections': [],
      '/api/elevators/1/notices': [],
    };
    const body = routes[pathname] ?? page([]);
    return typeof body === 'number'
      ? new Response('{}', { status: body })
      : new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function settle() {
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve));
    });
}

async function mount(path) {
  const router = createMemoryRouter(createRoutes('manutencao'), { initialEntries: [path] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  await settle();
  return router;
}

const main = () => document.querySelector('main').textContent;
const find = (label, scope = 'main') =>
  [...document.querySelectorAll(`${scope} button`)].find(
    (b) =>
      b.getAttribute('aria-label') === label || b.textContent.replace('+', '').trim() === label,
  );
const listCalls = (fetch) =>
  fetch.mock.calls
    .map(([url]) => new URL(String(url), 'http://x'))
    .filter((url) => url.pathname === '/api/elevators')
    .map((url) => url.searchParams);
const headers = () =>
  [...document.querySelectorAll('main th')].map((th) => th.textContent.replace('↕', '').trim());
const columns = ['Ref. interna', 'N.º DGE', 'Entidade / morada', 'Válido até', 'Estado', 'Ações'];

async function click(label, scope) {
  const button = find(label, scope);
  assert.ok(button, `botão «${label}» em falta`);
  act(() => button.click());
  await settle();
}

test('o painel pede os cinco elevadores mais urgentes, de qualquer estado', async () => {
  const fetch = stubApi();
  await mount('/painel');

  const [params, ...others] = listCalls(fetch);
  assert.equal(others.length, 0);
  assert.equal(params.get('size'), '5');
  assert.equal(params.get('sort'), 'urgency');
  assert.deepEqual(params.getAll('status'), []);
  assert.equal(document.querySelector('main h2').textContent, 'Elevadores');
  assert.match(main(), /01\.05\.0079/);
  assert.deepEqual(headers(), columns);
  // As métricas contam todos os elevadores, e não só estes.
  assert.match(main(), /Elevadores12/);
});

test('do painel abre-se a lista completa e o registo de um elevador', async () => {
  stubApi();
  const router = await mount('/painel');

  await click('Ver todos os elevadores');
  assert.equal(router.state.location.pathname, '/elevadores');

  await click('Painel geral', 'nav');
  await click('Registar elevador');
  assert.equal(router.state.location.pathname, '/registar');
});

test('da ficha aberta no painel volta-se ao painel', async () => {
  stubApi();
  const router = await mount('/painel');

  await click('Consultar 01.05.0079');
  assert.equal(router.state.location.pathname, '/detalhes/1');
  assert.match(document.querySelector('.breadcrumb').textContent, /Painel geral/);
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/painel');
});

test('sem elevadores, o painel diz que ainda não há nenhum', async () => {
  stubApi(() => []);
  await mount('/painel');

  assert.match(main(), /Ainda não há elevadores registados\./);
  assert.doesNotMatch(main(), /altere os filtros/);
});

test('se a lista do painel falhar, avisa e deixa tentar de novo', async () => {
  let fail = true;
  stubApi(() => (fail ? 500 : [elevator]));
  await mount('/painel');
  assert.match(main(), /Não foi possível carregar os elevadores\./);

  fail = false;
  await click('Tentar de novo');
  assert.match(main(), /01\.05\.0079/);
});

test('a lista completa tem os filtros e a pesquisa do gestor, sem a empresa', async () => {
  const fetch = stubApi();
  const router = await mount('/elevadores');

  assert.equal(document.querySelector('h1').textContent, 'Elevadores registados');
  assert.deepEqual(headers(), columns);
  assert.doesNotMatch(main(), /Inspeave|Empresa de/);
  assert.ok(find('Pesquisar'));
  const selects = [...document.querySelectorAll('label.filter select')];
  assert.equal(selects.length, 2);
  assert.deepEqual(
    [...selects[1].options].map((o) => o.textContent),
    ['Todas', 'Esgueira', 'Glória e Vera Cruz'],
  );

  act(() => {
    selects[1].value = 'Esgueira';
    selects[1].dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
  assert.equal(listCalls(fetch).at(-1).get('parish'), 'Esgueira');
  assert.equal(router.state.location.search, '?parish=Esgueira');

  await click('Limpar filtros');
  assert.equal(router.state.location.search, '');
  // O botão está no topo da página, fora do quadro da lista.
  assert.equal(find('Registar elevador').closest('.panel'), null);
  await click('Registar elevador');
  assert.equal(router.state.location.pathname, '/registar');
  // Cancelar volta a onde se estava.
  await click('Cancelar');
  assert.equal(router.state.location.pathname, '/elevadores');
});

test('um filtro de empresa no endereço não conta para a empresa de manutenção', async () => {
  const fetch = stubApi();
  await mount('/elevadores?company=2');

  assert.equal(listCalls(fetch)[0].get('company'), null);
});
