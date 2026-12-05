// @vitest-environment jsdom
// A pesquisa que abre a partir da lupa, usada nas listas.
import assert from 'node:assert/strict';
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, test } from 'vitest';
import { Search } from '@/shared/ui/Search';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root;
let container;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  root = undefined;
});

function Harness({ initial }) {
  const [value, setValue] = useState(initial);
  return createElement('div', null, [
    createElement(Search, { key: 'search', value, onChange: setValue }),
    createElement('output', { key: 'value' }, value),
    createElement('button', { key: 'other', type: 'button' }, 'Outro'),
  ]);
}

function mount(initial = '') {
  act(() => {
    root = createRoot(container);
    root.render(createElement(Harness, { initial }));
  });
}

const toggle = () => container.querySelector('.search-toggle');
const input = () => container.querySelector('input[type="search"]');
const clear = () => container.querySelector('.search-clear');
const value = () => container.querySelector('output').textContent;
const isOpen = () => toggle().getAttribute('aria-expanded') === 'true';

/** Escreve na pesquisa como o utilizador, para o React ver a alteração. */
function type(text) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input(), text);
  act(() => input().dispatchEvent(new Event('input', { bubbles: true })));
}

test('começa fechada e abre na lupa, com o cursor na pesquisa', () => {
  mount();
  assert.equal(isOpen(), false);
  assert.equal(input().placeholder, 'Referência, morada ou entidade');

  act(() => toggle().click());

  assert.equal(isOpen(), true);
  assert.equal(document.activeElement, input());
});

test('com uma pesquisa já feita, começa aberta', () => {
  mount('Gravito');

  assert.equal(isOpen(), true);
  assert.equal(input().value, 'Gravito');
});

test('o botão de apagar limpa a pesquisa e mantém-na aberta', () => {
  mount();
  act(() => toggle().click());
  assert.equal(clear(), null);

  type('Gravito');
  assert.equal(value(), 'Gravito');
  act(() => clear().click());

  assert.equal(value(), '');
  assert.equal(isOpen(), true);
  assert.equal(document.activeElement, input());
});

test('Escape limpa, fecha e devolve o foco à lupa', () => {
  mount();
  act(() => toggle().click());
  type('Gravito');

  act(() => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

  assert.equal(value(), '');
  assert.equal(isOpen(), false);
  assert.equal(document.activeElement, toggle());
});

test('a lupa com a pesquisa aberta limpa e fecha', () => {
  mount('Gravito');

  act(() => toggle().click());

  assert.equal(value(), '');
  assert.equal(isOpen(), false);
});

test('sair da pesquisa vazia fecha-a; com texto, fica aberta', () => {
  mount();
  act(() => toggle().click());
  act(() => container.querySelector('button:not(.search-toggle)').focus());
  assert.equal(isOpen(), false);

  act(() => toggle().click());
  type('Gravito');
  act(() => container.querySelector('button:not(.search-toggle):not(.search-clear)').focus());
  assert.equal(isOpen(), true);
});
