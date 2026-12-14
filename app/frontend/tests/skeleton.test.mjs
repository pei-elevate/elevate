import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { test } from 'vitest';
import { MaintenanceRowsSkeleton } from '@/features/inspections/MaintenanceRowsSkeleton';
import { RequestCardsSkeleton } from '@/features/inspections/RequestCardsSkeleton';
import { Metric, metricValue } from '@/shared/ui/Metric';
import {
  expectedRows,
  Loading,
  SkeletonButton,
  SkeletonPagination,
  SkeletonDetail,
  SkeletonTable,
  Txt,
} from '@/shared/ui/Skeleton';

const root = new URL('../', import.meta.url);

test('o leitor de ecrã ouve o texto e salta o esqueleto', () => {
  const html = renderToString(
    createElement(Loading, { label: 'A carregar pedidos…' }, createElement(RequestCardsSkeleton)),
  );

  assert.match(html, /role="status"/);
  assert.match(html, /<span class="sr-only">A carregar pedidos…<\/span>/);
  // Escondido do leitor de ecrã e fora do teclado (inert).
  assert.match(html, /<div aria-hidden="true" inert="">/);
});

test('a tabela a carregar tem os cabeçalhos verdadeiros e as linhas de exemplo alternadas', () => {
  const html = renderToString(
    createElement(SkeletonTable, {
      headers: ['Processo / data', { label: 'Válido até', field: 'valid_until' }],
      row: [
        { 'Processo / data': createElement(Txt, null, '2026/0369') },
        { 'Processo / data': createElement(Txt, null, '2026/0377') },
      ],
      rows: 3,
    }),
  );

  assert.match(html, /<th scope="col">Processo \/ data<\/th>/);
  assert.match(html, /<th scope="col">Válido até<\/th>/);
  assert.equal(html.match(/<tr>/g).length, 1 + 3);
  // As linhas de exemplo alternam, e a coluna sem exemplo leva uma data.
  assert.deepEqual(html.match(/2026\/03\d\d/g), ['2026/0369', '2026/0377', '2026/0369']);
  assert.equal(html.match(/00\/00\/0000/g).length, 3);
  // O texto de exemplo é transparente e pintado de cinzento (bone-text).
  assert.match(html, /<span class="bone-text">2026\/0369<\/span>/);
});

test('cada esqueleto tem o número de elementos pedido', () => {
  const count = (html, cls) => html.match(new RegExp(`class="${cls}"`, 'g'))?.length ?? 0;

  assert.equal(
    count(renderToString(createElement(RequestCardsSkeleton, { count: 4 })), 'panel request-card'),
    4,
  );
  assert.equal(
    count(
      renderToString(createElement(MaintenanceRowsSkeleton, { count: 2, kind: 'deadline' })),
      'deadline-row',
    ),
    2,
  );
  const detail = renderToString(
    createElement(SkeletonDetail, {
      title: 'Dados do pedido',
      items: [
        ['N.º de processo', '2026/0369'],
        ['Morada', 'Rua Direita 64'],
      ],
    }),
  );
  assert.equal((detail.match(/<dt>/g) ?? []).length, 2);
  assert.match(detail, /<span class="bone-text">Rua Direita 64<\/span>/);
});

test('com «reduzir movimento», o brilho para', async () => {
  const css = await readFile(new URL('src/app/styles/skeleton.css', root), 'utf8');
  // Só o bloco da media query: a regra tem de estar lá dentro, não noutro sítio do ficheiro.
  const reduced = css.match(/@media \(prefers-reduced-motion: reduce\) \{\n([\s\S]*?)\n\}/);

  assert.ok(reduced, 'há um bloco para «reduzir movimento»');
  assert.match(reduced[1], /\.bone-text \{\s*animation: none;\s*\}/);
  assert.match(css, /\.bone-text \{[^}]*animation: bone-shine/);
  const index = await readFile(new URL('src/app/styles/index.css', root), 'utf8');
  assert.match(index, /@import '\.\/skeleton\.css';/);
});

test('um contador a carregar mostra um número de exemplo escondido e o texto para o leitor de ecrã', () => {
  const loading = renderToString(
    createElement(Metric, { label: 'Agendadas', value: undefined, description: 'x' }),
  );
  assert.match(loading, /<span class="sr-only">A carregar…<\/span>/);
  assert.match(loading, /<span aria-hidden="true"><span class="bone-text">00<\/span><\/span>/);
  assert.doesNotMatch(loading, /<strong>0<\/strong>/);

  const loaded = renderToString(
    createElement(Metric, { label: 'Agendadas', value: 0, description: 'x' }),
  );
  assert.match(loaded, /<strong>0<\/strong>/);
});

test('o valor de um contador: a carregar, falhado, sem nenhum e com valor', () => {
  const pick = (c) => c.byStatus.Agendado;

  assert.equal(metricValue(undefined, pick), undefined);
  assert.equal(metricValue(null, pick), '—');
  assert.equal(metricValue({ byStatus: {} }, pick), 0);
  assert.equal(metricValue({ byStatus: { Agendado: 3 } }, pick), 3);
});

test('o esqueleto tem as linhas que a página da lista vai ter', () => {
  // Sem o total (ainda não se sabe, ou a lista está filtrada): cinco, ou menos se a página for
  // mais pequena.
  assert.equal(expectedRows(undefined, 1, 10), 5);
  assert.equal(expectedRows(null, 1, 10), 5);
  assert.equal(expectedRows(undefined, 1, 3), 3);
  // Com o total: as da página pedida, e uma linha (a da mensagem) numa lista vazia.
  assert.equal(expectedRows(4, 1, 5), 4);
  assert.equal(expectedRows(14, 1, 10), 10);
  assert.equal(expectedRows(14, 2, 10), 4);
  assert.equal(expectedRows(0, 1, 10), 1);
});

test('a navegação entre páginas só aparece no esqueleto se a lista tiver mais do que uma', () => {
  const nav = (total) => renderToString(createElement(SkeletonPagination, { total, size: 10 }));

  assert.equal(nav(undefined), '');
  assert.equal(nav(10), '');
  const html = nav(14);
  assert.match(html, /<nav class="pagination" aria-hidden="true" inert="">/);
  assert.match(html, /1–10 de 14/);
  // A anterior, as páginas 1 e 2 e a seguinte.
  assert.equal(html.match(/class="pagination-button/g).length, 4);
});

test('os botões de exemplo ficam fora do teclado', () => {
  const html = renderToString(createElement(SkeletonButton, null, 'Agendar'));
  assert.match(
    html,
    /<button type="button" tabindex="-1" class="button bone-solid">Agendar<\/button>/,
  );
});
