import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { test } from 'vitest';
import { createRoutes } from '@/app/App';
import { elevatorDataModal } from '@/features/elevators/elevatorDataModal';
import { toElevator } from '@/features/elevators/api';
import { noticeModal } from '@/features/notices/noticeModal';

function apiElevator(fields = {}) {
  return {
    id: 1,
    internal_reference: '01.05.0079',
    dge_number: 'DGE-10079',
    address: 'Rua de Viseu 12',
    postal_code: '3810-000',
    parish: 'Glória e Vera Cruz',
    building: null,
    owner: {
      id: 1,
      type: 'condominium',
      name: 'Condomínio Edifício Ria',
      nif: '900000001',
      email: 'ria@exemplo.pt',
      phone: null,
    },
    maintenance_company: { name: 'Elevar, Lda.', email: 'geral@elevar.pt', phone: '234000001' },
    inspection_company: { name: 'Inspeave, Lda.', email: null, phone: null },
    certificate_status: 'valid',
    valid_until: '2027-03-03',
    latest_request: null,
    equipment_type: 'goods_lift',
    service_date: '2015-01-01',
    created_at: '2026-01-10T10:00:00',
    last_inspection: { performed_date: '2025-03-03', result: 'approved' },
    permit: {
      id: 3,
      permit_number: '104/2026',
      permit_date: '2026-09-24',
      address: 'Rua de Viseu 12',
      num_elevators: 1,
    },
    ...fields,
  };
}

function render(role, path) {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  return renderToString(createElement(RouterProvider, { router }));
}

test('o modal mostra todos os dados agrupados', () => {
  const modal = elevatorDataModal(apiElevator(), 'gestor');
  const html = renderToString(modal.body);

  assert.equal(modal.title, 'Dados do elevador 01.05.0079');
  for (const text of [
    'Elevador',
    'Proprietário',
    'Manutenção',
    'Inspeção',
    'Registo',
    'Monta-cargas',
    'DGE-10079',
    'Condomínio',
    '900000001',
    'geral@elevar.pt',
    'Inspeave, Lda.',
    'Aprovada',
    '03/03/2027',
    'Alvará',
    '104/2026 · 24/09/2026',
  ])
    assert.match(html, new RegExp(text), text);
});

test('sem alvará, o modal não mostra a linha do alvará', () => {
  const html = renderToString(
    elevatorDataModal(apiElevator({ permit: null }), 'proprietario').body,
  );
  assert.doesNotMatch(html, /Alvará/);
});

test('sem empresa de inspeção nem inspeções, o modal mostra traços', () => {
  const html = renderToString(
    elevatorDataModal(
      apiElevator({ inspection_company: null, last_inspection: null, valid_until: null }),
      'gestor',
    ).body,
  );
  assert.match(html, /Por atribuir/);
  assert.match(html, /<dt>Resultado<\/dt><dd>—<\/dd>/);
});

test('o ofício usa o corpo guardado', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: '7',
    elevator: '01.05.0079',
    date: '2026-11-02',
    type: 'Automático',
    subject: 'Assunto guardado',
    recipients: 'Condomínio Edifício Ria',
    body: 'Texto enviado',
  };
  const modal = noticeModal(elevator, notice);
  const html = renderToString(modal.body);
  assert.match(html, /Texto enviado/);
  // O assunto é o título da janela, e não um número interno («Aviso 7»).
  assert.equal(modal.title, 'Assunto guardado');
});

test('o ofício de um aviso da API não repete o que o texto já diz', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: '7',
    elevator: '01.05.0079',
    date: '2026-11-02',
    type: 'Automático',
    subject: 'Assunto guardado',
    recipients: 'Condomínio Edifício Ria',
    body: 'Texto enviado',
  };
  const html = renderToString(noticeModal(elevator, notice).body);

  assert.match(html, /Ofício · 02\/11\/2026/);
  assert.match(html, /<strong>Para:<\/strong> (<!-- -->)?Condomínio Edifício Ria/);
  // Sem referência inventada, sem «Conhecimento» (a manutenção não recebe o aviso), sem o
  // assunto repetido e sem o quadro do elevador, que o texto já identifica.
  assert.doesNotMatch(html, /OF-2026/);
  assert.doesNotMatch(html, /Conhecimento/);
  assert.doesNotMatch(html, /Assunto guardado/);
  assert.doesNotMatch(html, /class="summary"/);
});

test('o ofício mantém os parágrafos e as linhas do texto do aviso', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: '5',
    elevator: '01.05.0285',
    date: '2026-12-06',
    type: 'Automático',
    subject: 'Correção da inspeção reprovada confirmada',
    recipients: 'Condomínio da Pega',
    body: 'Primeiro parágrafo.\n\nElevador: 01.05.0285\nMorada: Rua da Pega 14\n\nÚltimo parágrafo.',
  };
  const html = renderToString(noticeModal(elevator, notice).body);

  // Um parágrafo por bloco do texto e, dentro de cada um, uma linha nova por linha.
  assert.match(
    html,
    /<div class="letter-body"><p>Primeiro parágrafo\.<\/p><p><strong>Elevador:<\/strong> 01\.05\.0285<br\/><strong>Morada:<\/strong> Rua da Pega 14<\/p><p>Último parágrafo\.<\/p><\/div>/,
  );
});

