// @vitest-environment jsdom
// Check Request / Inspection Status (ELEV-55): a empresa de manutenção e o gestor acompanham os
// pedidos de inspeção vindos da API. Monta-se a app num DOM e simula-se o fetch, porque o
// renderToString dos outros testes não corre efeitos.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';
import {
  listRecentRequests,
  listRequests,
  loadRecentRequests,
  toTrackedRequest,
} from '@/features/inspections/api';

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
  // O jsdom não tem estes dois.
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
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

function apiRequest(fields = {}) {
  return {
    id: 1,
    process_number: '2026/0341',
    type: 'periodic',
    equipment_type: 'elevator',
    status: 'scheduled',
    submitted_at: '2026-10-02T09:15:00',
    updated_at: '2026-10-02T09:15:00',
    scheduled_at: '2026-11-19T10:00:00',
    elevator: {
      id: 7,
      internal_reference: '01.05.0154',
      dge_number: 'DGE-99154',
      address: 'Avenida Lourenço Peixinho 50',
      maintenance_company: { name: 'Elevar, Lda.', phone: null, email: null },
    },
    inspection_company: { name: 'Inspeção Centro, S.A.', phone: null, email: null },
    inspection: null,
    ...fields,
  };
}

const requests = [
  apiRequest({
    id: 2,
    process_number: '2026/0388',
    status: 'awaiting_scheduling',
    scheduled_at: null,
    elevator: { ...apiRequest().elevator, address: 'Rua do Gravito 18' },
  }),
  apiRequest(),
];

/** Página da API com os itens dados. */
const pageOf = (items) => ({ items, total: items.length, page: 1, size: 10 });

/** Contagens por estado de uma lista de pedidos da API. */
function countsOf(items) {
  const by_status = { awaiting_scheduling: 0, scheduled: 0, completed: 0 };
  for (const r of items) by_status[r.status] += 1;
  return { total: items.length, by_status };
}

/** Filtra como o servidor: os estados pedidos e, com open=true, sem os concluídos. */
function filtered(items, query, field = 'status') {
  const statuses = query.getAll('status');
  return items.filter(
    (r) =>
      (!statuses.length || statuses.includes(r[field])) &&
      (query.get('open') !== 'true' || r.status !== 'completed'),
  );
}

// O gestor pede cinco; o proprietário, seis, pela última alteração (ELEV-87); os outros, pela
// chegada.
const isRecent = (query) =>
  ['submitted_at', 'updated_at'].includes(query.get('sort')) &&
  ['5', '6'].includes(query.get('size'));

/**
 * Responde aos pedidos de inspeção com `answer` (lista ou código de erro), aos elevadores com
 * `elevators` e aos recentes do painel com `recent`, filtrando como o servidor; o resto, vazio.
 */
