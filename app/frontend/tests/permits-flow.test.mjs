// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';

// Fluxos do Urbanismo e do gestor sobre os alvarás, montados no DOM com a API simulada.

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

const permit = (id, status, fields = {}) => ({
  id,
  permit_number: `${id}/2026`,
  permit_date: '2026-09-11',
  address: `Rua de Viseu ${id}`,
  num_elevators: 1,
  postal_code: '3810-000',
  parish: 'Glória e Vera Cruz',
  owner_name: `Condomínio Viseu ${id}`,
  registered: status === 'registered' ? 1 : 0,
  pending: status === 'pending' ? 1 : 0,
  missing: status === 'missing' ? 1 : 0,
  status,
  last_alert_at: null,
  alert_allowed_from: null,
  ...fields,
});

/**
 * Simula a API: `GET /permits` devolve `permits` (ou falha com `listStatus`), `POST /permits`
 * responde com `createStatus`, `POST /permits/{id}/alerts` responde com `alertStatus` e os
 * restantes GET devolvem os registos por validar.
 */
function stubApi({
  permits = [],
  listStatus = 200,
  createStatus = 201,
  alertStatus = 201,
  pending = [],
} = {}) {
  const fetch = vi.fn(async (url, init) => {
    const json = (status, body) => new Response(JSON.stringify(body), { status });

    const alert = /^\/api\/permits\/(\d+)\/alerts$/.exec(url);
    if (alert && init.method === 'POST')
      return json(alertStatus, alertStatus < 300 ? { id: Number(alert[1]) } : { detail: 'x' });
    if (url === '/api/permits' && init.method === 'POST')
      return createStatus < 300
        ? json(createStatus, { id: 99 })
        : json(createStatus, { detail: 'x' });
    if (url === '/api/permits')
      return listStatus < 300 ? json(listStatus, permits) : json(listStatus, { detail: 'x' });

    return json(200, pending);
  });
  vi.stubGlobal('fetch', fetch);

  return fetch;
}

const calls = (fetch, method) =>
  fetch.mock.calls.filter(([url, init]) => url === '/api/permits' && init.method === method);

const alertCalls = (fetch) =>
  fetch.mock.calls.filter(([url, init]) => /\/alerts$/.test(url) && init.method === 'POST');

async function mount(role, path) {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(RouterProvider, { router }));
  });

  return router;
}

/** Espera até `check` deixar de falhar (as respostas da API e a gravação são assíncronas). */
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

const text = () => container.textContent;
const main = () => container.querySelector('main').textContent;
const dialog = () => container.querySelector('dialog');
const dialogTitle = () => container.querySelector('#dialog-title').textContent;
const dialogBody = () => container.querySelector('#dialog-body')?.textContent ?? '';

function button(label) {
  const found = [...container.querySelectorAll('button')].find((b) =>
    b.textContent.includes(label),
  );
  assert.ok(found, `botão «${label}» em falta`);

  return found;
}

async function click(label) {
  await act(async () => button(label).click());
}

