// @vitest-environment jsdom
// Painel do gestor municipal (ELEV-85): indicadores, calendário de todo o município e os cinco
// pedidos mais recentes. E o calendário do proprietário, que usa os mesmos dados da API.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, test, vi } from 'vitest';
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

beforeEach(() => {
  // Só a data: os temporizadores continuam reais.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-13T12:00:00') });
});

let root;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const elevator = (id) => ({
  id,
  internal_reference: `01.05.${String(id).padStart(4, '0')}`,
  address: `Rua ${id}`,
});

const inspection = (id, scheduled_at) => ({
  request_id: id,
  type: 'periodic',
  scheduled_at,
  elevator: elevator(id),
});

const certificate = (id, valid_until, certificate_status = 'due_soon') => ({
  valid_until,
  certificate_status,
  elevator: elevator(id),
});

const december = {
  inspections: [inspection(1, '2026-12-15T10:30:00')],
  certificates: [certificate(2, '2026-12-15'), certificate(3, '2026-12-10', 'overdue')],
};
const empty = { inspections: [], certificates: [] };

const year = Array.from({ length: 12 }, (_, i) => ({
  month: i + 1,
  scheduled: i === 11 ? 1 : 0,
  certificates: i === 11 ? { due_soon: 150, overdue: 1 } : {},
}));

const list = { items: [], total: 0, page: 1, size: 10 };

