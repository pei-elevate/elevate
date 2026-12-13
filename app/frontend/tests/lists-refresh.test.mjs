// @vitest-environment jsdom
// Listas da app (registos por validar, alvarás, reprovadas): quando é que são pedidas outra vez.
// Só ao chegar a uma página que as mostra, depois de uma ação, ao voltar ao separador e ao
// trocar de perfil — nunca a cada navegação.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root;
let container;

beforeEach(() => {
  // O jsdom não implementa estes métodos do browser.
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
  };
  window.scrollTo = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  root = undefined;
  delete document.visibilityState;
  vi.unstubAllGlobals();
});

const registration = (id, fields = {}) => ({
  id,
  internal_reference: null,
  registration_status: 'pending_approval',
  rejected_reason: null,
  dge_number: null,
  address: `Rua do Gravito ${id}`,
  postal_code: '3810-000',
  parish: 'Glória e Vera Cruz',
  building: null,
  service_date: '2026-10-01',
  registration_document: null,
  owner: {
    type: 'individual',
    name: `Proprietário ${id}`,
    nif: '900000001',
    email: 'a@ex.pt',
    phone: null,
  },
  maintenance_company: { name: 'Elevar, Lda.' },
  permit: null,
  ...fields,
});

const page = (total = 0) => ({ items: [], total, page: 1, size: 1 });

const permit = (id, fields = {}) => ({
  id,
  permit_number: `2024/${1000 + id}`,
  permit_date: '2024-01-15',
  address: `Avenida do Alvará ${id}`,
  postal_code: '3800-100',
  parish: 'Glória e Vera Cruz',
  owner_name: `Dono ${id}`,
  num_elevators: 1,
  registered: 0,
  pending: 1,
  missing: 0,
  status: 'pending',
  last_alert_at: null,
  alert_allowed_from: null,
  ...fields,
});

/** O contador das reprovadas por corrigir (`countPendingFailed`). */
const failedCountUrl = '/api/inspections/failed?failed_status=action_required&size=1';

/**
 * Simula a API. As listas vêm vazias, exceto o que cada teste indicar. `failRegistrations`
 * conta as respostas 500 a `/registrations` antes de começar a responder a lista;
 * `permitsAfterDecision` substitui os alvarás a partir da primeira decisão (aprovar/rejeitar);
 * `permitsAfterFirst` substitui-os a partir do segundo pedido.
 */
function stubApi({
  registrations = [],
  failed = 0,
  failRegistrations = 0,
  slowFailed,
  permits = [],
  permitsAfterDecision,
  permitsAfterFirst,
} = {}) {
  let failures = failRegistrations;
  let decided = false;
  let permitRequests = 0;
  const fetch = vi.fn(async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

    if (method !== 'GET') {
      decided = true;

      return json(registration(1, { internal_reference: '01.05.0100' }));
    }

    // Contagens e indicadores (objetos, não páginas).
    if (url === '/api/elevators/counts') return json({ total: 0, by_status: {} });
    if (url === '/api/elevators/indicators')
      return json({ pending_validations: 0, urgent_notices: 0, overdue_inspections: 0 });
    if (url.startsWith('/api/elevators/calendar'))
      return json({ inspections: [], certificates: [] });
    if (url === '/api/inspections/requests/counts') return json({ total: 0, by_status: {} });
    if (url === '/api/inspections/assigned/counts') return json({ total: 0, by_status: {} });

    if (url.startsWith('/api/registrations')) {
      if (failures > 0) {
        failures -= 1;

        return json({ detail: 'erro' }, 500);
      }

      return json(registrations);
    }
    if (url.startsWith('/api/permits')) {
      permitRequests += 1;
      if (decided) return json(permitsAfterDecision ?? permits);

      return json(permitRequests > 1 ? (permitsAfterFirst ?? permits) : permits);
    }
    if (url === failedCountUrl) {
      if (slowFailed && init.headers?.['X-User-Id'] === 'seed-maintenance') return slowFailed;

      return json(page(failed));
    }

    // Restantes listas paginadas.
    return json(page(0));
  });
  vi.stubGlobal('fetch', fetch);

  return fetch;
}

/** Pedidos GET cujo URL começa por `/api` + `path`. */
const calls = (fetch, path) =>
  fetch.mock.calls.filter(
    ([url, init = {}]) => (init.method ?? 'GET') === 'GET' && url.startsWith(`/api${path}`),
  ).length;

