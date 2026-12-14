// @vitest-environment jsdom
// Submit Inspection Results (ELEV-56): a empresa de inspeção submete o resultado e o PDF de um
// pedido agendado, pela API. Monta-se a app num DOM e simula-se o fetch, como em
// schedule.test.mjs.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';
import { assignedResponse } from './fake-assigned.mjs';
import { resultError, submitResult } from '@/features/inspections/api';
import { ApiError } from '@/shared/api/client';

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
    id: 3,
    process_number: '2026/0341',
    type: 'periodic',
    equipment_type: 'elevator',
    status: 'scheduled',
    submitted_at: '2026-10-02T00:00:00',
    updated_at: '2026-10-02T00:00:00',
    scheduled_at: '2026-11-19T10:00:00',
    elevator: {
      internal_reference: '01.05.0154',
      dge_number: 'DGE-10154',
      address: 'Av. Dr. Lourenço Peixinho 85',
      maintenance_company: { name: 'Elevar, Lda.', phone: null, email: null },
    },
    inspection: null,
    ...fields,
  };
}

const assigned = [
  apiRequest(),
  apiRequest({ id: 5, process_number: '2026/0377', status: 'awaiting_scheduling' }),
];

/**
 * Responde aos atribuídos com `answer()`, ao envio do resultado com `submitted()` e às regras do
 * município com `days` dias para pedir a reinspeção.
 */
function stubApi(answer = () => assigned, submitted = () => 200, days = 30) {
  const fetch = vi.fn(async (url, init = {}) => {
    const json = (status, body) => new Response(JSON.stringify(body), { status });

    if (init.method === 'POST' && /\/result$/.test(String(url))) {
      const status = submitted();
      return status < 300 ? json(status, apiRequest({ status: 'completed' })) : json(status, {});
    }
    if (String(url) === '/api/inspections/settings')
      return json(200, { reinspection_request_days: days });
    return assignedResponse(url, answer) ?? json(200, []);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const posts = (fetch) => fetch.mock.calls.filter(([, init]) => init?.method === 'POST');

async function settle() {
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve));
    });
}

async function mount(path) {
  const router = createMemoryRouter(createRoutes('inspecao'), { initialEntries: [path] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  await settle();
  return router;
}

const main = () => document.querySelector('main').textContent;
const dialogTitle = () => document.querySelector('#dialog-title').textContent;
const dialogBody = () => document.querySelector('#dialog-body').textContent;

/** Fecha a janela aberta com o botão de texto exato `label`. */
async function closeWith(label) {
  await act(async () =>
    [...document.querySelectorAll('dialog button')].find((b) => b.textContent === label).click(),
  );
}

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

/** Muda um campo como o utilizador, para o React ver a alteração. */
function set(name, value) {
  const element = document.querySelector(`[name="${name}"]`);
  const prototype = Object.getPrototypeOf(element);
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(
    new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
  );
}

const pdf = () => new File(['%PDF-1.4\n%%EOF\n'], 'relatorio.pdf', { type: 'application/pdf' });

function attach(file) {
  const input = document.querySelector('#document');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function fill(fields, file = pdf()) {
  await act(async () => {
    for (const [name, value] of Object.entries(fields)) set(name, value);
    if (file) attach(file);
  });
}

async function send() {
  await act(async () => {
    document.querySelector('main form').requestSubmit();
  });
}

test('submeter envia os dados e o PDF ao pedido certo, em nome da empresa de inspeção', async () => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(apiRequest()), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  const report = pdf();

  await submitResult(
    'inspecao',
    7,
    { result: 'Aprovada', performed: '2026-11-19', validUntil: '2028-11-19' },
    report,
  );

  const [url, init] = fetch.mock.calls[0];
  assert.equal(url, '/api/inspections/requests/7/result');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['X-User-Id'], 'seed-inspection');
  // O browser escolhe o Content-Type (multipart, com a fronteira) quando o corpo é FormData.
  assert.equal(init.headers['Content-Type'], undefined);
  assert.ok(init.body instanceof FormData);
  assert.equal(init.body.get('result'), 'approved');
  assert.equal(init.body.get('performed_date'), '2026-11-19');
  assert.equal(init.body.get('valid_until'), '2028-11-19');
  assert.equal(init.body.get('correction_deadline'), null);
  assert.equal(init.body.get('report').name, 'relatorio.pdf');
});

test('os erros do resultado têm mensagens em português', () => {
  assert.equal(
    resultError(new ApiError(409, 'x')),
    'Este pedido já não está agendado: pode já ter resultado. Atualize a lista.',
  );
  assert.equal(
    resultError(new ApiError(422, 'x')),
    'Verifique os dados do resultado e o PDF (até 10 MB).',
  );
  assert.equal(
    resultError(new ApiError(500, 'x')),
    'Não foi possível submeter o resultado. Tente novamente.',
  );
  assert.equal(
    resultError(new TypeError('Failed to fetch')),
    'Não foi possível submeter o resultado. Tente novamente.',
  );
});

test('enquanto a lista carrega, o formulário avisa', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
  await mount('/resultado/3');

  assert.match(main(), /A carregar pedido/);
  assert.equal(document.querySelector('main form'), null);
});