/** Simula a API: `month` e `months` recebem o URL e devolvem o corpo, ou o estado do erro. */
function stubApi({ month = () => december, months = () => year } = {}) {
  const fetch = vi.fn(async (url) => {
    const { pathname, searchParams } = new URL(String(url), 'http://x');
    const routes = {
      '/api/elevators/calendar': () => month(searchParams),
      '/api/elevators/calendar/months': () => months(searchParams),
      '/api/elevators/counts': () => ({ total: 0, by_status: {} }),
      '/api/elevators/indicators': () => ({
        pending_validations: 0,
        urgent_notices: 0,
        overdue_inspections: 0,
      }),
      '/api/registrations': () => [],
      '/api/permits': () => [],
    };
    const value = await (routes[pathname]?.() ?? list);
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

async function mount(role = 'gestor') {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: ['/painel'] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  await settle();
}

const main = () => document.querySelector('main').textContent;
const buttons = () => [...document.querySelectorAll('main button')];
const labelled = (label) => buttons().find((b) => b.getAttribute('aria-label') === label);
// Os eventos verdadeiros: os do esqueleto, enquanto o mês carrega, não contam.
const events = () => [...document.querySelectorAll('button.calendar-event')];
const urls = (fetch, path) =>
  fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.split('?')[0] === path);

async function click(button) {
  assert.ok(button, 'botão em falta');
  act(() => button.click());
  await settle();
}

const showYear = () => click(document.querySelector('.calendar-title'));

test('o gestor vê o calendário sem separadores e não pede a lista de elevadores', async () => {
  const fetch = stubApi();
  await mount();

  assert.ok(document.querySelector('.calendar-grid'));
  assert.ok(!buttons().some((b) => ['Tabela', 'Calendário'].includes(b.textContent.trim())));
  assert.deepEqual(urls(fetch, '/api/elevators'), []);
  assert.deepEqual(urls(fetch, '/api/elevators/calendar'), [
    '/api/elevators/calendar?month=12&year=2026',
  ]);
});

test('o calendário mostra as inspeções agendadas e os fins de certificado da API', async () => {
  stubApi();
  await mount();
  await click(labelled('15/12/2026, 2 eventos'));

  assert.deepEqual(
    events().map((e) => e.querySelector('strong').textContent),
    ['01.05.0001 · Inspeção agendada às 10:30', '01.05.0002 · Fim do certificado'],
  );
  assert.match(events()[0].textContent, /Rua 1/);

  await click(labelled('10/12/2026, 1 evento'));
  assert.equal(events().length, 1);
  assert.match(document.querySelector('.calendar-events').textContent, /01\.05\.0003.*Em atraso/);
});

test('sem um dia escolhido, o calendário pede para escolher um em vez de listar o mês', async () => {
  stubApi();
  await mount();
  const hint = /Selecione um dia para ver os eventos\./;

  assert.match(main(), hint);
  // Há eventos: falta é escolher o dia.
  assert.doesNotMatch(document.querySelector('.calendar').textContent, /Sem resultados/);
  assert.equal(events().length, 0);

  await click(labelled('15/12/2026, 2 eventos'));
  assert.doesNotMatch(main(), hint);
  assert.equal(events().length, 2);

  // Um clique na lista, fora dos botões, não perde o dia escolhido.
  await click(document.querySelector('.calendar-events .badge'));
  assert.equal(events().length, 2);

  // O mesmo dia outra vez deixa de estar escolhido.
  await click(labelled('15/12/2026, 2 eventos'));
  assert.match(main(), hint);
  assert.equal(events().length, 0);
});

test('mudar de mês pede o mês novo e não mostra os eventos do anterior', async () => {
  let release;
  const january = new Promise((resolve) => {
    release = () => resolve({ ...empty, certificates: [certificate(9, '2027-01-04', 'valid')] });
  });
  const fetch = stubApi({ month: (q) => (q.get('month') === '1' ? january : december) });
  await mount();

  await click(labelled('Mês seguinte'));
  assert.equal(
    urls(fetch, '/api/elevators/calendar').at(-1),
    '/api/elevators/calendar?month=1&year=2027',
  );
  assert.match(main(), /A carregar calendário…/);
  assert.equal(events().length, 0);

  release();
  await settle();
  assert.doesNotMatch(main(), /A carregar calendário…/);
  await click(labelled('04/01/2027, 1 evento'));
  assert.match(main(), /01\.05\.0009/);
});

test('uma resposta atrasada de outro mês é ignorada', async () => {
  let release;
  const slow = new Promise((resolve) => {
    release = () => resolve(december);
  });
  stubApi({ month: (q) => (q.get('month') === '12' ? slow : empty) });
  await mount();
  await click(labelled('Mês seguinte'));
  release();
  await settle();

  assert.match(main(), /Sem eventos neste mês\./);
  assert.equal(events().length, 0);
});

test('um mês sem eventos diz que está vazio', async () => {
  stubApi({ month: () => empty });
  await mount();

  assert.match(main(), /Sem eventos neste mês\./);
});

test('se o calendário falhar, avisa e deixa tentar de novo', async () => {
  let fail = true;
  stubApi({ month: () => (fail ? 500 : december) });
  await mount();

  assert.match(main(), /Não foi possível carregar o calendário\./);
  assert.doesNotMatch(main(), /Sem eventos/);

  fail = false;
  await click(buttons().find((b) => b.textContent.trim() === 'Tentar novamente'));
  assert.doesNotMatch(main(), /Não foi possível carregar o calendário\./);
  assert.ok(labelled('15/12/2026, 2 eventos'));
});

test('um dia com muitos eventos tem um ponto por estado e a lista vai por páginas', async () => {
  const certificates = Array.from({ length: 23 }, (_, i) =>
    certificate(i + 1, '2026-12-20', i < 20 ? 'due_soon' : 'overdue'),
  );
  stubApi({ month: () => ({ inspections: [], certificates }) });
  await mount();

  const day = labelled('20/12/2026, 23 eventos');
  assert.equal(day.querySelectorAll('.calendar-dots i').length, 2);
  await click(day);
  assert.equal(events().length, 10);
  assert.match(main(), /1–10 de 23/);

  await click(labelled('Página 3'));
  assert.equal(events().length, 3);

  // Passar por outro dia volta à primeira página.
  await click(labelled('01/12/2026'));
  assert.match(main(), /Sem eventos neste dia\./);
  await click(labelled('20/12/2026, 23 eventos'));
  assert.match(main(), /1–10 de 23/);
});

test('a vista do ano só pede as contagens quando se abre', async () => {
  const fetch = stubApi();
  await mount();
  assert.deepEqual(urls(fetch, '/api/elevators/calendar/months'), []);

  await showYear();
  assert.deepEqual(urls(fetch, '/api/elevators/calendar/months'), [
    '/api/elevators/calendar/months?year=2026',
  ]);
  const button = labelled('dezembro de 2026, 152 eventos');
  // Agendado, a vencer e em atraso.
  assert.equal(button.querySelectorAll('.calendar-dots i').length, 3);
  assert.ok(labelled('março de 2026'));

  await click(labelled('março de 2026'));
  assert.equal(
    urls(fetch, '/api/elevators/calendar').at(-1),
    '/api/elevators/calendar?month=3&year=2026',
  );
});

test('se as contagens do ano falharem, avisa e deixa tentar de novo', async () => {
  let fail = true;
  stubApi({ months: () => (fail ? 500 : year) });
  await mount();
  await showYear();

  assert.match(main(), /Não foi possível carregar o calendário\./);
  fail = false;
  await click(buttons().find((b) => b.textContent.trim() === 'Tentar novamente'));
  assert.ok(labelled('dezembro de 2026, 152 eventos'));
});

test('o gestor pede os cinco pedidos por concluir mais recentes', async () => {
  const fetch = stubApi();
  await mount();

  assert.deepEqual(urls(fetch, '/api/inspections/requests'), [
    '/api/inspections/requests?dir=desc&open=true&size=5&sort=submitted_at',
  ]);
  // Um pedido por concluir não tem resultado.
  const headers = [...document.querySelectorAll('main th')].map((th) => th.textContent.trim());
  assert.ok(headers.includes('Estado'));
  assert.ok(!headers.includes('Resultado'));
  assert.match(main(), /Não há pedidos de inspeção por concluir\./);
});

test('o painel do proprietário mantém a tabela e os separadores, e só pede o calendário ao abri-lo', async () => {
  const fetch = stubApi({ month: (params) => (params.get('month') === '12' ? december : empty) });
  await mount('proprietario');

  const tab = (label) => buttons().find((b) => b.textContent.trim() === label);
  assert.ok(tab('Tabela'));
  assert.equal(urls(fetch, '/api/elevators').length, 1);
  assert.deepEqual(urls(fetch, '/api/elevators/calendar'), []);

  await click(tab('Calendário'));
  assert.ok(document.querySelector('.calendar-grid'));
  await showYear();
  await click(labelled('março de 2026'));
  assert.match(main(), /Sem eventos neste mês\./);
  // Nunca pede a lista de elevadores, que tem um limite por página.
  assert.equal(urls(fetch, '/api/elevators').length, 1);
});

test('o proprietário vê no calendário as inspeções e os certificados que vêm da API', async () => {
  const fetch = stubApi();
  await mount('proprietario');
  await click(buttons().find((b) => b.textContent.trim() === 'Calendário'));

  assert.deepEqual(urls(fetch, '/api/elevators/calendar'), [
    '/api/elevators/calendar?month=12&year=2026',
  ]);
  // Sem escolher o dia, a lista já tem os eventos todos do mês, por data.
  assert.equal(events().length, 3);
  assert.match(events()[0].textContent, /01\.05\.0003 · Fim do certificado/);
  assert.match(main(), /01\.05\.0001 · Inspeção agendada às 10:30/);

  await showYear();
  assert.deepEqual(urls(fetch, '/api/elevators/calendar/months'), [
    '/api/elevators/calendar/months?year=2026',
  ]);
  assert.ok(labelled('dezembro de 2026, 152 eventos'));
});

test('o calendário do proprietário avisa quando não carrega e deixa tentar de novo', async () => {
  let fail = true;
  stubApi({ month: () => (fail ? 500 : december) });
  await mount('proprietario');
  await click(buttons().find((b) => b.textContent.trim() === 'Calendário'));
  assert.match(main(), /Não foi possível carregar o calendário/);

  fail = false;
  await click(buttons().find((b) => b.textContent.trim() === 'Tentar novamente'));
  assert.equal(events().length, 3);
});
