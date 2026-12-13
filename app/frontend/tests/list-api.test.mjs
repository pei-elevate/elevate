// Funções da API paginada (ELEV-64): o URL de cada pedido e a conversão da resposta.
import assert from 'node:assert/strict';
import { afterEach, test, vi } from 'vitest';
import {
  getElevatorCounts,
  getElevatorFilters,
  getIndicators,
  listElevators,
} from '@/features/elevators/api';
import {
  getAssignedCounts,
  getAssignedRequest,
  getRequestCounts,
  listAssignedRequests,
  listRecentRequests,
  listRequests,
} from '@/features/inspections/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(body) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const page = (items) => ({ items, total: 42, page: 2, size: 10 });
const url = (fetch) => fetch.mock.calls[0][0];

const elevator = {
  id: 7,
  internal_reference: '01.05.0079',
  dge_number: null,
  address: 'Rua de Viseu 12',
  postal_code: '3810-000',
  parish: 'Glória e Vera Cruz',
  building: null,
  owner: { name: 'Condomínio Edifício Ria' },
  maintenance_company: { name: 'Elevar, Lda.' },
  inspection_company: null,
  certificate_status: 'overdue',
  valid_until: '2026-01-01',
  latest_request: null,
};

const request = {
  id: 3,
  process_number: '2026/0341',
  type: 'periodic',
  status: 'scheduled',
  submitted_at: '2026-10-02T09:15:00',
  updated_at: '2026-10-02T09:15:00',
  scheduled_at: '2026-11-19T10:00:00',
  elevator: {
    id: 7,
    internal_reference: '01.05.0154',
    dge_number: null,
    address: 'Avenida Lourenço Peixinho 50',
    maintenance_company: { name: 'Elevar, Lda.', phone: null, email: null },
  },
  inspection: null,
  inspection_company: { name: 'Inspeave, Lda.', phone: null, email: null },
};

test('listElevators envia os filtros e converte a página', async () => {
  const fetch = stubFetch(page([elevator]));
  const signal = new AbortController().signal;

  const result = await listElevators(
    'gestor',
    { q: 'rua', status: ['overdue'], page: '2' },
    signal,
  );

  assert.equal(url(fetch), '/api/elevators?page=2&q=rua&status=overdue');
  assert.equal(fetch.mock.calls[0][1].signal, signal);
  assert.equal(result.total, 42);
  assert.equal(result.items[0].id, '01.05.0079');
  assert.equal(result.items[0].key, 7);
  assert.equal(result.items[0].status, 'Em atraso');
});

test('opções dos filtros dos elevadores', async () => {
  const fetch = stubFetch({
    parishes: ['Esgueira'],
    maintenance_companies: [{ id: 2, name: 'Elevar, Lda.' }],
    years: [2026, 2025],
  });

  assert.deepEqual(await getElevatorFilters('gestor'), {
    parishes: ['Esgueira'],
    companies: [{ id: 2, name: 'Elevar, Lda.' }],
    years: [2026, 2025],
  });
  assert.equal(url(fetch), '/api/elevators/filters');
});

test('contagens dos elevadores com os rótulos em português', async () => {
  const fetch = stubFetch({
    total: 6,
    by_status: { valid: 1, due_soon: 2, overdue: 0, failed: 3, not_inspected: 0 },
  });

  const counts = await getElevatorCounts('manutencao');

  assert.equal(url(fetch), '/api/elevators/counts');
  assert.equal(counts.total, 6);
  assert.equal(counts.byStatus['A vencer'], 2);
  assert.equal(counts.byStatus.Reprovada, 3);
});

test('indicadores do gestor (ELEV-67)', async () => {
  const fetch = stubFetch({ pending_validations: 4, urgent_notices: 2, overdue_inspections: 7 });

  const indicators = await getIndicators('gestor');

  assert.equal(url(fetch), '/api/elevators/indicators');
  assert.equal(fetch.mock.calls[0][1].headers['X-User-Id'], 'seed-municipal-manager');
  assert.deepEqual(indicators, { pendingValidations: 4, urgentNotices: 2, overdueInspections: 7 });
});

test('listRequests envia só os parâmetros dados (sem open fixo)', async () => {
  const fetch = stubFetch(page([request]));

  const result = await listRequests('manutencao', { status: 'scheduled', open: 'true' });

  assert.equal(url(fetch), '/api/inspections/requests?open=true&status=scheduled');
  assert.equal(result.items[0].status, 'Agendado');
  assert.equal(result.items[0].elevatorKey, 7);
  assert.equal(result.items[0].inspectionCompany, 'Inspeave, Lda.');
});

test('os pedidos recentes vêm da primeira página, os mais novos primeiro', async () => {
  const fetch = stubFetch(page([request]));

  const items = await listRecentRequests('gestor');

  assert.equal(url(fetch), '/api/inspections/requests?dir=desc&size=6&sort=submitted_at');
  assert.equal(items.length, 1);
});

test('ao proprietário, os pedidos recentes são os que mudaram por último', async () => {
  const fetch = stubFetch(page([request]));

  const [item] = await listRecentRequests('proprietario');

  assert.equal(url(fetch), '/api/inspections/requests?dir=desc&size=6&sort=updated_at');
  assert.equal(item.updated_at, '2026-10-02T09:15:00');
});

test('pedidos atribuídos paginados e um pedido pelo id', async () => {
  let fetch = stubFetch(page([request]));
  const result = await listAssignedRequests('inspecao', { sort: 'scheduled_at', dir: 'asc' });
  assert.equal(url(fetch), '/api/inspections/assigned?dir=asc&sort=scheduled_at');
  assert.equal(result.items[0].id, '2026/0341');

  fetch = stubFetch(request);
  const one = await getAssignedRequest('inspecao', 3);
  assert.equal(url(fetch), '/api/inspections/assigned/3');
  assert.equal(one.key, 3);
});

test('contagens dos pedidos', async () => {
  const counts = { total: 3, by_status: { awaiting_scheduling: 2, scheduled: 1, completed: 0 } };
  let fetch = stubFetch(counts);
  const followed = await getRequestCounts('gestor', { open: true });
  assert.equal(url(fetch), '/api/inspections/requests/counts?open=true');
  assert.deepEqual(followed, {
    total: 3,
    byStatus: { 'Por agendar': 2, Agendado: 1, Concluído: 0 },
  });

  fetch = stubFetch(counts);
  await getRequestCounts('manutencao');
  assert.equal(url(fetch), '/api/inspections/requests/counts');

  fetch = stubFetch(counts);
  assert.equal((await getAssignedCounts('inspecao')).byStatus['Por agendar'], 2);
  assert.equal(url(fetch), '/api/inspections/assigned/counts');
});
