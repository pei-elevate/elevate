// @vitest-environment jsdom
// Ecrãs dos elevadores com os dados já carregados da API (ELEV-54). O renderToString dos outros
// testes não corre efeitos, por isso aqui monta-se a app num DOM e simula-se o fetch.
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

function summary(fields = {}) {
  return {
    id: 1,
    internal_reference: '01.05.0079',
    dge_number: 'DGE-10079',
    address: 'Rua de Viseu 12',
    postal_code: '3810-000',
    parish: 'Glória e Vera Cruz',
    building: null,
    owner: { name: 'Condomínio Edifício Ria' },
    maintenance_company: { name: 'Elevar, Lda.' },
    inspection_company: { name: 'Inspeave, Lda.' },
    certificate_status: 'due_soon',
    valid_until: '2026-12-12',
    latest_request: {
      process_number: '2024/0611',
      submitted_at: '2024-10-02T09:15:00',
      updated_at: '2024-10-02T09:15:00',
      type: 'periodic',
    },
    ...fields,
  };
}

const list = [
  summary(),
  summary({
    id: 5,
    internal_reference: '01.05.0231',
    dge_number: null,
    address: 'Rua Eng. Von Haff 40',
    owner: { name: 'Condomínio Von Haff 40' },
    certificate_status: 'failed',
    valid_until: null,
    latest_request: null,
  }),
];

const detail = {
  ...summary(),
  owner: {
    id: 1,
    type: 'condominium',
    name: 'Condomínio Edifício Ria',
    nif: '900000001',
    email: 'ria@exemplo.pt',
    phone: null,
  },
  maintenance_company: { name: 'Elevar, Lda.', email: 'geral@elevar.pt', phone: null },
  inspection_company: { name: 'Inspeave, Lda.', email: null, phone: null },
  equipment_type: 'elevator',
  service_date: '2015-01-01',
  created_at: '2026-01-10T10:00:00',
  last_inspection: { performed_date: '2024-12-14', result: 'approved' },
  permit: null,
};

const inspections = [
  {
    process_number: '2024/0611',
    submitted_at: '2024-10-02T09:15:00',
    updated_at: '2024-10-02T09:15:00',
    type: 'periodic',
    inspection_company: { name: 'Inspeave, Lda.' },
    performed_date: '2024-12-14',
    result: 'approved',
    valid_until: '2026-12-12',
    report_file: 'relatorio-2024-0611.pdf',
  },
];

const notices = [
  {
    id: 2,
    type: 'inspection_required',
    subject: 'Inspeção necessária',
    body: 'O elevador 01.05.0079 precisa de ser inspecionado.',
    recipients: 'Condomínio Edifício Ria <ria@exemplo.pt>',
    created_at: '2026-11-02T11:30:00',
  },
];

/** Página da API com todos os itens dados. */
const pageOf = (items) => ({ items, total: items.length, page: 1, size: 10 });

/** Contagens por estado de uma lista de elevadores da API. */
function countsOf(items) {
  const by_status = { valid: 0, due_soon: 0, overdue: 0, failed: 0, not_inspected: 0 };
  for (const e of items) by_status[e.certificate_status] += 1;
  return { total: items.length, by_status };
}

/**
 * fetch simulado: cada caminho da API (sem a query string) responde com o corpo dado, ou com o
 * estado se for número. As listas paginadas que venham como array vão numa página.
 */