const failedCalls = (fetch) =>
  fetch.mock.calls.filter(
    ([url, init = {}]) => (init.method ?? 'GET') === 'GET' && url === failedCountUrl,
  ).length;

async function mount(role = 'gestor', path = '/painel') {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(RouterProvider, { router }));
  });

  return router;
}

/** Espera até `check` deixar de falhar (as respostas da API são assíncronas). */
async function until(check, timeout = 2000) {
  const start = Date.now();

  for (;;) {
    try {
      return check();
    } catch (error) {
      if (Date.now() - start > timeout) throw error;
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    }
  }
}

const main = () => container.querySelector('main').textContent;
const dialog = () => container.querySelector('dialog');

function button(label, scope = container) {
  const found = [...scope.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  assert.ok(found, `botão «${label}» em falta`);

  return found;
}

/** O botão do menu lateral, como o utilizador lá clica. */
const nav = (label) => button(label, container.querySelector('nav'));

async function click(target) {
  await act(async () => target.click());
}

test('navegar entre páginas não volta a pedir os registos, os alvarás e as reprovadas', async () => {
  const fetch = stubApi();
  await mount('gestor', '/painel');
  await until(() => assert.equal(calls(fetch, '/registrations'), 1));
  await until(() => assert.equal(calls(fetch, '/permits'), 1));
  await until(() => assert.equal(failedCalls(fetch), 1));

  await click(nav('Elevadores registados'));
  await click(nav('Pedidos de inspeção'));
  await click(nav('Painel geral'));

  assert.equal(calls(fetch, '/registrations'), 1);
  assert.equal(calls(fetch, '/permits'), 1);
  assert.equal(failedCalls(fetch), 1);
});

test('abrir a página que mostra a lista volta a pedi-la', async () => {
  const fetch = stubApi({ failed: 3 });
  await mount('gestor', '/painel');
  await until(() => assert.equal(failedCalls(fetch), 1));
  await until(() => assert.equal(calls(fetch, '/registrations'), 1));
  await until(() => assert.equal(calls(fetch, '/permits'), 1));

  await click(nav('Inspeções reprovadas'));
  await until(() => assert.equal(failedCalls(fetch), 2));

  // «Elevadores não registados» mostra as duas listas do estado (registos e alvarás).
  await click(nav('Elevadores não registados'));
  await until(() => assert.equal(calls(fetch, '/registrations'), 2));
  await until(() => assert.equal(calls(fetch, '/permits'), 2));
});

test('mudar a pesquisa ou a página dentro da lista não volta a pedir os contadores', async () => {
  const fetch = stubApi({ failed: 3 });
  const router = await mount('gestor', '/reprovadas');
  await until(() => assert.equal(failedCalls(fetch), 1));

  await act(async () => router.navigate('/reprovadas?page=2', { state: { role: 'gestor' } }));

  assert.equal(failedCalls(fetch), 1);
});

test('voltar ao separador volta a pedir as listas', async () => {
  const fetch = stubApi();
  let visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  await mount('gestor', '/painel');
  await until(() => assert.equal(calls(fetch, '/registrations'), 1));
  await until(() => assert.equal(calls(fetch, '/permits'), 1));
  await until(() => assert.equal(failedCalls(fetch), 1));

  // Ficar oculto não pede nada.
  visibility = 'hidden';
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(calls(fetch, '/registrations'), 1);
  assert.equal(calls(fetch, '/permits'), 1);
  assert.equal(failedCalls(fetch), 1);

  visibility = 'visible';
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await until(() => assert.equal(calls(fetch, '/registrations'), 2));
  await until(() => assert.equal(calls(fetch, '/permits'), 2));
  await until(() => assert.equal(failedCalls(fetch), 2));
});

test('depois de uma ação a lista é pedida outra vez', async () => {
  const fetch = stubApi({ registrations: [registration(1)] });
  await mount('gestor', '/validacoes');
  await until(() => assert.match(main(), /Proprietário 1/));
  const before = calls(fetch, '/registrations');

  await click(button('Aprovar e atribuir referência', container.querySelector('main')));
  await click(button('Aprovar e atribuir referência', dialog()));

  await until(() => assert.ok(calls(fetch, '/registrations') > before));
});

test('trocar de perfil pede as listas do novo perfil', async () => {
  let release;
  const slowFailed = new Promise((resolve) => {
    release = () => resolve(new Response(JSON.stringify(page(2)), { status: 200 }));
  });
  const fetch = stubApi({ failed: 7, slowFailed });
  await mount('gestor', '/painel');
  await until(() => assert.equal(failedCalls(fetch), 1));
  assert.match(nav('Inspeções reprovadas').textContent, /7/);

  const select = container.querySelector('#profile');
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(
    select,
    'manutencao',
  );
  await act(async () => select.dispatchEvent(new Event('change', { bubbles: true })));

  await until(() =>
    assert.equal(calls(fetch, '/registrations?status=pending_approval&status=rejected'), 1),
  );
  // Antes de chegar a resposta da manutenção, o contador do gestor não aparece.
  assert.doesNotMatch(nav('Inspeções reprovadas').textContent, /7/);

  await act(async () => release());
  await until(() => assert.match(nav('Inspeções reprovadas').textContent, /2/));
});

test('depois de um erro, abrir a página volta a tentar', async () => {
  const fetch = stubApi({ failRegistrations: 1 });
  await mount('gestor', '/validacoes');
  await until(() => assert.match(main(), /Não foi possível carregar os registos/));
  assert.equal(calls(fetch, '/registrations'), 1);

  await click(nav('Painel geral'));
  await click(nav('Validar registo'));

  await until(() => assert.equal(calls(fetch, '/registrations'), 2));
  await until(() => assert.doesNotMatch(main(), /Não foi possível carregar os registos/));
});

test('aprovar um registo volta a pedir os alvarás', async () => {
  // O alvará 2 fica registado com a decisão: o gestor só vê os que faltam registar.
  const fetch = stubApi({
    registrations: [registration(1)],
    permits: [permit(1), permit(2)],
    permitsAfterDecision: [
      permit(1),
      permit(2, { status: 'registered', registered: 1, pending: 0 }),
    ],
  });
  await mount('gestor', '/validacoes');
  await until(() => assert.match(main(), /Proprietário 1/));

  await click(button('Aprovar e atribuir referência', container.querySelector('main')));
  await click(button('Aprovar e atribuir referência', dialog()));

  // A decisão muda o estado dos alvarás: têm de ser pedidos outra vez, antes de sair do ecrã.
  await until(() => {
    const decision = fetch.mock.calls.findIndex(
      ([, init = {}]) => (init.method ?? 'GET') !== 'GET',
    );
    assert.ok(decision >= 0, 'a decisão não foi enviada');
    assert.ok(
      fetch.mock.calls.some(
        ([url, init = {}], index) =>
          index > decision && (init.method ?? 'GET') === 'GET' && url.startsWith('/api/permits'),
      ),
      'os alvarás não voltaram a ser pedidos depois da decisão',
    );
  });

  await click(nav('Elevadores não registados'));
  await until(() => assert.ok(main().includes(permit(1).address)));
  await until(() =>
    assert.ok(
      !main().includes(permit(2).address),
      'a página ainda mostra o alvará que já ficou registado',
    ),
  );
});

test('chegar a Validar registo atualiza o contador dos alvarás do menu', async () => {
  // A página de validação aprova registos: os alvarás que faltam registar podem mudar lá.
  const fetch = stubApi({
    permits: [permit(1)],
    permitsAfterFirst: [],
  });
  await mount('gestor', '/painel');
  const item = nav('Elevadores não registados');
  await until(() => assert.equal(item.querySelector('.nav-count')?.textContent, '1'));

  await click(nav('Validar registo'));

  await until(() => assert.equal(item.querySelectorAll('.nav-count').length, 0));
  assert.ok(calls(fetch, '/permits') > 1);
});

test('voltar ao separador também atualiza as listas da manutenção', async () => {
  const fetch = stubApi();
  const submitted = '/registrations?status=pending_approval&status=rejected';
  let visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  await mount('manutencao', '/elevadores');
  await until(() => assert.equal(calls(fetch, submitted), 1));
  await until(() => assert.equal(failedCalls(fetch), 1));

  // Ficar oculto não pede nada.
  visibility = 'hidden';
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(calls(fetch, submitted), 1);
  assert.equal(failedCalls(fetch), 1);

  visibility = 'visible';
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await until(() => assert.equal(calls(fetch, submitted), 2));
  await until(() => assert.equal(failedCalls(fetch), 2));
});
