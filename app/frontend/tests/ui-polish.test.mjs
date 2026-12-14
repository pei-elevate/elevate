import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { test } from 'vitest';
import { Button } from '@/shared/ui/Button';
import { Select } from '@/shared/ui/Select';
import { SortHeader } from '@/shared/ui/SortHeader';

// Filtro «Situação», seta da ordenação e tipos de botão (componentes partilhados).

const render = (type, props, children) => renderToString(createElement(type, props, children));

test('o tipo do botão só muda a classe do fundo', () => {
  assert.match(render(Button, {}, 'Cancelar'), /class="button"/);
  assert.match(render(Button, { variant: 'primary' }, 'Guardar'), /class="button primary"/);
  assert.match(render(Button, { variant: 'danger' }, 'Rejeitar'), /class="button danger"/);
  assert.match(
    render(Button, { variant: 'primary', className: 'nowrap' }, 'Confirmar'),
    /class="button primary nowrap"/,
  );
  assert.match(render(Button, {}, 'Fechar'), /type="button"/);
});

const select = (props) =>
  render(Select, {
    label: 'Situação',
    value: '',
    onChange: () => {},
    options: ['Todas'],
    ...props,
  });

test('o filtro em linha tem classe própria e os outros ficam como estavam', () => {
  assert.match(select({}), /<label class="filter">Situação<select/);
  assert.match(select({ inline: true }), /<label class="filter filter-inline">Situação<select/);
});

const header = (sort, dir) =>
  renderToString(
    createElement(
      'table',
      null,
      createElement(
        'thead',
        null,
        createElement(
          'tr',
          null,
          createElement(SortHeader, {
            label: 'Válido até',
            field: 'valid_until',
            sort,
            dir,
            onSort() {},
          }),
        ),
      ),
    ),
  );

test('a seta da ordenação é a mesma nos três estados; muda só o aria-sort', () => {
  const none = header(undefined, undefined);
  const asc = header('valid_until', 'asc');
  const desc = header('valid_until', 'desc');

  assert.match(none, /aria-sort="none"/);
  assert.match(asc, /aria-sort="ascending"/);
  assert.match(desc, /aria-sort="descending"/);

  // Os dois triângulos estão sempre lá, com o mesmo tamanho: a coluna não muda de largura.
  const arrow = (html) => html.match(/<svg[\s\S]*<\/svg>/)[0];
  assert.equal(arrow(none), arrow(asc));
  assert.equal(arrow(asc), arrow(desc));
  assert.match(arrow(none), /class="sort-up"[\s\S]*class="sort-down"/);
  assert.match(arrow(none), /aria-hidden="true"/);
  assert.doesNotMatch(none, /[↕▲▼]/);
});