function stubApi(routes) {
  const fetch = vi.fn(async (url) => {
    const path = String(url)
      .replace(/^\/api/, '')
      .split('?')[0];
    const answer = path in routes ? routes[path] : [];
    let value = typeof answer === 'function' ? answer(String(url)) : answer;
    if (paged.includes(path) && Array.isArray(value)) value = pageOf(value);
    return typeof value === 'number'
      ? new Response(JSON.stringify({ detail: 'erro' }), { status: value })
      : new Response(JSON.stringify(value), { status: 200 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const paged = [
  '/elevators',
  '/inspections/requests',
  '/inspections/assigned',
  '/inspections/failed',
];

// Uma reprovada do 01.05.0231 (id 5 na API), para as ligações à ficha (ELEV-62).
const failedOf0231 = [
  {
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
    correction_notes: null,
    resolved_at: null,
    reinspection_status: null,
  },
];

const filterOptions = {
  parishes: ['Esgueira', 'Glória e Vera Cruz'],
  maintenance_companies: [
    { id: 2, name: 'Ascende, Lda.' },
    { id: 1, name: 'Elevar, Lda.' },
  ],
};

const api = {
  '/elevators': list,
  '/elevators/counts': countsOf(list),
  '/elevators/filters': filterOptions,
  '/elevators/calendar': { inspections: [], certificates: [] },
  '/elevators/indicators': { pending_validations: 0, urgent_notices: 0, overdue_inspections: 0 },
  '/elevators/1': detail,
  '/elevators/1/inspections': inspections,
  '/elevators/1/notices': notices,
};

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
  return { router, text: () => container.textContent };
}

async function click(label) {
  const button = [...document.querySelectorAll('button')].find(
    (b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label,
  );
  assert.ok(button, `botão «${label}» em falta`);
  act(() => button.click());
  await settle();
}

const main = () => document.querySelector('main').textContent;
const dialog = () => document.querySelector('dialog').textContent;

test('o proprietário vê a lista da API e abre a ficha pelo id', async () => {
  stubApi(api);
  const { router } = await mount('proprietario', '/elevadores');

  assert.match(main(), /01\.05\.0079/);
  assert.match(main(), /A vencer/);
  assert.match(main(), /2 de 2 elevadores/);

  await click('Consultar 01.05.0079');
  assert.equal(router.state.location.pathname, '/detalhes/1');
  assert.match(main(), /Elevador 01\.05\.0079/);
});

test('sem a lista da API, aparece o erro e não os mocks', async () => {
  let fail = true;
  stubApi({ ...api, '/elevators': () => (fail ? 500 : list) });
  await mount('proprietario', '/elevadores');

  assert.match(main(), /Não foi possível carregar os elevadores\./);
  assert.doesNotMatch(main(), /01\.05\.0112/);

  fail = false;
  await click('Tentar de novo');
  assert.match(main(), /01\.05\.0079/);
});

test('o painel do proprietário conta os elevadores da API', async () => {
  stubApi(api);
  await mount('proprietario', '/painel');

  assert.match(main(), /Elevadores registados2/);
  assert.match(main(), /A vencer1/);
  assert.match(main(), /01\.05\.0231/);
  // Sem o aviso de demonstração, que aparecia a todos os proprietários.
  assert.doesNotMatch(main(), /Inspeção a vencer|Ver aviso/);
});

test('o painel do proprietário mostra o erro da lista', async () => {
  stubApi({ ...api, '/elevators': 500 });
  await mount('proprietario', '/painel');

  assert.match(main(), /Não foi possível carregar os elevadores\./);
});

test('o painel do gestor mostra os cartões do que está pendente hoje (ELEV-67)', async () => {
  const fetch = stubApi({
    ...api,
    '/elevators/indicators': { pending_validations: 3, urgent_notices: 5, overdue_inspections: 2 },
    '/elevators/counts': {
      total: 40,
      by_status: { valid: 30, due_soon: 7, overdue: 2, failed: 1, not_inspected: 0 },
    },
  });
  await mount('gestor', '/painel');

  const cards = [...document.querySelectorAll('section[aria-label="Indicadores"] .metric')].map(
    (card) => [card.querySelector('span').textContent, card.querySelector('strong').textContent],
  );
  assert.deepEqual(cards, [
    ['Validações pendentes', '3'],
    ['Avisos urgentes', '5'],
    ['Inspeções em atraso', '2'],
    ['Inspeções reprovadas', '1'],
  ]);
  assert.ok(fetch.mock.calls.some(([url]) => url === '/api/elevators/indicators'));
});

test('o proprietário não pede os indicadores do gestor', async () => {
  const fetch = stubApi(api);
  await mount('proprietario', '/painel');

  assert.ok(!fetch.mock.calls.some(([url]) => url === '/api/elevators/indicators'));
  assert.doesNotMatch(main(), /Avisos urgentes/);
});

test('sem os indicadores, os cartões do gestor mostram um traço', async () => {
  stubApi({ ...api, '/elevators/indicators': 500 });
  await mount('gestor', '/painel');

  assert.match(main(), /Validações pendentes—/);
  assert.match(main(), /Avisos urgentes—/);
  assert.match(main(), /Inspeções em atraso—/);
});

test('a EMA vê as métricas da sua lista', async () => {
  stubApi(api);
  await mount('manutencao', '/painel');

  assert.match(main(), /Elevadores2/);
  assert.match(main(), /Reprovados1/);
});

/** Pedidos de `/elevators` (a lista) que o fetch simulado recebeu, como URLSearchParams. */
const listCalls = (fetch) =>
  fetch.mock.calls
    .map(([url]) => String(url))
    .filter((url) => /^\/api\/elevators(\?|$)/.test(url))
    .map((url) => new URL(url, 'http://x').searchParams);

function choose(label, value) {
  const select = [...document.querySelectorAll('label.filter')]
    .find((l) => l.textContent.startsWith(label))
    ?.querySelector('select');
  assert.ok(select, `filtro «${label}» em falta`);
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function type(value) {
  const input = document.querySelector('main input[type="search"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

test('os filtros do gestor seguem para a API', async () => {
  const fetch = stubApi({
    ...api,
    '/elevators': (url) => (url.includes('status=failed') ? [list[1]] : list),
  });
  const { router } = await mount('gestor', '/cadastro');

  const headers = [...document.querySelectorAll('main th')].map((th) => th.textContent.trim());
  assert.ok(headers.some((h) => h.startsWith('Válido até')));
  assert.ok(!headers.some((h) => /Processo|Âmbito/.test(h)));
  assert.match(main(), /12\/12\/2026/);
  assert.doesNotMatch(main(), /2024\/0611/);
  // As opções vêm do endpoint dos filtros, e não da página carregada.
  const parishes = [...document.querySelectorAll('label.filter')]
    .find((l) => l.textContent.startsWith('Freguesia'))
    .querySelectorAll('option');
  assert.deepEqual(
    [...parishes].map((o) => o.textContent),
    ['Todas', 'Esgueira', 'Glória e Vera Cruz'],
  );

  choose('Estado', 'failed');
  await settle();
  choose('Freguesia', 'Esgueira');
  await settle();
  choose('Empresa', '2');
  await settle();

  const last = listCalls(fetch).at(-1);
  assert.equal(last.get('status'), 'failed');
  assert.equal(last.get('parish'), 'Esgueira');
  assert.equal(last.get('company'), '2');
  assert.equal(router.state.location.search, '?status=failed&parish=Esgueira&company=2');
  // Continua no ecrã do gestor (o perfil não se perde ao mudar o URL).
  assert.match(main(), /Elevadores registados/);

  await click('Limpar filtros');
  assert.equal(router.state.location.search, '');
});

test('a pesquisa só segue para a API depois de uma pausa', async () => {
  const fetch = stubApi(api);
  await mount('proprietario', '/elevadores');
  const before = listCalls(fetch).length;

  await click('Pesquisar');
  type('r');
  type('ru');
  type('rua');
  await settle();
  assert.equal(listCalls(fetch).length, before);

  await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
  await settle();
  assert.equal(listCalls(fetch).length, before + 1);
  assert.equal(listCalls(fetch).at(-1).get('q'), 'rua');
});

test('o cabeçalho «Válido até» ordena pela validade', async () => {
  const fetch = stubApi(api);
  await mount('proprietario', '/elevadores');

  const header = () =>
    [...document.querySelectorAll('th')].find((th) => th.textContent.startsWith('Válido até'));
  await click('Válido até');
  assert.equal(header().getAttribute('aria-sort'), 'ascending');
  assert.equal(listCalls(fetch).at(-1).get('sort'), 'valid_until');
  assert.equal(listCalls(fetch).at(-1).get('dir'), 'asc');

  await click('Válido até');
  assert.equal(header().getAttribute('aria-sort'), 'descending');
  assert.equal(listCalls(fetch).at(-1).get('dir'), 'desc');
});

test('as métricas da EMA vêm das contagens', async () => {
  stubApi({
    ...api,
    '/elevators/counts': {
      total: 40,
      by_status: { valid: 30, due_soon: 4, overdue: 2, failed: 3, not_inspected: 1 },
    },
  });
  await mount('manutencao', '/painel');

  assert.match(main(), /Elevadores40/);
  assert.match(main(), /A vencer4/);
  assert.match(main(), /Em atraso2/);
  assert.match(main(), /Reprovados3/);
});

test('se as contagens falharem, as métricas mostram um traço e não 0', async () => {
  stubApi({ ...api, '/elevators/counts': 500 });
  await mount('manutencao', '/painel');

  assert.match(main(), /Elevadores—/);
  assert.match(main(), /A vencer—/);
  assert.doesNotMatch(main(), /Elevadores0/);
});

test('enquanto as contagens carregam, as métricas têm um número de exemplo escondido', async () => {
  // As contagens nunca chegam; o resto responde.
  const answer = stubApi(api);
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init) =>
      String(url).includes('/elevators/counts') ? new Promise(() => {}) : answer(url, init),
    ),
  );
  await mount('manutencao', '/painel');

  const metric = document.querySelector('main .metric strong');
  assert.equal(metric.querySelector('.sr-only').textContent, 'A carregar…');
  assert.equal(metric.querySelector('[aria-hidden="true"] .bone-text').textContent, '00');
});

test('o filtro do ano do processo já não existe, nem por um endereço antigo', async () => {
  const fetch = stubApi(api);
  await mount('gestor', '/cadastro?year=2024&status=failed');

  const filters = [...document.querySelectorAll('label.filter')].map((l) => l.textContent);
  assert.ok(!filters.some((label) => label.startsWith('Ano')));
  assert.equal(listCalls(fetch)[0].get('year'), null);
  assert.equal(listCalls(fetch)[0].get('status'), 'failed');
});

test('os filtros vêm do URL ao abrir a página', async () => {
  const fetch = stubApi(api);
  await mount('gestor', '/cadastro?status=overdue&parish=Esgueira&page=abc&sort=owner');

  const first = listCalls(fetch)[0];
  assert.equal(first.get('status'), 'overdue');
  assert.equal(first.get('parish'), 'Esgueira');
  assert.equal(first.get('page'), '1');
  assert.equal(first.get('sort'), null);
  const status = [...document.querySelectorAll('label.filter')]
    .find((l) => l.textContent.startsWith('Estado'))
    .querySelector('select');
  assert.equal(status.value, 'overdue');
});

test('a página seguinte pede a página 2 ao servidor', async () => {
  const many = Array.from({ length: 10 }, (_, i) =>
    summary({ id: 100 + i, internal_reference: `02.01.${String(i).padStart(4, '0')}` }),
  );
  const fetch = stubApi({
    ...api,
    '/elevators': () => ({ items: many, total: 25, page: 1, size: 10 }),
    '/elevators/counts': { ...countsOf(many), total: 30 },
  });
  await mount('proprietario', '/elevadores');

  assert.match(main(), /1–10 de 25/);
  assert.match(main(), /25 de 30 elevadores/);
  await click('Página seguinte');
  assert.equal(listCalls(fetch).at(-1).get('page'), '2');
});

test('a ficha do gestor mostra os dados, as inspeções e os avisos', async () => {
  stubApi(api);
  await mount('gestor', '/historico/1');

  assert.match(main(), /Elevador 01\.05\.0079/);
  assert.match(main(), /Referência interna01\.05\.0079/);
  assert.match(main(), /2024\/0611/);
  assert.match(main(), /Inspeave, Lda\./);

  await click('Descarregar relatório 2024/0611');
  assert.match(dialog(), /Relatório — 2024\/0611/);

  await click('Avisos');
  assert.match(main(), /Inspeção necessária/);
  await click('Ver ofício 2');
  assert.match(dialog(), /precisa de ser inspecionado/);
});

test('o aviso simulado do gestor junta-se aos da API', async () => {
  stubApi(api);
  await mount('gestor', '/historico/1');

  await click('Enviar aviso de inspeção');
  // Só para o proprietário: a manutenção não recebe este aviso.
  assert.match(dialog(), /\(proprietário\)\?/);
  assert.doesNotMatch(dialog(), /empresa de manutenção/);
  // A pergunta e a nota sobre o correio eletrónico ficam em parágrafos separados.
  const paragraphs = [...document.querySelectorAll('dialog .dialog-body > p')].map(
    (p) => p.textContent,
  );
  assert.deepEqual(paragraphs, [
    'Enviar um aviso de necessidade de inspeção do 01.05.0079 a Condomínio Edifício Ria (proprietário)?',
    'Neste protótipo não será enviado correio eletrónico.',
  ]);
  await click('Enviar aviso');
  assert.match(main(), /Necessidade de inspeção/);
  assert.match(main(), /Inspeção necessária/);
});

test('a EMA vê os históricos em painéis, sem avisos', async () => {
  const fetch = stubApi(api);
  await mount('manutencao', '/detalhes/1');

  assert.match(main(), /Histórico de inspeções/);
  assert.match(main(), /2024\/0611/);
  assert.ok(!fetch.mock.calls.some(([url]) => String(url).endsWith('/notices')));
});

test('uma ficha que a API não encontra', async () => {
  stubApi({ ...api, '/elevators/1': 404 });
  await mount('proprietario', '/detalhes/1');

  assert.match(main(), /Elevador não encontrado/);
  await click('Voltar aos elevadores');
  assert.match(main(), /Os meus elevadores/);
});

test('uma ficha que falha mostra o erro e volta a tentar', async () => {
  let fail = true;
  stubApi({ ...api, '/elevators/1': () => (fail ? 500 : detail) });
  await mount('proprietario', '/detalhes/1');

  assert.match(main(), /Não foi possível carregar o elevador\./);
  fail = false;
  await click('Tentar de novo');
  assert.match(main(), /Elevador 01\.05\.0079/);
});

test('um histórico que falha mostra o erro dentro da tabela', async () => {
  let fail = true;
  stubApi({ ...api, '/elevators/1/inspections': () => (fail ? 500 : inspections) });
  await mount('proprietario', '/detalhes/1');

  assert.match(main(), /Não foi possível carregar o histórico\./);
  fail = false;
  await click('Tentar de novo');
  assert.match(main(), /2024\/0611/);
});

// «Ver todos os dados» numa página própria (ELEV-86).

const permit = {
  id: 3,
  permit_number: '104/2026',
  permit_date: '2026-09-24',
  address: 'Rua de Viseu 12',
  num_elevators: 1,
};

/** Carrega num botão do caminho do topo (o menu tem botões com o mesmo texto). */
async function crumb(label) {
  const button = [...document.querySelectorAll('.breadcrumb button')].find(
    (b) => b.textContent.trim() === label,
  );
  assert.ok(button, `«${label}» em falta no caminho`);
  act(() => button.click());
  await settle();
}

/** Títulos das secções da página, pela ordem. */
const sectionTitles = () =>
  [...document.querySelectorAll('main .panel-heading h2')].map((h) => h.textContent);

for (const [role, path, menu] of [
  ['proprietario', '/detalhes/1', 'Os meus elevadores'],
  ['manutencao', '/detalhes/1', 'Elevadores registados'],
  ['gestor', '/historico/1', 'Elevadores registados'],
]) {
  test(`«Ver todos os dados» abre uma página com endereço (${role})`, async () => {
    stubApi(api);
    const { router } = await mount(role, path);

    await click('Ver todos os dados');
    assert.equal(router.state.location.pathname, '/dados/1');
    assert.equal(document.querySelector('dialog').open, false);
    assert.match(main(), /Dados do elevador 01\.05\.0079/);
    assert.deepEqual(sectionTitles(), [
      'Elevador',
      'Proprietário',
      'Manutenção',
      'Inspeção',
      'Registo',
    ]);
    // O menu continua na lista de elevadores.
    assert.equal(document.querySelector('.nav-item.active')?.textContent, menu);
  });
}

test('a página dos dados mostra todos os campos e o alvará do gestor', async () => {
  stubApi({ ...api, '/elevators/1': { ...detail, equipment_type: 'goods_lift', permit } });
  await mount('gestor', '/dados/1');

  for (const text of [
    'Monta-cargas',
    'DGE-10079',
    'Condomínio',
    '900000001',
    'geral@elevar.pt',
    'Inspeave, Lda.',
    'Aprovada',
    '12/12/2026',
    '104/2026 · 24/09/2026',
  ])
    assert.ok(main().includes(text), text);
  assert.match(main(), /Alvará/);
});

test('sem alvará na resposta, a página não mostra a linha do alvará', async () => {
  stubApi(api);
  await mount('proprietario', '/dados/1');

  assert.match(main(), /Data de registo/);
  assert.doesNotMatch(main(), /Alvará/);
});

test('sem empresa de inspeção nem inspeções, a página mostra traços', async () => {
  stubApi({
    ...api,
    '/elevators/1': {
      ...detail,
      inspection_company: null,
      last_inspection: null,
      valid_until: null,
    },
  });
  await mount('gestor', '/dados/1');

  const html = document.querySelector('main').innerHTML;
  assert.match(html, /Por atribuir/);
  assert.match(html, /<dt>Resultado<\/dt><dd>—<\/dd>/);
  assert.match(html, /<dt>Telefone<\/dt><dd>—<\/dd>/);
});

test('voltar na página dos dados regressa à ficha', async () => {
  stubApi(api);
  const { router } = await mount('gestor', '/historico/1');

  await click('Ver todos os dados');
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/historico/1');
  assert.match(main(), /Referência interna01\.05\.0079/);
});

test('aberta pelo endereço, a página dos dados volta à ficha e à lista', async () => {
  stubApi(api);
  const { router } = await mount('proprietario', '/dados/1');

  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/detalhes/1');

  await click('Ver todos os dados');
  await crumb('01.05.0079');
  assert.equal(router.state.location.pathname, '/detalhes/1');

  await click('Ver todos os dados');
  await crumb('Os meus elevadores');
  assert.equal(router.state.location.pathname, '/elevadores');
});

test('aberta pelo endereço, «Voltar» duas vezes chega à lista sem ciclo', async () => {
  stubApi(api);
  const { router } = await mount('gestor', '/dados/1');

  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/historico/1');
  // A ficha substituiu a página dos dados: não há para onde voltar atrás.
  assert.equal(router.state.historyAction, 'REPLACE');
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/cadastro');
  assert.equal(router.state.historyAction, 'REPLACE');
});

test('com a ficha recarregada, ficha → dados → Voltar → Voltar chega à lista', async () => {
  stubApi(api);
  const { router } = await mount('gestor', '/historico/1');

  await click('Ver todos os dados');
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/historico/1');
  // A ficha é a primeira entrada: «Voltar» não pode sair da app.
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/cadastro');
});

test('dados aberta pelo endereço → ficha → dados → Voltar → Voltar chega à lista', async () => {
  stubApi(api);
  const { router } = await mount('proprietario', '/dados/1');

  await click('← Voltar');
  await click('Ver todos os dados');
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/detalhes/1');
  await click('← Voltar');
  assert.equal(router.state.location.pathname, '/elevadores');
});

test('um perfil sem acesso aos elevadores vê «não encontrado», sem tentar de novo', async () => {
  stubApi({ ...api, '/elevators/1': 403 });
  await mount('inspecao', '/dados/1');

  assert.match(main(), /Elevador não encontrado/);
  assert.doesNotMatch(main(), /Tentar de novo/);
});

test('a página dos dados mantém a origem da ficha', async () => {
  stubApi(api);
  const { router } = await mount('proprietario', '/painel');

  await click('Consultar 01.05.0079');
  await click('Ver todos os dados');
  assert.equal(router.state.location.pathname, '/dados/1');
  // O caminho do topo volta ao painel, de onde se veio, e a ficha continua a sabê-lo.
  await crumb('01.05.0079');
  assert.match(document.querySelector('.breadcrumb').textContent, /Painel geral/);
  await click('Ver todos os dados');
  await crumb('Painel geral');
  assert.equal(router.state.location.pathname, '/painel');
});

test('uma página dos dados que a API não encontra', async () => {
  stubApi({ ...api, '/elevators/1': 404 });
  await mount('gestor', '/dados/1');

  assert.match(main(), /Elevador não encontrado/);
  await click('Voltar aos elevadores');
  assert.match(main(), /Elevadores registados/);
});

test('um id que não é da API nem chega a ser pedido', async () => {
  const fetch = stubApi(api);
  await mount('proprietario', '/dados/abc');

  assert.match(main(), /Elevador não encontrado/);
  assert.ok(!fetch.mock.calls.some(([url]) => String(url).includes('/elevators/abc')));
});

test('uma página dos dados que falha mostra o erro e volta a tentar', async () => {
  let fail = true;
  stubApi({ ...api, '/elevators/1': () => (fail ? 500 : detail) });
  await mount('manutencao', '/dados/1');

  assert.match(main(), /A carregar elevador…/);
  assert.match(main(), /Não foi possível carregar o elevador\./);
  fail = false;
  await click('Tentar de novo');
  assert.match(main(), /Dados do elevador 01\.05\.0079/);
});

test('as reprovadas e os pedidos abrem a ficha pelo id da API', async () => {
  stubApi({ ...api, '/inspections/failed': failedOf0231 });
  const { router } = await mount('gestor', '/reprovadas');

  await click('Consultar 01.05.0231');
  assert.equal(router.state.location.pathname, '/historico/5');
});

test('a referência num pedido abre a ficha pelo id da API', async () => {
  stubApi({
    ...api,
    '/inspections/requests': [
      {
        id: 1,
        process_number: '2026/0362',
        type: 'reinspection',
        status: 'awaiting_scheduling',
        submitted_at: '2026-10-09T09:00:00',
        updated_at: '2026-10-09T09:00:00',
        scheduled_at: null,
        elevator: {
          id: 5,
          internal_reference: '01.05.0231',
          address: 'Rua Eng. Von Haff 40',
          maintenance_company: { name: 'Elevar, Lda.', phone: null, email: null },
        },
        inspection_company: { name: 'Inspeave, Lda.', phone: null, email: null },
        inspection: null,
      },
    ],
  });
  const { router } = await mount('gestor', '/pedidos');

  await click('01.05.0231');
  assert.equal(router.state.location.pathname, '/historico/5');
});

test('o painel do gestor pede as contagens, sem a lista dos elevadores', async () => {
  const fetch = stubApi(api);
  await mount('gestor', '/painel');

  assert.equal(listCalls(fetch).length, 0);
  assert.ok(fetch.mock.calls.some(([url]) => url === '/api/elevators/counts'));
  assert.match(main(), /Inspeções reprovadas1/);
});

test('o painel do proprietário pede os cinco mais urgentes e conta pelo servidor', async () => {
  const fetch = stubApi({
    ...api,
    '/elevators/counts': { ...countsOf(list), total: 12 },
  });
  await mount('proprietario', '/painel');

  assert.match(main(), /Elevadores registados12/);
  assert.equal(listCalls(fetch).length, 1);
  assert.equal(listCalls(fetch)[0].get('size'), '5');
  assert.equal(listCalls(fetch)[0].get('sort'), 'urgency');
  // A lista completa, por páginas, está em «Os meus elevadores».
  assert.equal(document.querySelector('.pagination'), null);

  // O calendário pede os eventos do mês, e não a lista de elevadores, que tem um limite.
  await click('Calendário');
  assert.equal(listCalls(fetch).length, 1);
  assert.ok(fetch.mock.calls.some(([url]) => String(url).startsWith('/api/elevators/calendar?')));
});

test('as reprovadas abrem a ficha sem procurar o elevador: o id vem na lista', async () => {
  const fetch = stubApi({ ...api, '/inspections/failed': failedOf0231 });
  const { router } = await mount('gestor', '/reprovadas');

  await click('Consultar 01.05.0231');
  await settle();
  // Nem a página nem o clique pedem a lista dos elevadores.
  assert.equal(listCalls(fetch).length, 0);
  assert.equal(router.state.location.pathname, '/historico/5');
});

test('o campo de pesquisa mantém o foco enquanto se escreve', async () => {
  stubApi(api);
  await mount('proprietario', '/elevadores');

  await click('Pesquisar');
  const input = document.querySelector('main input[type="search"]');
  input.focus();
  type('r');
  type('ru');
  await act(async () => new Promise((resolve) => setTimeout(resolve, 320)));
  await settle();

  assert.equal(document.activeElement, document.querySelector('main input[type="search"]'));
  assert.equal(document.querySelector('main input[type="search"]').value, 'ru');
});
