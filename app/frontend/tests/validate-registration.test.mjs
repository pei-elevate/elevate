// @vitest-environment jsdom
// Review Elevator Registration: o gestor aprova ou rejeita os registos submetidos pelas empresas
// de manutenção. Monta-se a app num DOM com a API simulada.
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
  vi.unstubAllGlobals();
});

const permit = (id, fields = {}) => ({
  id,
  permit_number: `ALV-${id}/2026`,
  permit_date: '2026-09-01',
  address: `Rua do Alvará ${id}`,
  num_elevators: 1,
  ...fields,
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

/**
 * Simula a API: `GET /registrations` devolve `pending` (ou o código de erro), `GET /permits`
 * devolve `permits`, e a decisão responde com `decision` (o registo decidido ou um código).
 */
function stubApi({ pending = [], permits = [], decision = 200 } = {}) {
  const fetch = vi.fn(async (url, init = {}) => {
    const json = (status, body) => new Response(JSON.stringify(body), { status });
    const answer = (value, ok) => (typeof value === 'number' ? json(value, {}) : json(200, ok));
    const method = init.method ?? 'GET';

    if (method === 'POST' && url.endsWith('/approve'))
      return decision < 300
        ? json(200, registration(1, { internal_reference: '01.05.0100' }))
        : json(decision, { detail: 'x' });
    if (method === 'POST' && url.endsWith('/reject'))
      return decision < 300
        ? json(200, registration(1, { rejected_reason: JSON.parse(init.body).reason }))
        : json(decision, { detail: 'x' });
    if (url === '/api/registrations') return answer(pending, pending);
    if (url === '/api/permits') return answer(permits, permits);

    return json(200, []);
  });
  vi.stubGlobal('fetch', fetch);

  return fetch;
}

const decisions = (fetch) =>
  fetch.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => [url, JSON.parse(init.body)]);

async function mount() {
  const router = createMemoryRouter(createRoutes('gestor'), { initialEntries: ['/validacoes'] });
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(RouterProvider, { router }));
  });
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
const title = () => container.querySelector('#dialog-title').textContent;

function button(label, scope = container.querySelector('main')) {
  const found = [...scope.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  assert.ok(found, `botão «${label}» em falta`);

  return found;
}

async function click(label, scope) {
  await act(async () => button(label, scope).click());
}

/** Escreve num campo como o utilizador, para o React ver a alteração. */
function type(id, value) {
  const field = container.querySelector(`#${id}`);
  const proto = field.tagName === 'SELECT' ? HTMLSelectElement : HTMLTextAreaElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(field, value);
  field.dispatchEvent(
    new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
  );
}

test('mostra os registos por validar e os dados do primeiro', async () => {
  stubApi({ pending: [registration(1, { building: 'Bloco A' }), registration(2)] });
  await mount();

  await until(() => assert.match(main(), /Por validar \(2\)/));
  assert.match(main(), /Rua do Gravito 1 — Bloco A, 3810-000, Aveiro/);
  assert.match(main(), /Proprietário 1 · NIF 900000001/);
});

test('escolher outro registo mostra os dados dele', async () => {
  stubApi({ pending: [registration(1), registration(2)] });
  await mount();
  await until(() => assert.match(main(), /Proprietário 1/));

  const second = container.querySelector('.selection-item:not(.selected)');
  await act(async () => second.click());

  assert.match(main(), /Proprietário 2/);
  assert.equal(second.getAttribute('aria-pressed'), 'true');
});

test('sem registos por validar, diz que estão todos analisados', async () => {
  stubApi();
  await mount();

  await until(() => assert.match(main(), /Todos os registos foram analisados/));
});

test('se a lista não carregar, avisa e deixa tentar de novo', async () => {
  const fetch = stubApi({ pending: 500 });
  await mount();
  await until(() => assert.match(main(), /Não foi possível carregar os registos/));
  const before = fetch.mock.calls.filter(([url]) => url === '/api/registrations').length;

  await click('Tentar novamente');

  await until(() =>
    assert.ok(fetch.mock.calls.filter(([url]) => url === '/api/registrations').length > before),
  );
});

test('rejeitar sem motivo não chega a pedir confirmação', async () => {
  const fetch = stubApi({ pending: [registration(1)] });
  await mount();
  await until(() => assert.match(main(), /Proprietário 1/));

  await click('Rejeitar');

  assert.match(main(), /Indique o motivo da rejeição/);
  assert.equal(container.querySelector('#reason').getAttribute('aria-invalid'), 'true');
  assert.equal(dialog().open, false);
  assert.deepEqual(decisions(fetch), []);
});

test('rejeitar com motivo envia o motivo e mostra-o na confirmação', async () => {
  const fetch = stubApi({ pending: [registration(1)] });
  await mount();
  await until(() => assert.match(main(), /Proprietário 1/));

  type('reason', '  O NIF não corresponde.  ');
  await click('Rejeitar');
  assert.match(dialog().textContent, /Motivo: O NIF não corresponde\./);
  await click('Rejeitar registo', dialog());

  // A rejeição foi gravada: é um sucesso, a verde.
  await until(() => assert.equal(title(), 'Rejeição registada'));
  assert.ok(dialog().classList.contains('success'));
  assert.ok(!dialog().classList.contains('danger'));
  assert.deepEqual(decisions(fetch), [
    ['/api/registrations/1/reject', { reason: 'O NIF não corresponde.' }],
  ]);
  assert.match(dialog().textContent, /Motivo:.*O NIF não corresponde\./);
});

test('aprovar envia o alvará escolhido e mostra a referência atribuída', async () => {
  const fetch = stubApi({
    pending: [registration(1, { permit: permit(5) })],
    permits: [permit(5), permit(6)],
  });
  await mount();
  await until(() => assert.equal(container.querySelectorAll('#association option').length, 3));
  // O alvará sugerido vem escolhido.
  assert.equal(container.querySelector('#association').value, '5');

  type('association', '6');
  await click('Aprovar e atribuir referência');
  await click('Aprovar e atribuir referência', dialog());

  await until(() => assert.equal(title(), 'Registo aprovado'));
  assert.ok(dialog().classList.contains('success'));
  assert.deepEqual(decisions(fetch), [['/api/registrations/1/approve', { permit_id: 6 }]]);
  // Só o título e, por baixo, a referência atribuída.
  const body = [...container.querySelectorAll('#dialog-body > p')].map((p) => p.textContent);
  assert.deepEqual(body, ['Referência interna atribuída: 01.05.0100']);
});

test('aprovar sem alvará envia permit_id nulo', async () => {
  const fetch = stubApi({ pending: [registration(1, { permit: permit(5) })] });
  await mount();
  await until(() => assert.match(main(), /Proprietário 1/));

  type('association', '');
  await click('Aprovar e atribuir referência');
  await click('Aprovar e atribuir referência', dialog());

  await until(() => assert.equal(decisions(fetch).length, 1));
  assert.deepEqual(decisions(fetch)[0], ['/api/registrations/1/approve', { permit_id: null }]);
});

test('se a decisão falhar, explica porquê', async () => {
  stubApi({ pending: [registration(1)], decision: 409 });
  await mount();
  await until(() => assert.match(main(), /Proprietário 1/));

  await click('Aprovar e atribuir referência');
  await click('Aprovar e atribuir referência', dialog());

  await until(() => assert.equal(title(), 'Decisão não guardada'));
  assert.ok(dialog().classList.contains('danger'));
  assert.match(dialog().textContent, /já foi analisado entretanto/);
});