/** Botão de uma linha da tabela: a que contém `rowText`. */
function rowButton(rowText, label) {
  const row = [...container.querySelectorAll('tbody tr')].find((tr) =>
    tr.textContent.includes(rowText),
  );
  assert.ok(row, `linha «${rowText}» em falta`);
  const found = [...row.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  assert.ok(found, `botão «${label}» em falta na linha «${rowText}»`);

  return found;
}

/** Confirma o diálogo aberto com o botão de texto exato `label`. */
async function confirmDialog(label) {
  await act(async () =>
    [...container.querySelectorAll('dialog button')].find((b) => b.textContent === label).click(),
  );
}

/** Escreve num campo como o utilizador, para o React ver a alteração. */
function type(name, value) {
  const input = container.querySelector(`[name="${name}"]`);
  const proto = input.tagName === 'SELECT' ? HTMLSelectElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(input, value);
  input.dispatchEvent(
    new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
  );
}

async function fillValidPermit(number = '200/2026') {
  await act(async () => {
    type('permit', number);
    type('permitDate', '02/01/2025');
    type('address', 'Rua Nova 1');
    type('postal', '3800-100');
    type('parish', container.querySelector('[name="parish"] option:nth-child(2)').value);
    type('count', '2');
    type('owner', 'Condomínio Rua Nova');
    type('nif', '900000099');
    type('email', 'rua.nova@ex.pt');
  });
}

async function submit() {
  await act(async () => {
    container.querySelector('form').requestSubmit();
  });
}

test('o Urbanismo vê os alvarás da API e regista um novo', async () => {
  const fetch = stubApi({ permits: [permit(1, 'missing'), permit(2, 'registered')] });
  const router = await mount('urbanismo', '/avisos');

  await until(() => assert.match(text(), /Rua de Viseu 2/));
  assert.match(text(), /Rua de Viseu 1/);

  await click('Registar novo alvará');
  assert.equal(router.state.location.pathname, '/novo-aviso');

  // Sem dados, não chega à API.
  await submit();
  assert.match(text(), /Corrija os campos indicados abaixo/);
  assert.equal(calls(fetch, 'POST').length, 0);

  await fillValidPermit();
  await submit();

  await until(() => assert.equal(dialogTitle(), 'Alvará registado'));
  assert.match(dialogBody(), /Disponível para acompanhamento pelo gestor municipal\./);
  assert.equal(router.state.location.pathname, '/novo-aviso');
  await confirmDialog('Fechar');
  await until(() => assert.equal(router.state.location.pathname, '/avisos'));
  assert.equal(calls(fetch, 'POST').length, 1);
  assert.equal(JSON.parse(calls(fetch, 'POST')[0][1].body).permit_number, '200/2026');
  // A lista volta a ser pedida para mostrar o novo alvará.
  await until(() => assert.ok(calls(fetch, 'GET').length >= 2));
});

test('um número de alvará já na lista é recusado sem ir à API', async () => {
  const fetch = stubApi({ permits: [permit(1, 'missing')] });
  await mount('urbanismo', '/novo-aviso');
  await until(() => assert.equal(calls(fetch, 'GET').length, 1));

  await fillValidPermit('1/2026');
  await submit();

  assert.match(text(), /Já existe um alvará registado com este número\./);
  assert.equal(calls(fetch, 'POST').length, 0);
});

test('um 409 da API marca o número do alvará e o formulário fica por guardar', async () => {
  stubApi({ createStatus: 409 });
  const router = await mount('urbanismo', '/novo-aviso');

  await fillValidPermit();
  await submit();

  await until(() =>
    assert.equal(
      container.querySelector('#permit-error')?.textContent,
      'Já existe um alvará registado com este número.',
    ),
  );
  assert.equal(router.state.location.pathname, '/novo-aviso');
  assert.equal(button('Guardar alvará').disabled, false);
});

test('outro erro da API aparece num alerta acima do formulário', async () => {
  stubApi({ createStatus: 500 });
  const router = await mount('urbanismo', '/novo-aviso');

  await fillValidPermit();
  await submit();

  await until(() =>
    assert.match(
      container.querySelector('[role="alert"]')?.textContent ?? '',
      /Não foi possível guardar o alvará\. Tente novamente\./,
    ),
  );
  assert.equal(router.state.location.pathname, '/novo-aviso');
});

test('se a lista falhar, «Tentar novamente» volta a pedi-la', async () => {
  const fetch = stubApi({ listStatus: 500 });
  await mount('urbanismo', '/avisos');

  await until(() => assert.match(text(), /Não foi possível carregar os alvarás\./));

  stubApi({ permits: [permit(1, 'missing')] });
  await click('Tentar novamente');

  await until(() => assert.match(text(), /Rua de Viseu 1/));
  assert.equal(calls(fetch, 'GET').length, 1);
});

test('o gestor acompanha os alvarás por registar e emite alertas', async () => {
  const fetch = stubApi({
    permits: [
      permit(1, 'missing'),
      permit(2, 'pending'),
      permit(3, 'registered'),
      permit(4, 'missing', {
        last_alert_at: '2026-10-05T10:00:00',
        alert_allowed_from: '2000-01-01',
      }),
      permit(5, 'missing', {
        last_alert_at: '2026-10-05T10:00:00',
        alert_allowed_from: '2999-01-01',
      }),
    ],
    pending: [{ id: 7, permit: { id: 2 } }],
  });
  const router = await mount('gestor', '/nao-registados');

  await until(() => assert.match(text(), /Rua de Viseu 1/));
  // Os registados não aparecem ao gestor; o menu conta os outros quatro.
  assert.doesNotMatch(text(), /Rua de Viseu 3/);
  const menuItem = [...container.querySelectorAll('nav button')].find((b) =>
    b.textContent.includes('Elevadores não registados'),
  );
  assert.equal(menuItem.querySelector('.nav-count')?.textContent, '4');
  assert.match(text(), /Emitido em 05\/10\/2026/);
  assert.match(text(), /Não emitido/);

  await click('Por validar');
  assert.doesNotMatch(text(), /Rua de Viseu 1/);
  await click('Todos');

  const gets = calls(fetch, 'GET').length;
  await click('Emitir alerta ao proprietário');
  assert.match(
    text(),
    /Enviar a Condomínio Viseu 1 um alerta por email sobre os elevadores por registar de Rua de Viseu 1\?/,
  );
  await confirmDialog('Emitir alerta');

  await until(() => assert.equal(alertCalls(fetch).length, 1));
  assert.equal(alertCalls(fetch)[0][0], '/api/permits/1/alerts');
  await until(() => assert.equal(dialogTitle(), 'Alerta emitido'));
  assert.ok(dialog().open);
  assert.ok(dialog().classList.contains('success'));
  assert.equal(dialog().getAttribute('aria-describedby'), 'dialog-body');
  // O foco vai para «Fechar», mesmo quando o resultado substitui a confirmação.
  assert.equal(document.activeElement?.textContent, 'Fechar');
  assert.match(
    dialogBody(),
    /Alerta do alvará 1\/2026 emitido\. O proprietário recebe o email dentro de uma hora\./,
  );
  assert.doesNotMatch(main(), /O proprietário recebe o email/);
  // A lista volta a ser pedida depois do alerta.
  await until(() => assert.ok(calls(fetch, 'GET').length > gets));
  await confirmDialog('Fechar');
  assert.equal(dialog().open, false);

  const reissue = rowButton('Rua de Viseu 4', 'Reemitir alerta');
  assert.equal(reissue.disabled, false);
  await act(async () => reissue.click());
  assert.match(text(), /Já foi enviado um aviso a 05\/10\/2026\. Reemitir alerta\?/);
  await confirmDialog('Cancelar');

  // Ainda dentro do intervalo: o botão fica desativado e diz a partir de quando se pode reemitir.
  assert.equal(rowButton('Rua de Viseu 5', 'Reemitir alerta').disabled, true);
  assert.match(text(), /Pode reemitir a partir de 01\/01\/2999/);

  await until(() => assert.ok(button('Analisar')));
  await click('Analisar');
  assert.equal(router.state.location.pathname, '/validacoes/7');
});

test('um 409 ao emitir o alerta mostra o motivo e atualiza a lista', async () => {
  const fetch = stubApi({ permits: [permit(1, 'missing')], alertStatus: 409 });
  await mount('gestor', '/nao-registados');

  await until(() => assert.match(text(), /Rua de Viseu 1/));
  const gets = calls(fetch, 'GET').length;
  await click('Emitir alerta ao proprietário');
  await confirmDialog('Emitir alerta');

  await until(() => assert.equal(dialogTitle(), 'Alerta não emitido'));
  assert.ok(dialog().classList.contains('danger'));
  assert.match(dialogBody(), /já foi alertado recentemente/);
  assert.equal(alertCalls(fetch).length, 1);
  await until(() => assert.ok(calls(fetch, 'GET').length > gets));
});

test('outro erro ao emitir o alerta pede para tentar novamente', async () => {
  const fetch = stubApi({ permits: [permit(1, 'missing')], alertStatus: 500 });
  await mount('gestor', '/nao-registados');

  await until(() => assert.match(text(), /Rua de Viseu 1/));
  const gets = calls(fetch, 'GET').length;
  await click('Emitir alerta ao proprietário');
  await confirmDialog('Emitir alerta');

  await until(() => assert.equal(dialogTitle(), 'Alerta não emitido'));
  assert.ok(dialog().classList.contains('danger'));
  assert.match(dialogBody(), /Não foi possível emitir o alerta\. Tente novamente\./);
  // No browser, o «close» da confirmação chega depois de a API responder (aqui, logo): esse
  // evento atrasado não pode fechar o resultado que entretanto abriu.
  await act(async () => dialog().dispatchEvent(new Event('close')));
  assert.ok(dialog().open);
  assert.equal(dialogTitle(), 'Alerta não emitido');
  assert.equal(alertCalls(fetch).length, 1);
  await until(() => assert.ok(calls(fetch, 'GET').length > gets));
});

test('o resultado de um alerta lento espera que feche a confirmação aberta entretanto', async () => {
  const fetch = stubApi({ permits: [permit(1, 'missing'), permit(2, 'missing')] });
  // O alerta do alvará 1 fica pendente até o teste o soltar.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const reply = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init) => {
    if (url === '/api/permits/1/alerts') await gate;
    return reply(url, init);
  });
  await mount('gestor', '/nao-registados');

  await until(() => assert.match(text(), /Rua de Viseu 2/));
  await act(async () => rowButton('Rua de Viseu 1', 'Emitir alerta').click());
  await confirmDialog('Emitir alerta');
  await act(async () => rowButton('Rua de Viseu 2', 'Emitir alerta').click());
  assert.match(dialog().textContent, /Condomínio Viseu 2/);

  // A resposta do alvará 1 chega com a confirmação do 2 aberta: não a substitui.
  await act(async () => release());
  await until(() => assert.equal(alertCalls(fetch).length, 1));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  assert.equal(dialogTitle(), 'Emitir alerta ao proprietário');
  assert.match(dialog().textContent, /Condomínio Viseu 2/);

  // Confirmado o 2, aparece o resultado do 1 e, ao fechá-lo, o do 2, cada um com o seu alvará.
  await confirmDialog('Emitir alerta');
  await until(() => assert.match(dialogBody(), /Alerta do alvará 1\/2026 emitido\./));
  await confirmDialog('Fechar');
  await until(() => assert.match(dialogBody(), /Alerta do alvará 2\/2026 emitido\./));
});

