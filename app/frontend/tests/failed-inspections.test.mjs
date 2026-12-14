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
    reinspection_result: null,
    substatus: 'awaiting_correction',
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
  substatus: 'reinspection_in_progress',
});

const rows = [failed(), resolved];

const resolvedBy = (body) => ({
  failed_status: 'resolved',
  correction_notes: body.correction_notes,
  resolved_at: '2026-12-07T10:32:00',
});

/**
 * A lista das reprovadas responde com `answer()` (lista, ou código de erro); confirmar a
 * correção, com `resolve(body)` (a reprovada corrigida, ou código de erro).
 */
function stubApi(answer = () => rows, resolve = (body) => ({ ...failed(), ...resolvedBy(body) })) {
  const fetch = vi.fn(async (url, init = {}) => {
    const { pathname, searchParams } = new URL(String(url), 'http://x');
    const json = (status, body) => new Response(JSON.stringify(body), { status });
    if (init.method === 'POST' && /\/resolve$/.test(pathname)) {
      const value = resolve(JSON.parse(init.body));
      return typeof value === 'number' ? json(value, {}) : json(200, value);
    }
    if (pathname === '/api/inspections/failed') {
      const value = answer(searchParams);
      if (typeof value === 'number') return json(value, {});
      const status = searchParams.get('failed_status');
      const substatus = searchParams.get('substatus');
      const items = value.filter(
        (r) => (!status || r.failed_status === status) && (!substatus || r.substatus === substatus),
      );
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
  // Só o esqueleto: a tabela verdadeira (a região com scroll) ainda não existe.
  assert.ok(document.querySelector('main .loading-skeleton tbody'));
  const real = [...document.querySelectorAll('main [role="region"] tbody')].filter(
    (body) => !body.closest('.loading-skeleton'),
  );
  assert.equal(real.length, 0);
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
  await mount('manutencao', '/painel');

  const counted = failedCalls(fetch).find(([url]) => url.searchParams.get('size') === '1');
  assert.ok(counted, 'pede só o total');
  assert.equal(counted[0].searchParams.get('failed_status'), 'action_required');
  const link = [...document.querySelectorAll('nav a, nav button')].find((a) =>
    a.textContent.includes('Inspeções reprovadas'),
  );
  assert.match(link.textContent, /Inspeções reprovadas1/);
});

// A janela «Assinalar como corrigido» (ELEV-62).

const posts = (fetch) => fetch.mock.calls.filter(([, init]) => init?.method === 'POST');
const dialog = () => document.querySelector('dialog');
const notes = () => document.querySelector('dialog textarea');

/** Muda o texto como o utilizador, para o React ver a alteração. */
async function typeNotes(value) {
  const element = notes();
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function openCorrection() {
  const button = [...document.querySelectorAll('main button')].find((b) =>
    b.textContent.trim().endsWith('Corrigido'),
  );
  assert.ok(button, 'há um botão Corrigido');
  await act(async () => button.click());
  await settle();
  assert.ok(dialog()?.open, 'a janela abriu');
}

async function confirmCorrection() {
  await click('Confirmar correção');
}

test('a janela mostra as não conformidades e traz o texto já preenchido', async () => {
  stubApi();
  await mount('manutencao');

  await openCorrection();

  const text = dialog().textContent;
  assert.match(text, /Assinalar como corrigido/);
  assert.match(
    text,
    /Confirma que todas as não conformidades de 01\.05\.0285 foram corrigidas\? O resultado original da inspeção mantém-se no histórico\./,
  );
  assert.match(text, /Não conformidades da inspeção de 27\/11\/2026:/);
  const items = [...dialog().querySelectorAll('li')].map((li) => li.textContent);
  assert.deepEqual(items, ['Iluminação da cabina insuficiente.', 'Botão de alarme sem resposta.']);
  assert.match(text, /O que foi corrigido/);
  assert.equal(notes().value, 'Iluminação da cabina insuficiente.\nBotão de alarme sem resposta.');
  // Sem reinspeção pedida, o proprietário recebe o aviso e o email (ELEV-62, parte 2).
  assert.match(text, /O proprietário será informado por email de que pode pedir a reinspeção\./);
  assert.match(
    text,
    /A correção fica registada no elevador, visível para o proprietário e para a Câmara Municipal de Aveiro\./,
  );
});

test('confirmar envia o que foi corrigido, em nome da manutenção, e a linha passa a Corrigida', async () => {
  let answer = rows;
  const fetch = stubApi(() => answer);
  await mount('manutencao');

  await openCorrection();
  await typeNotes('Iluminação reparada.\nAlarme testado.');
  answer = [{ ...failed(), ...resolvedBy({ correction_notes: 'x' }) }, resolved];
  await confirmCorrection();

  const [[url, init]] = posts(fetch);
  assert.equal(url, '/api/inspections/failed/2/resolve');
  assert.equal(init.headers['X-User-Id'], 'seed-maintenance');
  assert.deepEqual(JSON.parse(init.body), {
    correction_notes: 'Iluminação reparada.\nAlarme testado.',
  });
  // O formulário dá lugar ao resultado, na mesma janela.
  assert.ok(dialog().open, 'a janela mostra o resultado');
  assert.equal(document.querySelector('#dialog-title').textContent, 'Correção registada');
  assert.match(document.querySelector('#dialog-body').textContent, /Correção registada\./);
  const row = tableRows()[0].textContent;
  assert.match(row, /Corrigida/);
  assert.match(row, /Correção comunicada/);
  // O contador do menu volta a ser pedido.
  const counts = failedCalls(fetch).filter(([u]) => u.searchParams.get('size') === '1');
  assert.ok(counts.length >= 2);
});

test('sem texto, a correção não chega à API e o campo avisa', async () => {
  const fetch = stubApi();
  await mount('manutencao');

  await openCorrection();
  await typeNotes('   ');
  await confirmCorrection();

  assert.equal(posts(fetch).length, 0);
  assert.ok(dialog().open);
  assert.match(dialog().textContent, /Indique o que foi corrigido\./);
  assert.equal(notes().getAttribute('aria-invalid'), 'true');
});

test('se já tiver sido corrigida, a janela fica aberta com a mensagem', async () => {
  stubApi(undefined, () => 409);
  await mount('manutencao');

  await openCorrection();
  await confirmCorrection();

  assert.ok(dialog().open);
  assert.match(
    dialog().querySelector('[role="alert"]').textContent,
    /Esta reprovação já foi dada como corrigida\. Atualize a lista\./,
  );
});

test('se a API falhar, a janela avisa e deixa tentar de novo', async () => {
  let status = 500;
  const fetch = stubApi(undefined, (body) =>
    status === 500 ? 500 : { ...failed(), ...resolvedBy(body) },
  );
  await mount('manutencao');

  await openCorrection();
  await confirmCorrection();
  assert.match(
    dialog().querySelector('[role="alert"]').textContent,
    /Não foi possível guardar a correção\. Tente novamente\./,
  );

  status = 200;
  await confirmCorrection();
  assert.equal(posts(fetch).length, 2);
  assert.equal(document.querySelector('#dialog-title').textContent, 'Correção registada');
});

test('uma descarga que falha com a correção aberta não apaga o que se escreveu', async () => {
  const fetch = stubApi();
  // A descarga fica pendente até o teste a soltar, e depois falha.
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const reply = fetch.getMockImplementation();
  fetch.mockImplementation(async (url, init) => {
    if (/\/report$/.test(String(url))) {
      await gate;
      return new Response('{}', { status: 500 });
    }
    return reply(url, init);
  });
  await mount('manutencao');

  await click('Descarregar relatório 01.05.0285');
  await openCorrection();
  await typeNotes('Porta reparada.');
  await act(async () => release());
  await settle();

  assert.equal(notes()?.value, 'Porta reparada.');
  await click('Cancelar');
  assert.ok(dialog().open);
  assert.equal(document.querySelector('#dialog-title').textContent, 'Relatório não descarregado');
});

test('cancelar fecha a janela sem enviar nada', async () => {
  const fetch = stubApi();
  await mount('manutencao');

  await openCorrection();
  await click('Cancelar');

  assert.ok(!dialog().open);
  assert.equal(posts(fetch).length, 0);
});

test('duas não conformidades iguais aparecem as duas, sem avisos do React', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  stubApi(() => [failed({ nonconformities: 'Porta sem encravamento.\nPorta sem encravamento.' })]);
  await mount('manutencao');

  await openCorrection();

  const items = [...dialog().querySelectorAll('li')].map((li) => li.textContent);
  assert.deepEqual(items, ['Porta sem encravamento.', 'Porta sem encravamento.']);
  assert.ok(
    !errors.mock.calls.some((args) => /same key/.test(args.map(String).join(' '))),
    'sem aviso de keys repetidas',
  );
  errors.mockRestore();
});

test('com a reinspeção já pedida, a janela diz que o proprietário só é avisado', async () => {
  stubApi(() => [failed({ reinspection_status: 'awaiting_scheduling' })]);
  await mount('manutencao');

  await openCorrection();

  const text = dialog().textContent;
  assert.match(text, /O proprietário será avisado de que a correção foi feita\./);
  assert.doesNotMatch(text, /por email/);
});

// Onde está cada reprovada e a sua reinspeção (ELEV-65): o gestor vê o que pede atenção.

const situations = () =>
  tableRows().map((tr) => tr.children[headers().indexOf('Situação')].textContent);

test('o gestor vê a situação de cada reprovada', async () => {
  stubApi(() => [
    failed({ id: 3, substatus: 'correction_overdue' }),
    failed({ id: 4, substatus: 'awaiting_correction' }),
    failed({ id: 5, substatus: 'awaiting_reinspection_request', failed_status: 'resolved' }),
    failed({ id: 6, substatus: 'reinspection_request_overdue', failed_status: 'resolved' }),
    failed({ id: 7, substatus: 'reinspection_in_progress', failed_status: 'resolved' }),
    failed({ id: 8, substatus: 'reinspection_approved', failed_status: 'resolved' }),
    failed({ id: 9, substatus: 'reinspection_failed', failed_status: 'resolved' }),
  ]);
  await mount('gestor');

  assert.deepEqual(situations(), [
    'Correção em atraso',
    'Aguarda correção',
    'Reinspeção por pedir',
    'Reinspeção por pedir, fora do prazo',
    'Reinspeção em curso',
    'Reinspeção aprovada',
    'Reinspeção reprovada',
  ]);
  const tones = tableRows().map(
    (tr) => tr.children[headers().indexOf('Situação')].querySelector('.badge').classList[1],
  );
  assert.deepEqual(tones, ['red', 'yellow', 'yellow', 'red', 'blue', 'green', 'red']);
});

test('a manutenção não tem a coluna nem o filtro da situação', async () => {
  stubApi();
  await mount('manutencao');

  assert.ok(!headers().includes('Situação'));
  assert.equal(document.querySelector('main select'), null);
});

test('depois de feita, a reinspeção mostra o resultado em vez de Concluído', async () => {
  stubApi(() => [
    failed({
      reinspection_status: 'completed',
      reinspection_result: 'failed',
      failed_status: 'resolved',
      substatus: 'reinspection_failed',
    }),
    { ...resolved, reinspection_status: 'completed', reinspection_result: 'approved' },
  ]);
  await mount('gestor');

  const reinspection = tableRows().map(
    (tr) => tr.children[headers().indexOf('Reinspeção')].textContent,
  );
  assert.deepEqual(reinspection, ['Reprovada', 'Aprovada']);
});

test('o gestor filtra no servidor pela situação, e o filtro fica no URL', async () => {
  const fetch = stubApi(() => [failed({ id: 3, substatus: 'correction_overdue' }), resolved]);
  const router = await mount('gestor');

  const select = document.querySelector('main select');
  assert.equal(select.closest('label').textContent.startsWith('Situação'), true);
  await act(async () => {
    select.value = 'correction_overdue';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();

  assert.equal(failedCalls(fetch).at(-1)[0].searchParams.get('substatus'), 'correction_overdue');
  assert.deepEqual(situations(), ['Correção em atraso']);
  assert.match(router.state.location.search, /substatus=correction_overdue/);
});

test('uma situação inventada no URL é ignorada', async () => {
  const fetch = stubApi();
  await mount('gestor', '/reprovadas?substatus=maybe');

  assert.equal(failedCalls(fetch)[0][0].searchParams.get('substatus'), null);
  assert.equal(tableRows().length, 2);
});
