// @vitest-environment jsdom
// A moldura da app: menu, troca de perfil, ajuda, sair e a janela de diálogo.
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { createRoutes } from '@/app/App';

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
  // Todas as listas vêm vazias da API.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('[]', { status: 200 })),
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

async function mount(role = 'gestor', path = '/painel') {
  const router = createMemoryRouter(createRoutes(role), { initialEntries: [path] });
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(RouterProvider, { router }));
  });

  return router;
}

const $ = (selector) => container.querySelector(selector);
const dialog = () => $('dialog');

function button(label, scope = container) {
  const found = [...scope.querySelectorAll('button')].find((b) => b.textContent.includes(label));
  assert.ok(found, `botão «${label}» em falta`);

  return found;
}

async function click(target) {
  await act(async () => target.click());
}

test('o link para saltar leva o foco para o conteúdo', async () => {
  await mount();

  await click($('.skip-link'));

  assert.equal(document.activeElement, $('main'));
});

test('o menu abre no botão e fecha no fundo escurecido', async () => {
  await mount();
  const toggle = $('.menu-toggle');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal($('.scrim'), null);

  await click(toggle);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(toggle.getAttribute('aria-label'), 'Fechar menu');
  assert.ok($('.sidebar').classList.contains('open'));

  await click($('.scrim'));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
});

test('trocar de perfil abre a primeira página desse perfil', async () => {
  const router = await mount();
  const select = $('#profile');

  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(
    select,
    'inspecao',
  );
  await act(async () => select.dispatchEvent(new Event('change', { bubbles: true })));

  assert.equal(router.state.location.pathname, '/atribuidas');
  assert.equal($('#profile').value, 'inspecao');
});

test('o logótipo volta à primeira página do perfil', async () => {
  const router = await mount('gestor', '/pedidos');

  await click($('.brand'));

  assert.equal(router.state.location.pathname, '/painel');
});

test('a ajuda abre numa janela que se fecha no ×', async () => {
  await mount();

  await click(button('Ajuda', $('.sidebar')));
  assert.equal(dialog().open, true);
  assert.match(dialog().textContent, /Ajuda ao protótipo/);
  // Sem nada para confirmar, só há o botão Fechar.
  assert.equal(dialog().querySelector('.form-actions').textContent, 'Fechar');

  await click($('.close-dialog'));
  assert.equal(dialog().open, false);
});

test('sair pede confirmação; cancelar mantém a página', async () => {
  const router = await mount();

  await click(button('Sair', $('.sidebar')));
  assert.match(dialog().textContent, /Sair da demonstração/);
  await click(button('Cancelar', dialog()));

  assert.equal(dialog().open, false);
  assert.equal(router.state.location.pathname, '/painel');
});

test('sair leva à escolha de perfil, e daí a qualquer perfil', async () => {
  const router = await mount();

  await click(button('Sair', $('.sidebar')));
  await click(button('Sair', dialog()));
  assert.match($('main').textContent, /Escolher perfil/);

  await click(button('Empresa de inspeção', $('.profile-grid')));
  assert.equal(router.state.location.pathname, '/atribuidas');
});

test('mudar de página fecha a janela aberta', async () => {
  const router = await mount();
  await click(button('Ajuda', $('.sidebar')));
  assert.equal(dialog().open, true);

  await act(async () => router.navigate('/perfis'));

  assert.equal(dialog().open, false);
  assert.equal($('#dialog-title').textContent, '');
});

test('fechar a janela com Escape limpa-a', async () => {
  await mount();
  await click(button('Ajuda', $('.sidebar')));

  await act(async () => dialog().dispatchEvent(new Event('cancel')));

  assert.equal(dialog().open, false);
  assert.equal($('#dialog-title').textContent, '');
});