function stubApi(answer, elevators = () => [], recent = () => []) {
  const fetch = vi.fn(async (url) => {
    const { pathname, searchParams: query } = new URL(String(url), 'http://x');
    const lists = {
      '/api/inspections/requests': () => {
        const value = isRecent(query) ? recent() : answer();
        return Array.isArray(value) && !isRecent(query) ? pageOf(filtered(value, query)) : value;
      },
      '/api/inspections/requests/counts': () => {
        const value = answer();
        return Array.isArray(value) ? countsOf(filtered(value, query)) : value;
      },
      '/api/elevators/calendar': () => ({ inspections: [], certificates: [] }),
      '/api/elevators': () => {
        const value = elevators();
        return Array.isArray(value) ? pageOf(filtered(value, query, 'certificate_status')) : value;
      },
    };
    let value = pathname in lists ? lists[pathname]() : [];
    if (isRecent(query) && Array.isArray(value)) value = pageOf(value);
    return typeof value === 'number'
      ? new Response('{}', { status: value })
      : new Response(JSON.stringify(value), { status: 200 });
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

async function mount(role, path) {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  await settle();
  return router;
}

const main = () => document.querySelector('main').textContent;

test('os pedidos são pedidos em nome do perfil', async () => {
  const fetch = stubApi(() => []);

  await listRequests('manutencao', { open: 'true' });

  const [url, init] = fetch.mock.calls[0];
  assert.equal(url, '/api/inspections/requests?open=true');
  assert.equal(init.headers['X-User-Id'], 'seed-maintenance');
});

test('um pedido acompanhado traz a empresa de inspeção e o id do elevador', () => {
  const request = toTrackedRequest(apiRequest());

  assert.equal(request.status, 'Agendado');
  assert.equal(request.address, 'Avenida Lourenço Peixinho 50');
  assert.equal(request.inspectionCompany, 'Inspeção Centro, S.A.');
  assert.equal(request.elevatorKey, 7);
  assert.equal(request.dge, 'DGE-99154');
});

test('a empresa de manutenção vê os pedidos da API e as visitas agendadas', async () => {
  const fetch = stubApi(() => requests);
  await mount('manutencao', '/inspecoes');

  // A lista pede os que ainda não estão concluídos; as visitas, os agendados; os prazos, os que vão vencer.
  const urls = fetch.mock.calls.map(([url]) => String(url));
  assert.ok(urls.includes('/api/inspections/requests?open=true&page=1&size=10'));
  assert.ok(urls.includes('/api/inspections/requests?page=1&size=5&status=scheduled'));
  assert.ok(urls.includes('/api/elevators?page=1&size=5&status=due_soon'));

  // A tabela mostra a data da inspeção: «—» enquanto não está marcada.
  const table = document.querySelector('main table');
  const column = [...table.querySelectorAll('th')].findIndex((th) =>
    th.textContent.startsWith('Data da inspeção'),
  );
  const dates = [...table.querySelectorAll('tbody tr')].map((tr) => [
    tr.querySelector('strong').textContent,
    tr.children[column]?.textContent,
  ]);
  assert.deepEqual(dates, [
    ['2026/0388', '—'],
    ['2026/0341', '19/11/202610:00'],
  ]);
  assert.match(main(), /Rua do Gravito 18/);
  // O n.º DGE vem da API, não dos dados de exemplo.
  assert.match(main(), /DGE-99154/);
  // O agendado aparece nas visitas, com a morada e a empresa de inspeção que o trata.
  assert.match(main(), /Avenida Lourenço Peixinho 50 · 10:00/);
  assert.match(main(), /Inspeção Centro, S\.A\./);
  // Já não mostra os dados de exemplo.
  assert.doesNotMatch(main(), /2026\/0377/);
});

test('o gestor vê o aviso de erro e pode tentar de novo', async () => {
  let fail = true;
  stubApi(() => (fail ? 500 : requests));
  await mount('gestor', '/pedidos');

  assert.match(main(), /Não foi possível carregar os pedidos de inspeção\./);
  assert.doesNotMatch(main(), /A carregar pedidos/);

  fail = false;
  const retry = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Tentar novamente',
  );
  act(() => retry.click());
  await settle();

  assert.doesNotMatch(main(), /Não foi possível carregar/);
  assert.match(main(), /2026\/0388/);
  assert.match(main(), /2026\/0341/);
});

/** Pedidos de `/inspections/requests` (sem os recentes), como URLSearchParams. */
const requestCalls = (fetch) =>
  fetch.mock.calls
    .map(([url]) => new URL(String(url), 'http://x'))
    .filter((u) => u.pathname === '/api/inspections/requests' && !isRecent(u.searchParams))
    .map((u) => u.searchParams);

async function press(label) {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === label,
  );
  assert.ok(button, `botão «${label}» em falta`);
  act(() => button.click());
  await settle();
}

test('o gestor pede só os pedidos em aberto, e o separador escreve o estado', async () => {
  const fetch = stubApi(() => requests);
  const router = await mount('gestor', '/pedidos');

  assert.equal(requestCalls(fetch).at(-1).get('open'), 'true');
  assert.equal(requestCalls(fetch).at(-1).get('status'), null);

  await press('Por agendar');
  assert.equal(router.state.location.search, '?status=awaiting_scheduling');
  const last = requestCalls(fetch).at(-1);
  assert.equal(last.get('open'), 'true');
  assert.equal(last.get('status'), 'awaiting_scheduling');
  assert.match(main(), /2026\/0388/);
  assert.doesNotMatch(main(), /2026\/0341/);
});

test('o gestor ordena pela data da inspeção', async () => {
  const fetch = stubApi(() => requests);
  await mount('gestor', '/pedidos');

  await press('Data da inspeção');
  assert.equal(requestCalls(fetch).at(-1).get('sort'), 'scheduled_at');
  assert.equal(requestCalls(fetch).at(-1).get('dir'), 'asc');
  await press('Data da inspeção');
  assert.equal(requestCalls(fetch).at(-1).get('dir'), 'desc');
});

test('a referência num pedido abre a ficha pelo id que vem com o pedido', async () => {
  stubApi(() => requests);
  const router = await mount('gestor', '/pedidos');

  const link = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === '01.05.0154',
  );
  act(() => link.click());
  await settle();

  assert.equal(router.state.location.pathname, '/historico/7');
});

