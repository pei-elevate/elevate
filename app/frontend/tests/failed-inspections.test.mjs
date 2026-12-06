// @vitest-environment jsdom
// Inspeções reprovadas (ELEV-62): a empresa de manutenção vê as reprovadas dos seus elevadores
// e o gestor vê todas, vindas da API. Monta-se a app num DOM e simula-se o fetch.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeAll, beforeEach, test, vi } from 'vitest';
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

beforeEach(() => {
  // «Hoje» fixo, para os dias até ao prazo; só a data é falsa, os temporizadores são reais.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-07T12:00:00'));
});

let root;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function failed(fields = {}) {
  return {
    id: 2,
    request_id: 5,
    process_number: '2026/0385',
    elevator: {
      id: 8,
      internal_reference: '01.05.0285',
      address: 'Rua da Pega 14',
      maintenance_company: { name: 'Elevar, Lda.' },
    },
    performed_date: '2026-11-27',
    correction_deadline: '2026-12-27',
    nonconformities: 'Iluminação da cabina insuficiente.\nBotão de alarme sem resposta.',
    failed_status: 'action_required',
    correction_notes: null,
    resolved_at: null,
    reinspection_status: null,
    ...fields,
  };
}

const resolved = failed({
  id: 1,
  request_id: 1,
  process_number: '2026/0270',
  elevator: {
    id: 5,
    internal_reference: '01.05.0231',
    address: 'Rua Eng. Von Haff 40',
    maintenance_company: { name: 'Elevar, Lda.' },
  },
  performed_date: '2026-09-18',
  correction_deadline: '2026-10-18',
  nonconformities: 'Porta de patamar sem encravamento eficaz.',
  failed_status: 'resolved',
  correction_notes: 'Encravamento substituído.',
  resolved_at: '2026-10-05T15:00:00',
  reinspection_status: 'awaiting_scheduling',
});

const rows = [failed(), resolved];

/** A lista das reprovadas responde com `answer()` (lista, ou código de erro). */
function stubApi(answer = () => rows) {
  const fetch = vi.fn(async (url) => {
    const { pathname, searchParams } = new URL(String(url), 'http://x');
    const json = (status, body) => new Response(JSON.stringify(body), { status });
    if (pathname === '/api/inspections/failed') {
      const value = answer(searchParams);
      if (typeof value === 'number') return json(value, {});
      const status = searchParams.get('failed_status');
      const items = value.filter((r) => !status || r.failed_status === status);
      return json(200, { items, total: items.length, page: 1, size: 10 });
    }
    if (/\/report$/.test(pathname))
      return new Response(new Blob(['%PDF-1.4\n%%EOF\n']), {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="relatorio-2026-0385.pdf"' },
      });
    return json(200, pathname.startsWith('/api/elevators') ? { items: [], total: 0 } : []);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const failedCalls = (fetch) =>
  fetch.mock.calls
    .map(([url, init]) => [new URL(String(url), 'http://x'), init])
    .filter(([url]) => url.pathname === '/api/inspections/failed');

async function settle() {
  for (let i = 0; i < 4; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve));
    });
}

async function mount(role, path = '/reprovadas') {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RouterProvider, { router })));
  await settle();
  return router;
}

const main = () => document.querySelector('main').textContent;
const headers = () => [...document.querySelectorAll('main thead th')].map((th) => th.textContent);
const tableRows = () => [...document.querySelectorAll('main tbody tr')];

async function click(label) {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label,
  );
  assert.ok(button, `há um botão ${label}`);
  await act(async () => button.click());
  await settle();
}

test('a manutenção vê as reprovadas vindas da API, em seu nome', async () => {
  const fetch = stubApi();
  await mount('manutencao');

  const [[, init]] = failedCalls(fetch);
  assert.equal(init.headers['X-User-Id'], 'seed-maintenance');
  const [pending, done] = tableRows().map((tr) => tr.textContent);
  assert.match(pending, /01\.05\.0285/);
  assert.match(pending, /Rua da Pega 14/);
  assert.match(pending, /27\/11\/2026/);
  assert.match(pending, /27\/12\/2026/);
  assert.match(pending, /20 dia\(s\) restantes/);
  assert.match(pending, /Não corrigida/);
  assert.match(pending, /Corrigido/);
  assert.match(done, /01\.05\.0231/);
  assert.match(done, /Corrigida/);
  assert.match(done, /Por agendar/);
  assert.match(done, /Correção comunicada/);
  // Os dados de exemplo antigos já não aparecem.
  assert.doesNotMatch(main(), /01\.05\.0263|01\.05\.0154/);
});

