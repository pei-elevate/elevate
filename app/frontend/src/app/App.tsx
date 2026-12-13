import { useEffect, useRef, useState } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { Page } from '@/app/Page';
import { PrototypeProvider, usePrototype } from '@/app/state';
import type { Modal } from '@/app/state';
import { navigation } from '@/app/navigation';
import { roles } from '@/shared/auth/roles';
import type { Role } from '@/shared/auth/roles';

/** Classes da janela: o resultado leva o tom (success/danger); os outros, bare e danger. */
function dialogClass(modal: Modal | null) {
  if (modal?.kind === 'result') return `result ${modal.tone}`;
  if (modal?.kind === 'content' && modal.bare) return 'bare';
  if (modal?.kind === 'confirm') return modal.tone;

  return undefined;
}

function Interface() {
  const s = usePrototype();
  const { modal } = s;
  const [menu, setMenu] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { role, page } = s.route;
  const names: Record<Role, string> = {
    proprietario: 'Condomínio Edifício Ria',
    manutencao: 'Elevar, Lda.',
    urbanismo: 'Ana Rodrigues',
    gestor: 'Augusta Jesus',
    inspecao: 'Inspeave, Lda.',
  };
  useEffect(() => {
    // Um modal pode substituir outro já aberto (ex.: confirmação seguida do resultado).
    if (s.modal) {
      if (!dialog.current?.open) dialog.current?.showModal();
      // No resultado, o foco vai para «Fechar»: é a única ação, e o botão da confirmação que o
      // abriu já não existe.
      if (s.modal.kind === 'result')
        dialog.current?.querySelector<HTMLElement>('.form-actions .button')?.focus();
    } else dialog.current?.close();
  }, [s.modal]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a rota é o gatilho, fecha o menu móvel quando a página muda
  useEffect(() => {
    setMenu(false);
  }, [s.route.role, s.route.page, s.route.id]);
  const badges: Record<string, number> = {
    validacoes: s.pendingRegistrations?.length ?? 0,
    'nao-registados': s.permits?.filter((p) => p.status !== 'registered').length ?? 0,
    // As reprovadas por corrigir, contadas no servidor.
    reprovadas: s.failedPending ?? 0,
    // Os atribuídos por concluir e os por agendar, contados no servidor.
    atribuidas: s.counts
      ? s.counts.assigned.total - (s.counts.assigned.byStatus.Concluído ?? 0)
      : 0,
    agendar: s.counts?.assigned.byStatus['Por agendar'] ?? 0,
  };

  function help() {
    s.setModal({
      kind: 'content',
      title: 'Ajuda ao protótipo',
      body: (
        <>
          <p>
            Use o menu lateral para navegar. Pode pesquisar tabelas, registar elevadores e
            reclamações, analisar registos, agendar inspeções e submeter resultados.
          </p>
          <p>
            Para testar outro interveniente, escolha o perfil no rodapé do menu. As alterações são
            partilhadas entre perfis durante esta sessão.
          </p>
          <p>
            Os campos com * são obrigatórios. Os documentos aceites são PDF até 10 MB. Ao cancelar
            um formulário com alterações, pode confirmar se pretende descartá-las.
          </p>
          <Banner>
            Dados fictícios. Não há autenticação, envio de mensagens ou gravação num servidor.
            Recarregar a página repõe os dados iniciais.
          </Banner>
        </>
      ),
    });
  }

  return (
    <div className="app-shell">
      {/* biome-ignore lint/a11y/useValidAnchor: link para saltar para o conteúdo; o href funciona sem JavaScript e o onClick só move o foco */}
      <a
        className="skip-link"
        href="#conteudo"
        onClick={(e) => {
          e.preventDefault();
          s.main.current?.focus();
        }}
      >
        Saltar para o conteúdo
      </a>
      <header className="mobile-topbar">
        <img src="/assets/logo.png" alt="Elevate" />
        <button
          className="menu-toggle"
          onClick={() => setMenu(!menu)}
          aria-expanded={menu}
          aria-controls="navigation"
          aria-label={menu ? 'Fechar menu' : 'Abrir menu'}
        >
          <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
            {menu ? (
              <path
                d="M5 5l12 12M17 5L5 17"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            ) : (
              <path
                d="M3 6h16M3 11h16M3 16h16"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            )}
          </svg>
        </button>
      </header>
      {menu && <button className="scrim" aria-label="Fechar menu" onClick={() => setMenu(false)} />}
      <aside className={`sidebar ${menu ? 'open' : ''}`} id="navigation">
        <button
          className="brand"
          onClick={() => s.go(navigation[role][0][0])}
          aria-label="Elevate — início"
        >
          <img src="/assets/logo.png" alt="Elevate" width={132} height={43} />
        </button>
        <nav aria-label="Navegação principal">
          {navigation[role].map(([slug, label, icon]) => {
            const active =
              page === slug ||
              ((page === 'detalhes' || page === 'historico' || page === 'dados') &&
                (slug === 'elevadores' || slug === 'cadastro')) ||
              // Submeter resultado parte das inspeções atribuídas.
              (page === 'resultado' && slug === 'atribuidas') ||
              (page === 'reclamacao' && slug === 'reclamacoes');
            return (
              <button
                key={slug}
                className={`nav-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => s.go(slug)}
              >
                <Icon name={icon} />
                <span>{label}</span>
                {!!badges[slug] && <span className="nav-count">{badges[slug]}</span>}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="profile-switch">
            <label htmlFor="profile">Perfil de demonstração</label>
            <select
              id="profile"
              value={role}
              onChange={(e) => {
                const next = e.target.value as Role;
                s.go(navigation[next][0][0], '', next);
              }}
            >
              {Object.entries(roles).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="identity">
            <strong>{names[role]}</strong>
          </div>
          <button className="nav-item" onClick={help}>
            <span className="help-icon" aria-hidden="true">
              ?
            </span>
            <span>Ajuda</span>
          </button>
          <button
            className="nav-item"
            onClick={() =>
              s.confirm(
                'Sair da demonstração',
                'Pretende voltar à escolha de perfil? Os dados de exemplo mantêm-se até recarregar a página.',
                () => s.go('perfis'),
                'Sair',
              )
            }
          >
            <Icon name="logout" />
            <span>Sair</span>
          </button>
        </div>
      </aside>
      <main ref={s.main} id="conteudo" tabIndex={-1} key={`${role}/${page}/${s.route.id}`}>
        {page === 'perfis' ? (
          <>
            <h1>Escolher perfil</h1>
            <p>Selecione o interveniente que pretende explorar.</p>
            <div className="profile-grid">
              {Object.entries(roles).map(([value, label]) => (
                <Button
                  key={value}
                  onClick={() => s.go(navigation[value as Role][0][0], '', value as Role)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </>
        ) : (
          // Cada página e perfil começa do zero: as listas no servidor voltam a pedir os dados.
          <Page key={`${s.route.role}/${s.route.page}`} />
        )}
        <footer className="page-footer">
          <span>© 2026 Câmara Municipal de Aveiro</span>
          <span>Elevate · Gestão de elevadores</span>
        </footer>
      </main>
      <dialog
        ref={dialog}
        className={dialogClass(modal)}
        aria-labelledby="dialog-title"
        aria-describedby={modal?.kind === 'result' ? 'dialog-body' : undefined}
        onCancel={s.closeModal}
        // O «close» chega depois do fecho; se entretanto se abriu outra janela (ex.: o resultado
        // de uma confirmação), o evento é da anterior e não fecha a nova.
        onClose={() => {
          if (!dialog.current?.open) s.closeModal();
        }}
      >
        <div className="dialog-header">
          <h2 id="dialog-title">{modal?.title}</h2>
          <button className="close-dialog" aria-label="Fechar janela" onClick={s.closeModal}>
            ×
          </button>
        </div>
        <div className="dialog-body" id="dialog-body">
          {modal?.kind === 'result' && (
            <span className="result-icon" aria-hidden="true">
              {modal.tone === 'success' ? '✓' : '✕'}
            </span>
          )}
          {modal?.body}
        </div>
        {modal?.kind === 'confirm' ? (
          <div className="form-actions">
            <Button onClick={s.closeModal}>Cancelar</Button>
            <Button
              className="primary"
              onClick={() => {
                s.setModal(null);
                modal.confirm();
              }}
            >
              {modal.label}
            </Button>
          </div>
        ) : (
          !(modal?.kind === 'content' && modal.bare) && (
            <div className="form-actions">
              <Button
                className={modal?.kind === 'result' ? 'primary' : undefined}
                onClick={s.closeModal}
              >
                Fechar
              </Button>
            </div>
          )
        )}
      </dialog>
    </div>
  );
}

/**
 * Rotas da app. Uma só rota apanha todos os caminhos: a página é escolhida em Page a partir de
 * `/página/id`. Usa-se um data router (createBrowserRouter) porque o aviso de alterações por
 * guardar ao voltar atrás no browser precisa de useBlocker.
 */
export function createRoutes(initialRole?: Role) {
  return [
    {
      path: '*',
      element: (
        <PrototypeProvider initialRole={initialRole}>
          <Interface />
        </PrototypeProvider>
      ),
    },
  ];
}

// Criado uma só vez, na primeira renderização (no módulo, quebraria os testes sem browser).
let router: ReturnType<typeof createBrowserRouter> | undefined;

export default function App() {
  router ??= createBrowserRouter(createRoutes());

  return <RouterProvider router={router} />;
}