test('um alerta que só responde depois de mudar de página não abre o resultado', async () => {
  const fetch = stubApi({ permits: [permit(1, 'missing')] });
  // O pedido do alerta fica pendente até o teste o soltar.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const reply = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init) => {
    if (/\/alerts$/.test(url)) await gate;
    return reply(url, init);
  });
  const router = await mount('gestor', '/nao-registados');

  await until(() => assert.match(text(), /Rua de Viseu 1/));
  await click('Emitir alerta ao proprietário');
  await confirmDialog('Emitir alerta');
  await act(async () => router.navigate('/painel'));

  await act(async () => release());
  await until(() => assert.equal(alertCalls(fetch).length, 1));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  assert.equal(dialog().open, false);
  assert.doesNotMatch(text(), /O proprietário recebe o email dentro de uma hora/);
});

test('o resultado de um alerta não aparece noutra página nem noutro perfil', async () => {
  stubApi({ permits: [permit(1, 'missing')] });
  const router = await mount('gestor', '/nao-registados');
  const result = /O proprietário recebe o email dentro de uma hora/;

  await until(() => assert.match(text(), /Rua de Viseu 1/));
  await click('Emitir alerta ao proprietário');
  await confirmDialog('Emitir alerta');
  await until(() => assert.equal(dialogTitle(), 'Alerta emitido'));

  await act(async () => router.navigate('/painel'));
  assert.equal(dialog().open, false);
  assert.doesNotMatch(text(), result);

  await act(async () => router.navigate('/perfis'));
  await click('Urbanismo');
  assert.doesNotMatch(text(), result);
});
