// @vitest-environment jsdom
// Pedidos em curso (ELEV-87): o proprietário acompanha, numa página própria, os pedidos de
// inspeção por concluir dos seus elevadores, os que mudaram por último à frente.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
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
    scheduled_at: '2026-11-19T10:00:00',
    updated_at: '2026-10-20T09:30:00',
    elevator: {
      id: 7,
      internal_reference: '01.05.0154',
      dge_number: 'DGE-99154',
      address: 'Avenida Lourenço Peixinho 50',
      maintenance_company: { name: 'Elevar, Lda.', phone: null, email: null },
    },
    inspection_company: { name: 'Inspeave, Lda.', phone: null, email: null },
    inspection: null,
    correction_pending: false,
    past_deadline: false,
    ...fields,
  };
}

const ongoing = [
  apiRequest(),
  apiRequest({
    id: 2,
    process_number: '2026/0410',
    type: 'reinspection',
    status: 'awaiting_scheduling',
    scheduled_at: null,
    updated_at: '2026-10-12T08:00:00',
    correction_pending: true,
    past_deadline: true,
  }),
];

/**
 * Responde à lista dos pedidos com `answer` (lista ou código de erro), numa página com `total`;
 * o resto, vazio.
 */
function stubApi(answer, total) {
  const fetch = vi.fn(async (url) => {
    const { pathname } = new URL(String(url), 'http://x');
    if (pathname !== '/api/inspections/requests') return new Response('[]', { status: 200 });
    const value = answer();
    if (typeof value === 'number') return new Response('{}', { status: value });
    const body = { items: value, total: total ?? value.length, page: 1, size: 6 };
    return new Response(JSON.stringify(body), { status: 200 });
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

async function mount(path, role = 'proprietario') {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  await settle();
  return router;
}

const main = () => document.querySelector('main').textContent;

/** Os pedidos da lista (sem os recentes do painel), como URLSearchParams. */
const listCalls = (fetch) =>
  fetch.mock.calls
    .map(([url]) => new URL(String(url), 'http://x'))
    .filter((u) => u.pathname === '/api/inspections/requests')
    .map((u) => u.searchParams);

test('o menu do proprietário leva aos pedidos em curso', async () => {
  stubApi(() => ongoing);
  const router = await mount('/painel');

  const link = [...document.querySelectorAll('nav button')].find(
    (b) => b.textContent.trim() === 'Pedidos em curso',
  );
  assert.ok(link, 'entrada «Pedidos em curso» no menu');
  act(() => link.click());
  await settle();

  assert.equal(router.state.location.pathname, '/pedidos');
  assert.equal(link.getAttribute('aria-current'), 'page');
  assert.equal(document.querySelector('h1').textContent, 'Pedidos em curso');
});

test('pede só os pedidos por concluir, os que mudaram por último primeiro', async () => {
  const fetch = stubApi(() => ongoing);
  await mount('/pedidos');

  const [query] = listCalls(fetch);
  assert.equal(query.get('open'), 'true');
  assert.equal(query.get('sort'), 'updated_at');
  assert.equal(query.get('dir'), 'desc');
  assert.equal(query.get('size'), '6');
  const cards = [...document.querySelectorAll('.request-card')].map((c) => c.textContent);
  assert.equal(cards.length, 2);
  assert.match(cards[0], /Processo n\.º 2026\/0341/);
  assert.match(cards[0], /Atualizado a 20\/10\/2026/);
  assert.match(main(), /2 pedido\(s\) em curso/);
});

test('uma reinspeção mostra as marcas da correção e do prazo', async () => {
  stubApi(() => ongoing);
  await mount('/pedidos');

  const card = [...document.querySelectorAll('.request-card')].find((c) =>
    c.textContent.includes('2026/0410'),
  );
  assert.match(card.textContent, /Correção por confirmar/);
  assert.match(card.textContent, /Fora do prazo/);
});

test('diz que está a carregar enquanto a lista não chega', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
  await mount('/pedidos');

  // O leitor de ecrã ouve o texto; os cartões de exemplo do esqueleto ficam escondidos (ELEV-93).
  const status = document.querySelector('main [role="status"]');
  assert.equal(status.querySelector('.sr-only').textContent, 'A carregar pedidos…');
  assert.equal(status.querySelectorAll('[aria-hidden="true"] .request-card').length, 6);
  assert.equal(document.querySelectorAll('main .request-card').length, 6);
});

test('sem pedidos em curso, diz que não há', async () => {
  stubApi(() => []);
  await mount('/pedidos');

  assert.match(main(), /Não há pedidos de inspeção em curso\./);
  assert.doesNotMatch(main(), /pedido\(s\) em curso/);
});

test('avisa quando os pedidos não carregam e tenta de novo', async () => {
  let fail = true;
  stubApi(() => (fail ? 500 : ongoing));
  await mount('/pedidos');

  assert.match(main(), /Não foi possível carregar os pedidos em curso\./);
  fail = false;
  const retry = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Tentar novamente',
  );
  act(() => retry.click());
  await settle();

  assert.doesNotMatch(main(), /Não foi possível carregar/);
  assert.match(main(), /2026\/0341/);
});

test('a página fica no endereço, e a pesquisa colada à mão é ignorada', async () => {
  const fetch = stubApi(() => ongoing, 8);
  await mount('/pedidos?page=2&q=gravito&status=completed');

  const [query] = listCalls(fetch);
  assert.equal(query.get('page'), '2');
  assert.equal(query.get('q'), null);
  assert.equal(query.get('status'), null);
  assert.equal(query.get('open'), 'true');
});

test('os outros perfis continuam a ver a lista de pedidos em /pedidos', async () => {
  stubApi(() => ongoing);
  await mount('/pedidos', 'gestor');

  assert.equal(document.querySelector('h1').textContent, 'Pedidos de inspeção');
  assert.equal(document.querySelectorAll('.request-card').length, 0);
});