test('uma reprovada já corrigida não conta dias até ao prazo', async () => {
  stubApi();
  await mount('manutencao');

  const done = tableRows()[1].textContent;
  assert.match(done, /18\/10\/2026/);
  assert.doesNotMatch(done, /dia\(s\)/);
});

test('o prazo mostra os dias de atraso, o último dia e os que faltam', async () => {
  stubApi(() => [
    failed({ id: 3, correction_deadline: '2026-12-01' }),
    failed({ id: 4, correction_deadline: '2026-12-07' }),
  ]);
  await mount('manutencao');

  const [late, today] = tableRows().map((tr) => tr.textContent);
  assert.match(late, /6 dia\(s\) de atraso/);
  assert.match(today, /Termina hoje/);
});

test('sem prazo, mostra um traço em vez de contas sem sentido', async () => {
  stubApi(() => [failed({ correction_deadline: null })]);
  await mount('manutencao');

  const row = tableRows()[0].textContent;
  assert.match(row, /—/);
  assert.doesNotMatch(row, /NaN|Invalid/);
});

test('os separadores filtram no servidor pelo estado da correção', async () => {
  const fetch = stubApi();
  await mount('manutencao');

  await click('Não corrigidas');
  assert.equal(failedCalls(fetch).at(-1)[0].searchParams.get('failed_status'), 'action_required');
  assert.equal(tableRows().length, 1);

  await click('Corrigidas');
  assert.equal(failedCalls(fetch).at(-1)[0].searchParams.get('failed_status'), 'resolved');
  assert.match(tableRows()[0].textContent, /01\.05\.0231/);
});

test('enquanto carrega, a tabela avisa', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
  await mount('manutencao');

  const loading = [...document.querySelectorAll('main [role="status"]')].find((e) =>
    /A carregar inspeções reprovadas/.test(e.textContent),
  );
  assert.ok(loading, 'há um aviso de carregamento');
  assert.equal(document.querySelector('main tbody'), null);
});

test('se a API falhar, a página avisa e deixa tentar de novo', async () => {
  let answer = 500;
  stubApi(() => answer);
  await mount('manutencao');

  assert.match(main(), /Não foi possível carregar as inspeções reprovadas\./);
  answer = rows;
  await click('Tentar novamente');
  assert.equal(tableRows().length, 2);
});

test('o gestor vê as mesmas reprovadas, sem a coluna Ação', async () => {
  const fetch = stubApi();
  await mount('gestor');

  assert.equal(failedCalls(fetch)[0][1].headers['X-User-Id'], 'seed-municipal-manager');
  assert.equal(tableRows().length, 2);
  assert.ok(!headers().includes('Ação'));
  assert.ok(
    ![...document.querySelectorAll('main button')].some((b) => /Corrigido/.test(b.textContent)),
  );
});

test('o relatório descarrega-se do pedido da reprovada', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:relatorio');
  URL.revokeObjectURL = vi.fn();
  const clickLink = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const fetch = stubApi();
  await mount('manutencao');

  await click('Descarregar relatório 01.05.0285');

  assert.ok(fetch.mock.calls.some(([url]) => String(url) === '/api/inspections/requests/5/report'));
  clickLink.mockRestore();
});

test('o elevador abre a ficha pelo id da API', async () => {
  stubApi();
  const router = await mount('gestor');

  await click('Consultar 01.05.0285');
  assert.equal(router.state.location.pathname, '/historico/8');
});

test('o contador do menu são as reprovadas por corrigir, contadas no servidor', async () => {
  const fetch = stubApi();
  await mount('manutencao', '/elevadores');

  const counted = failedCalls(fetch).find(([url]) => url.searchParams.get('size') === '1');
  assert.ok(counted, 'pede só o total');
  assert.equal(counted[0].searchParams.get('failed_status'), 'action_required');
  const link = [...document.querySelectorAll('nav a, nav button')].find((a) =>
    a.textContent.includes('Inspeções reprovadas'),
  );
  assert.match(link.textContent, /Inspeções reprovadas1/);
});