function apiElevator(fields = {}) {
  return {
    id: 3,
    internal_reference: '01.05.0203',
    dge_number: null,
    address: 'Rua João Mendonça 5',
    postal_code: '3810-000',
    parish: 'Glória e Vera Cruz',
    building: null,
    owner: { name: 'Condomínio Mendonça 5' },
    maintenance_company: { name: 'Ascende, Lda.' },
    inspection_company: { name: 'Inspeção Centro, S.A.' },
    certificate_status: 'due_soon',
    valid_until: '2026-12-12',
    latest_request: null,
    ...fields,
  };
}

test('os prazos próximos são os elevadores da empresa com o certificado a vencer', async () => {
  stubApi(
    () => requests,
    () => [
      apiElevator(),
      apiElevator({ id: 4, internal_reference: '01.05.0300', certificate_status: 'valid' }),
    ],
  );
  await mount('manutencao', '/inspecoes');

  assert.match(main(), /01\.05\.0203/);
  assert.match(main(), /Rua João Mendonça 5/);
  assert.doesNotMatch(main(), /01\.05\.0300/);
  assert.doesNotMatch(main(), /A carregar/);
});

test('os painéis da manutenção dizem que estão a carregar', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
  await mount('manutencao', '/inspecoes');

  assert.match(main(), /A carregar prazos…/);
  assert.match(main(), /A carregar visitas…/);
});

test('os prazos avisam quando os elevadores não carregam', async () => {
  stubApi(
    () => requests,
    () => 500,
  );
  await mount('manutencao', '/inspecoes');

  assert.match(main(), /Não foi possível carregar os prazos\./);
});

// O painel de cada perfil (ELEV-55): o estado, a data marcada e o resultado quando existe.
const recent = [
  ...requests,
  apiRequest({
    id: 3,
    process_number: '2025/0118',
    status: 'completed',
    submitted_at: '2025-01-14T09:00:00',
    updated_at: '2025-01-14T09:00:00',
    scheduled_at: '2025-03-03T10:00:00',
    inspection: { performed_date: '2025-03-03', result: 'failed' },
  }),
];

test('o painel pede os pedidos mais recentes, com os concluídos', async () => {
  const fetch = stubApi(() => []);

  await listRecentRequests('proprietario');

  const [url, init] = fetch.mock.calls[0];
  assert.equal(url, '/api/inspections/requests?dir=desc&size=6&sort=updated_at');
  assert.equal(init.headers['X-User-Id'], 'seed-owner');
});

test('a carga dos recentes entrega-os já convertidos', async () => {
  stubApi(
    () => [],
    () => [],
    () => recent,
  );
  const onLoad = vi.fn();

  loadRecentRequests('gestor', onLoad, vi.fn());

  await vi.waitFor(() => assert.equal(onLoad.mock.calls.length, 1));
  assert.equal(onLoad.mock.calls[0][0][2].result, 'Reprovada');
});