test('no texto do aviso, os rótulos e as datas ficam a negrito', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: '5',
    elevator: '01.05.0285',
    date: '2026-12-06',
    type: 'Automático',
    subject: 'Correção da inspeção reprovada confirmada',
    recipients: 'Condomínio da Pega',
    body:
      'A Elevar, Lda. confirmou a 06/12/2026 a correção.\n\n' +
      'Elevador: 01.05.0285\nMorada: Rua da Pega 14\n\n' +
      'Correções indicadas pela empresa de manutenção:\nIluminação reparada.\n\n' +
      'Pode pedir a reinspeção até 27/12/2026.',
  };
  const html = renderToString(noticeModal(elevator, notice).body);

  assert.match(html, /<strong>Elevador:<\/strong> 01\.05\.0285/);
  assert.match(html, /<strong>Morada:<\/strong> Rua da Pega 14/);
  assert.match(html, /<strong>Correções indicadas pela empresa de manutenção:<\/strong>/);
  assert.match(html, /<strong>06\/12\/2026<\/strong>/);
  assert.match(html, /<strong>27\/12\/2026<\/strong>/);
  // O resto do texto fica normal.
  assert.match(html, /Iluminação reparada\./);
  assert.doesNotMatch(html, /<strong>Iluminação/);
});

test('o texto escrito pela manutenção não leva negritos', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: '5',
    elevator: '01.05.0285',
    date: '2026-12-06',
    type: 'Automático',
    subject: 'Correção da inspeção reprovada confirmada',
    recipients: 'Condomínio da Pega',
    body:
      'Elevador: 01.05.0285\n\n' +
      'Correções indicadas pela empresa de manutenção:\n' +
      'Nota: trocado o cabo\nPeça encomendada a 05/12/2026\n\n' +
      'Pode pedir a reinspeção até 27/12/2026.',
  };
  const html = renderToString(noticeModal(elevator, notice).body);

  // O título do bloco é do sistema; as linhas a seguir foram escritas pela manutenção.
  assert.match(html, /<strong>Correções indicadas pela empresa de manutenção:<\/strong>/);
  assert.match(html, /<br\/>Nota: trocado o cabo<br\/>Peça encomendada a 05\/12\/2026<\/p>/);
  assert.doesNotMatch(html, /<strong>Nota:/);
  assert.doesNotMatch(html, /<strong>05\/12\/2026/);
  // O resto do texto do sistema mantém os negritos.
  assert.match(html, /<strong>Elevador:<\/strong>/);
  assert.match(html, /<strong>27\/12\/2026<\/strong>/);
});

test('linhas repetidas no texto do aviso aparecem todas', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: '6',
    elevator: '01.05.0285',
    date: '2026-12-06',
    type: 'Automático',
    subject: 'Assunto',
    recipients: 'Condomínio da Pega',
    body: 'Porta reparada.\nPorta reparada.\n\nPorta reparada.\nPorta reparada.',
  };
  const html = renderToString(noticeModal(elevator, notice).body);

  assert.equal(html.match(/Porta reparada\./g).length, 4);
});

test('o ofício simulado mantém o texto do modelo', () => {
  const elevator = toElevator(apiElevator());
  const notice = {
    id: 'AV-001',
    elevator: '01.05.0079',
    date: '2026-11-02',
    type: 'Manual',
    subject: 'Necessidade de inspeção',
    recipients: 'Condomínio Edifício Ria',
  };
  const html = renderToString(noticeModal(elevator, notice).body);
  assert.match(html, /identificou a necessidade/);
  // O texto do modelo não diz qual é o elevador: o quadro fica.
  assert.match(html, /class="summary"/);
});

test('um id não numérico mostra elevador não encontrado', () => {
  assert.match(render('gestor', '/historico/abc'), /Elevador não encontrado/);
  assert.match(render('proprietario', '/detalhes/01.05.0079'), /Elevador não encontrado/);
});

test('enquanto a ficha carrega, o título diz que está a carregar', () => {
  assert.match(render('gestor', '/historico/1'), /A carregar elevador…/);
});

test('a ficha abre-se pelo id da API a partir da referência', async () => {
  const { detailId } = await import('@/features/elevators/links');
  const items = [{ id: '01.05.0079', key: 12 }];
  assert.equal(detailId('01.05.0079', items), '12');
  // Sem correspondência (ou antes de a lista carregar), fica a referência.
  assert.equal(detailId('01.05.0999', items), '01.05.0999');
  assert.equal(detailId('01.05.0079', null), '01.05.0079');
});