test('o formulário abre um pedido agendado vindo da API', async () => {
  stubApi();
  await mount('/resultado/3');

  assert.match(main(), /Submeter resultado da inspeção/);
  assert.match(main(), /Av\. Dr\. Lourenço Peixinho 85/);
  assert.match(main(), /Agendada para19\/11\/2026 · 10:00/);
});

test('uma inspeção aprovada é gravada na API e volta às atribuídas', async () => {
  let list = assigned;
  const fetch = stubApi(() => list);
  const router = await mount('/resultado/3');

  list = [apiRequest({ status: 'completed' }), assigned[1]];
  await fill({ performed: '19/11/2026', validUntil: '19/11/2028' });
  await send();

  await until(() => assert.equal(dialogTitle(), 'Resultado submetido'));
  assert.match(dialogBody(), /O relatório fica no histórico do elevador/);
  assert.equal(router.state.location.pathname, '/resultado/3');
  await closeWith('Fechar');
  await until(() => assert.equal(router.state.location.pathname, '/atribuidas'));
  const [[url, init]] = posts(fetch);
  assert.equal(url, '/api/inspections/requests/3/result');
  assert.equal(init.body.get('result'), 'approved');
  assert.equal(init.body.get('performed_date'), '2026-11-19');
  assert.equal(init.body.get('valid_until'), '2028-11-19');
  // A lista volta a ser pedida, com o pedido já concluído.
  assert.ok(fetch.mock.calls.some(([u]) => String(u).startsWith('/api/inspections/assigned?')));
});

test('uma inspeção reprovada envia as não conformidades, e o prazo fica para o backend', async () => {
  const fetch = stubApi();
  await mount('/resultado/3');

  await fill({ result: 'Reprovada' }, null);
  await fill({
    performed: '19/11/2026',
    nonconformities: 'Porta de patamar sem encravamento.',
  });
  await send();

  await until(() => assert.equal(posts(fetch).length, 1));
  const body = posts(fetch)[0][1].body;
  assert.equal(body.get('result'), 'failed');
  assert.equal(body.get('correction_deadline'), null);
  assert.equal(body.get('nonconformities'), 'Porta de patamar sem encravamento.');
  assert.equal(body.get('valid_until'), null);
});

test('numa reprovação, o prazo de correção não se escreve: mostra-se a data calculada', async () => {
  stubApi();
  await mount('/resultado/3');

  await fill({ result: 'Reprovada' }, null);
  await fill({ performed: '19/11/2026' }, null);

  assert.equal(document.querySelector('[name="deadline"]'), null);
  await until(() =>
    assert.match(
      main(),
      /A Elevar, Lda\. terá de corrigir as não conformidades até ao dia 19\/12\/2026\./,
    ),
  );
  // A data vai a negrito.
  assert.equal(document.querySelector('main strong')?.textContent, '19/12/2026');
});