test('o proprietário vê no painel só os dois pedidos mais recentes, com o estado e a data', async () => {
  stubApi(
    () => [],
    () => [],
    () => recent,
  );
  await mount('proprietario', '/painel');

  assert.match(main(), /Processo n\.º 2026\/0388/);
  assert.match(main(), /A aguardar agendamento/);
  // Agendado: quando é a inspeção.
  assert.match(main(), /19\/11\/2026, 10:00/);
  // O terceiro, mais antigo, já não aparece nos cartões.
  assert.doesNotMatch(main(), /Processo n\.º 2025\/0118/);
});

test('um pedido concluído entre os dois mais recentes mostra o resultado', async () => {
  stubApi(
    () => [],
    () => [],
    () => [recent[2], recent[0]],
  );
  await mount('proprietario', '/painel');

  assert.match(main(), /Processo n\.º 2025\/0118/);
  assert.match(main(), /Reprovada/);
});

test('o proprietário sem pedidos vê a indicação no painel', async () => {
  stubApi(() => []);
  await mount('proprietario', '/painel');

  assert.match(main(), /Ainda não há pedidos de inspeção\./);
});

test('o gestor vê no painel os pedidos recentes por concluir e pode abrir a lista', async () => {
  stubApi(
    () => [],
    () => [],
    () => requests,
  );
  const router = await mount('gestor', '/painel');

  assert.match(main(), /2026\/0388/);
  assert.match(main(), /Agendado/);
  assert.match(main(), /10:00/);
  assert.doesNotMatch(main(), /Concluído/);

  const link = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Ver todos os pedidos',
  );
  act(() => link.click());
  await settle();
  assert.equal(router.state.location.pathname, '/pedidos');
});

test('o painel da empresa de manutenção não mostra nem pede os pedidos de inspeção (ELEV-85)', async () => {
  const fetch = stubApi(
    () => [],
    () => [],
    () => recent,
  );
  await mount('manutencao', '/painel');

  const titles = [...document.querySelectorAll('main h2')].map((h) => h.textContent);
  assert.ok(titles.includes('Elevadores'));
  assert.ok(!titles.includes('Pedidos de inspeção'));
  assert.doesNotMatch(main(), /2025\/0118/);
  assert.ok(!fetch.mock.calls.some(([url]) => String(url).startsWith('/api/inspections/requests')));
});

test('o painel avisa quando os pedidos não carregam e tenta de novo', async () => {
  let fail = true;
  stubApi(
    () => [],
    () => [],
    () => (fail ? 500 : recent),
  );
  await mount('gestor', '/painel');

  assert.match(main(), /Não foi possível carregar os pedidos de inspeção\./);
  fail = false;
  const retry = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Tentar novamente',
  );
  act(() => retry.click());
  await settle();
  assert.match(main(), /2026\/0388/);
});

// ELEV-76: a reinspeção pedida antes da correção, ou depois do prazo, vem marcada.
const marked = apiRequest({
  id: 9,
  process_number: '2026/0410',
  type: 'reinspection',
  status: 'awaiting_scheduling',
  scheduled_at: null,
  correction_pending: true,
  past_deadline: true,
});

test('um pedido acompanhado traz as marcas da reinspeção', () => {
  const r = toTrackedRequest(marked);

  assert.equal(r.correctionPending, true);
  assert.equal(r.pastDeadline, true);
  assert.equal(toTrackedRequest(apiRequest()).correctionPending, false);
});

test('o gestor vê as marcas da reinspeção na lista de pedidos', async () => {
  stubApi(() => [marked, apiRequest()]);
  await mount('gestor', '/pedidos');

  const rows = [...document.querySelectorAll('main tbody tr')].map((tr) => tr.textContent);
  const reinspection = rows.find((t) => t.includes('2026/0410'));
  assert.match(reinspection, /Correção por confirmar/);
  assert.match(reinspection, /Fora do prazo/);
  const periodic = rows.find((t) => t.includes('2026/0341'));
  assert.doesNotMatch(periodic, /Correção por confirmar|Fora do prazo/);
});

test('o proprietário vê as marcas no cartão do pedido, no painel', async () => {
  stubApi(
    () => [],
    () => [],
    () => [marked],
  );
  await mount('proprietario', '/painel');

  assert.match(main(), /Correção por confirmar/);
  assert.match(main(), /Fora do prazo/);
});