test('o prazo segue os dias que o município definiu', async () => {
  stubApi(undefined, undefined, 45);
  await mount('/resultado/3');

  await fill({ result: 'Reprovada' }, null);
  await fill({ performed: '19/11/2026' }, null);

  await until(() => assert.match(main(), /até ao dia 03\/01\/2027\./));
});

test('um 409 deixa o formulário aberto com a mensagem', async () => {
  const fetch = stubApi(
    () => assigned,
    () => 409,
  );
  const router = await mount('/resultado/3');

  await fill({ performed: '19/11/2026', validUntil: '19/11/2028' });
  await send();

  await until(() =>
    assert.match(
      document.querySelector('[role="alert"]')?.textContent ?? '',
      /Este pedido já não está agendado/,
    ),
  );
  assert.equal(posts(fetch).length, 1);
  assert.equal(router.state.location.pathname, '/resultado/3');
});

test('sem PDF o resultado não chega à API', async () => {
  const fetch = stubApi();
  await mount('/resultado/3');

  await fill({ performed: '19/11/2026', validUntil: '19/11/2028' }, null);
  await send();

  assert.match(main(), /Anexe o relatório ou certificado em PDF/);
  assert.equal(posts(fetch).length, 0);
});

test('um pedido por agendar não abre o formulário', async () => {
  stubApi();
  await mount('/resultado/5');

  assert.match(main(), /Ação indisponível/);
  assert.equal(document.querySelector('main form'), null);
});

test('apagar ou escrever a data de realização aos poucos não rebenta o formulário', async () => {
  stubApi();
  await mount('/resultado/3');

  for (const partial of ['', '1', '19/1', '19/11/2']) {
    await act(async () => set('performed', partial));
    assert.match(main(), /Submeter resultado da inspeção/, partial);
  }
  // Enquanto a data não está completa, a validade conta a partir de hoje.
  assert.match(main(), /Certificado válido até/);
});

test('um ficheiro .pdf que não é PDF dá erro no campo e não chega à API', async () => {
  const fetch = stubApi();
  await mount('/resultado/3');

  // A extensão e o tipo dizem PDF, mas o conteúdo não começa por %PDF.
  await fill(
    { performed: '19/11/2026', validUntil: '19/11/2028' },
    new File(['isto nao e um pdf\n'], 'nao-e-pdf.pdf', { type: 'application/pdf' }),
  );

  await until(() =>
    assert.match(
      document.querySelector('#document-error')?.textContent ?? '',
      /O ficheiro «nao-e-pdf\.pdf» não é um PDF\./,
    ),
  );
  assert.match(main(), /Nenhum ficheiro selecionado/);
  await send();
  assert.equal(posts(fetch).length, 0);
});

/**
 * A forma de um formulário: os títulos dos painéis, os dados do pedido, os rótulos e as notas dos
 * campos e os botões do fim, para comparar o esqueleto com o formulário verdadeiro (ELEV-93).
 */
function formShape() {
  const texts = (selector) =>
    [...document.querySelectorAll(selector)].map((e) => e.textContent.replace(/\s+/g, ' ').trim());

  return {
    sections: texts('main section.panel h2'),
    terms: texts('main dl dt'),
    labels: texts('main .field > label, main .field > .field-label'),
    hints: texts('main .field small, main .field .field-hint'),
    actions: texts('main .form-actions button'),
  };
}

test('o esqueleto do formulário do resultado tem os mesmos painéis, campos, notas e botões', async () => {
  // Enquanto o pedido não chega, a página mostra o esqueleto.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
  await mount('/resultado/3');
  const skeleton = formShape();
  assert.ok(document.querySelector('main .loading-skeleton'), 'mostra o esqueleto');
  act(() => root.unmount());

  stubApi();
  await mount('/resultado/3');
  assert.ok(document.querySelector('main form'));

  // Se alguém mudar o formulário, este teste avisa que o esqueleto também tem de mudar.
  assert.deepEqual(skeleton, formShape());
});
