import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useBlocker, useLocation, useNavigate } from 'react-router';
import type { ReactNode } from 'react';
import { navigation } from '@/app/navigation';
import { complaints as seedComplaints } from '@/features/complaints/mocks';
import {
  canResolveComplaint as canResolveComplaintRule,
  resolveComplaint as resolveComplaintRule,
} from '@/features/complaints/rules';
import {
  elevators as seedElevators,
  registrations as seedRegistrations,
} from '@/features/elevators/mocks';
import {
  listPendingRegistrations,
  listSubmittedRegistrations,
  load,
} from '@/features/elevators/api';
import type { ApiRegistration } from '@/features/elevators/api';
import { DocumentLink, SummaryReport } from '@/features/inspections/InspectionReport';
import { getAssignedCounts, loadRecentRequests } from '@/features/inspections/api';
import type { RequestCounts } from '@/features/inspections/api';
import { countPendingFailed } from '@/features/inspections/failed';
import type { Request as InspectionRequest } from '@/features/inspections/types';
import { requests as seedRequests } from '@/features/inspections/mocks';
import { elevatorNotices as seedElevatorNotices } from '@/features/notices/mocks';
import type { ElevatorNotice } from '@/features/notices/types';
import { listPermits } from '@/features/permits/api';
import type { ApiPermit } from '@/features/permits/api';
import { urbanNotices as seedUrbanNotices } from '@/features/permits/mocks';
import { reconcileNotices } from '@/features/permits/rules';
import { roles } from '@/shared/auth/roles';
import type { Role } from '@/shared/auth/roles';
import { Banner } from '@/shared/ui/Banner';

export type Origin = { page: string; label: string };

export type DashboardView = { view: string; month: string };

const unsaved = 'Existem alterações por guardar. Pretende sair e descartá-las?';

/** Se a entrada do histórico com este estado tem antes dela uma página da app (ver `go`). */
function hasPrevious(state: unknown) {
  return (state as { back?: boolean } | null)?.back === true;
}

/**
 * Página e identificador a partir do caminho (`/página/id`). O perfil não está no endereço:
 * viaja no estado de cada entrada do histórico, por isso voltar atrás e recarregar repõem o
 * perfil com que se lá esteve. Sem perfil guardado, usa-se `fallback`.
 */
export function readRoute(pathname: string, state: unknown, fallback: Role) {
  const saved = (state as { role?: string } | null)?.role;
  const role: Role = saved && Object.hasOwn(roles, saved) ? (saved as Role) : fallback;
  // O id pode conter «/» (ex.: 2026/0377), codificado como %2F.
  const [, p, ...rest] = pathname.split('/');
  let decoded = '';

  try {
    decoded = decodeURIComponent(rest.join('/'));
  } catch {
    decoded = '';
  }

  return { role, page: p || navigation[role][0][0], id: decoded };
}

// Páginas (`route.page`) que mostram cada lista da app: só ao chegar a uma delas é que a lista
// volta a ser pedida, e não a cada navegação.
const pendingPages = ['validacoes', 'nao-registados'];
const permitPages = ['validacoes', 'avisos', 'nao-registados', 'novo-aviso'];
const submittedPages = ['elevadores', 'registar'];
const assignedPages = ['atribuidas', 'agendar'];
const failedPages = ['reprovadas'];

/**
 * Conta as chegadas a uma página que mostra uma lista: começa em 0 e sobe 1 por cada entrada
 * numa dessas páginas vinda de fora delas (ou logo na primeira renderização, se a app abrir
 * numa delas). A pesquisa, os filtros e a paginação mudam só o `?`, por isso não contam.
 */
function useVisits(page: string, pages: readonly string[]) {
  const inside = pages.includes(page);
  const [seen, setSeen] = useState(inside);
  const [visits, setVisits] = useState(inside ? 1 : 0);

  if (inside !== seen) {
    setSeen(inside);
    if (inside) setVisits((n) => n + 1);
  }

  return visits;
}

type SavedRequests = { role: Role; items: InspectionRequest[] };

function useModel(initialRole: Role) {
  const location = useLocation();
  const navigate = useNavigate();
  // Até haver autenticação, o perfil escolhido fica no histórico do browser (não no endereço).
  const { pathname, state } = location;
  const route = useMemo(
    () => readRoute(pathname, state, initialRole),
    [pathname, state, initialRole],
  );
  // Contador que sobe quando o separador volta a estar visível: as listas da app são pedidas
  // outra vez nessa altura, para mostrar o que outros utilizadores mudaram entretanto.
  const [focusReloads, setFocusReloads] = useState(0);
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') setFocusReloads((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);
  // Chegadas às páginas que mostram cada lista; mudam o gatilho dos efeitos abaixo.
  const pendingVisits = useVisits(route.page, pendingPages);
  const submittedVisits = useVisits(route.page, submittedPages);
  const assignedVisits = useVisits(route.page, assignedPages);
  const failedVisits = useVisits(route.page, failedPages);
  const permitVisits = useVisits(route.page, permitPages);
  const [elevators, setElevators] = useState(seedElevators);
  const [requests, setRequests] = useState(seedRequests);
  const [complaints, setComplaints] = useState(seedComplaints);
  const [elevatorNotices, setElevatorNotices] = useState(seedElevatorNotices);
  const [registrations, setRegistrations] = useState(seedRegistrations);
  const [urbanNotices, setUrbanNotices] = useState(() =>
    reconcileNotices(seedUrbanNotices, seedRegistrations),
  );
  // Registos por validar, vindos da API: o ecrã de validação, o menu e o painel do gestor
  // mostram os mesmos. null enquanto carregam.
  const [pendingRegistrations, setPendingRegistrations] = useState<ApiRegistration[] | null>(null);
  const [pendingError, setPendingError] = useState(false);
  const [pendingReloads, setPendingReloads] = useState(0);
  // Registos que a empresa de manutenção submeteu e ainda não deram elevador (por validar e
  // rejeitados), vindos da API. null enquanto carregam.
  const [submittedRegistrations, setSubmittedRegistrations] = useState<ApiRegistration[] | null>(
    null,
  );
  const [submittedError, setSubmittedError] = useState(false);
  const [submittedReloads, setSubmittedReloads] = useState(0);
  // Alvarás vindos da API, com o estado calculado no backend: o Urbanismo e o gestor veem
  // os mesmos. null enquanto carregam.
  const [permits, setPermits] = useState<ApiPermit[] | null>(null);
  const [permitsError, setPermitsError] = useState(false);
  const [permitsReloads, setPermitsReloads] = useState(0);
  // Contagens dos pedidos atribuídos à empresa de inspeção, para os contadores do menu.
  // Guardadas com o perfil, como os pedidos recentes; null enquanto carregam.
  const [savedCounts, setSavedCounts] = useState<{
    role: Role;
    assigned: RequestCounts;
  } | null>(null);
  const counts = savedCounts?.role === route.role ? { assigned: savedCounts.assigned } : null;
  const [countsReloads, setCountsReloads] = useState(0);
  // Pedidos mais recentes do perfil, para o painel (com o resultado dos concluídos). Guardados
  // com o perfil, como os acima. null enquanto carregam.
  const [savedRecent, setSavedRecent] = useState<SavedRequests | null>(null);
  const recentRequests = savedRecent?.role === route.role ? savedRecent.items : null;
  const [recentError, setRecentError] = useState(false);
  const [recentReloads, setRecentReloads] = useState(0);
  // Avisos do botão «Enviar aviso de inspeção», ainda simulados: ficam até recarregar.
  const [simulatedNotices, setSimulatedNotices] = useState<ElevatorNotice[]>([]);
  // Reprovadas por corrigir, para o contador do menu da manutenção e do gestor (ELEV-62).
  // Guardadas com o perfil, como as contagens acima; null enquanto carregam.
  const [savedFailedPending, setSavedFailedPending] = useState<{
    role: Role;
    count: number;
  } | null>(null);
  const failedPending = savedFailedPending?.role === route.role ? savedFailedPending.count : null;
  const [failedPendingReloads, setFailedPendingReloads] = useState(0);
  // Página de onde se partiu, para o breadcrumb poder voltar a ela (ex.: painel → detalhes).
  const [origin, setOrigin] = useState<Origin | null>(null);
  // Vista do painel (tabela ou calendário, mês, pesquisa), mantida ao voltar de outra página.
  const [dashboardView, setDashboardView] = useState<Partial<Record<Role, DashboardView>>>({});
  const [modal, setModalState] = useState<Modal | null>(null);
  // A janela aberta agora, para as respostas da API que chegam depois (o estado ficaria antigo).
  const shown = useRef<Modal | null>(null);
  // Resultados que chegaram com outra janela aberta: aparecem, por ordem, quando ela fechar.
  const waiting = useRef<Modal[]>([]);
  // Conta as mudanças de página ou de perfil: um resultado que chega depois de sair é descartado.
  const visits = useRef(0);
  const setModal = useCallback((next: Modal | null) => {
    shown.current = next;
    setModalState(next);
  }, []);
  const dirty = useRef(false);
  const previous = useRef(location.key);
  const previousPage = useRef(`${route.role}${location.pathname}`);
  const main = useRef<HTMLElement>(null);
  // Voltar e avançar no browser com alterações por guardar pedem confirmação
  // (as navegações da própria app já perguntam em go()).
  const blocker = useBlocker(({ historyAction }) => historyAction === 'POP' && dirty.current);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;

    if (window.confirm(unsaved)) blocker.proceed();
    else blocker.reset();
  }, [blocker]);
  useEffect(() => {
    // Primeira página: nada a fazer.
    if (previous.current === location.key) return;

    dirty.current = false;
    previous.current = location.key;
    // Pesquisa, filtros e página mudam só o ?: continua-se na mesma página, com o foco onde está.
    const page = `${route.role}${location.pathname}`;
    if (previousPage.current === page) return;
    previousPage.current = page;
    // Uma janela pertence à página e ao perfil onde foi aberta: ao sair, fecha-se sem correr o
    // onClose (quem saiu já escolheu para onde ir).
    visits.current += 1;
    waiting.current = [];
    setModal(null);
    requestAnimationFrame(() => {
      main.current?.querySelector<HTMLElement>('h1')?.focus();
      window.scrollTo(0, 0);
    });
  }, [location.key, location.pathname, route.role, setModal]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', unload);

    return () => window.removeEventListener('beforeunload', unload);
  }, []);
  useEffect(() => {
    document.title = `${roles[route.role]} · Elevate`;
  }, [route.role]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o perfil, as visitas à página, pendingReloads e focusReloads são gatilhos, para voltar a pedir os registos ao chegar à página, ao tentar de novo ou ao voltar ao separador
  useEffect(() => {
    // Só o gestor municipal pode ver os registos por validar.
    if (route.role !== 'gestor') return;

    let cancelled = false;
    setPendingError(false);
    listPendingRegistrations(route.role)
      .then((items) => {
        if (!cancelled) setPendingRegistrations(items);
      })
      .catch(() => {
        if (!cancelled) setPendingError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [route.role, pendingVisits, pendingReloads, focusReloads]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o perfil, as visitas à página, submittedReloads e focusReloads são gatilhos, para voltar a pedir os registos ao chegar à página, ao tentar de novo ou ao voltar ao separador
  useEffect(() => {
    // Só a empresa de manutenção submete registos.
    if (route.role !== 'manutencao') return;

    setSubmittedError(false);

    return load(
      () => listSubmittedRegistrations(route.role),
      setSubmittedRegistrations,
      () => setSubmittedError(true),
    );
  }, [route.role, submittedVisits, submittedReloads, focusReloads]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o perfil, as visitas à página, countsReloads e focusReloads são gatilhos, para voltar a contar ao chegar à página, depois de agendar ou submeter um resultado, ou ao voltar ao separador
  useEffect(() => {
    // Só a empresa de inspeção tem pedidos atribuídos (os contadores do menu).
    const role = route.role;
    if (role !== 'inspecao') return;

    return load(
      () => getAssignedCounts(role),
      (assigned) => setSavedCounts({ role, assigned }),
      () => setSavedCounts(null),
    );
  }, [route.role, assignedVisits, countsReloads, focusReloads]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: o perfil, as visitas à página, failedPendingReloads e focusReloads são gatilhos, para voltar a contar ao chegar à página, depois de confirmar uma correção, ou ao voltar ao separador
  useEffect(() => {
    // Só a manutenção e o gestor acompanham as reprovadas.
    const role = route.role;
    if (role !== 'manutencao' && role !== 'gestor') return;

    return load(
      () => countPendingFailed(role),
      (count) => setSavedFailedPending({ role, count }),
      () => setSavedFailedPending(null),
    );
  }, [route.role, failedVisits, failedPendingReloads, focusReloads]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a página e recentReloads são gatilhos, para voltar a pedir os pedidos ao mudar de página ou ao tentar de novo
  useEffect(() => {
    // Só no painel de cada perfil (o da empresa de manutenção é a página dos elevadores).
    const role = route.role;
    const dashboard = role === 'manutencao' ? 'elevadores' : 'painel';
    if (role !== 'proprietario' && role !== 'manutencao' && role !== 'gestor') return;
    if (route.page !== dashboard) return;

    setRecentError(false);

    return loadRecentRequests(
      role,
      (items) => setSavedRecent({ role, items }),
      () => setRecentError(true),
    );
  }, [route.role, route.page, recentReloads]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: o perfil, as visitas à página, permitsReloads e focusReloads são gatilhos, para voltar a pedir os alvarás ao chegar à página, ao tentar de novo ou ao voltar ao separador
  useEffect(() => {
    // Só o Urbanismo e o gestor municipal podem ver os alvarás.
    if (route.role !== 'urbanismo' && route.role !== 'gestor') return;

    let cancelled = false;
    setPermitsError(false);
    listPermits(route.role)
      .then((items) => {
        if (!cancelled) setPermits(items);
      })
      .catch(() => {
        if (!cancelled) setPermitsError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [route.role, permitVisits, permitsReloads, focusReloads]);

  function go(
    page: string,
    id = '',
    role = route.role,
    from: Origin | null = null,
    replace = false,
  ) {
    if (dirty.current && !window.confirm(unsaved)) return;

    dirty.current = false;
    setOrigin(from);

    // Mesma página e perfil: nada muda (como no protótipo com o hash).
    if (page === route.page && id === route.id && role === route.role) return;

    // `back`: esta entrada tem antes dela uma página da app. Fica no histórico, como o perfil,
    // por isso vale para cada entrada e sobrevive a recarregar. Substituir mantém o da entrada.
    const back = replace ? hasPrevious(state) : true;
    navigate(`/${page}${id ? `/${encodeURIComponent(id)}` : ''}`, {
      state: { role, back },
      replace,
    });
  }

  /**
   * Volta à entrada anterior do histórico, se for uma página da app. Sem ela (endereço aberto à
   * mão ou recarregado na primeira página), vai para `fallback` no lugar da entrada atual:
   * acrescentá-la deixaria o «Voltar» seguinte voltar aqui, num ciclo.
   */
  function back(fallback: string, id = '') {
    if (hasPrevious(state)) navigate(-1);
    else go(fallback, id, route.role, null, true);
  }

  // Fechada uma janela, mostra o resultado seguinte que estava à espera.
  useEffect(() => {
    if (modal) return;
    const next = waiting.current.shift();
    if (next) setModal(next);
  }, [modal, setModal]);

  /**
   * Para ações que esperam pela API: chamada quando a ação começa, devolve uma função que mostra
   * o resultado só se ainda se estiver na mesma página e perfil. Se entretanto se abriu outra
   * janela, o resultado espera que ela feche; a janela que lançou a ação (ex.: o formulário da
   * correção) pode ser substituída por ele.
   */
  function modalHere() {
    const visit = visits.current;
    const owner = shown.current;

    return (next: Modal) => {
      if (visits.current !== visit) return;
      if (shown.current === null || shown.current === owner) setModal(next);
      else waiting.current.push(next);
    };
  }

  /** Fecho pedido pelo utilizador (Fechar, Esc ou ×): no resultado, corre o onClose a seguir. */
  function closeModal() {
    const after = modal?.kind === 'result' ? modal.onClose : undefined;
    setModal(null);
    after?.();
  }

  function confirm(
    title: string,
    body: ReactNode,
    action: () => void,
    label = 'Confirmar',
    tone?: 'danger',
  ) {
    setModal({ kind: 'confirm', title, body, confirm: action, label, tone });
  }

  function canResolveComplaint(id: string) {
    const complaint = complaints.find((item) => item.id === id);
    return !!complaint && canResolveComplaintRule(complaint, elevators, route.role);
  }

  function resolveComplaint(id: string) {
    if (!canResolveComplaint(id)) return;

    confirm(
      'Resolver reclamação',
      'Confirma que o problema foi resolvido?',
      () => {
        setComplaints((items) => resolveComplaintRule(items, elevators, id, route.role));
        setModal(successResult('Reclamação resolvida', 'Reclamação assinalada como resolvida.'));
      },
      'Resolver',
    );
  }

  function report(id: string, result = 'Aprovada', file?: File, bare = false) {
    const uploaded = file;
    setModal({
      kind: 'content',
      title: `Relatório — ${id}`,
      bare,
      body: (
        <>
          {uploaded ? (
            <DocumentLink file={uploaded} />
          ) : (
            <>
              <Banner>Documento de demonstração, sem validade oficial.</Banner>
              <SummaryReport id={id} result={result} />
              <p>Inspeave, Lda. · Câmara Municipal de Aveiro</p>
              <p>
                Este registo permite consultar o resultado no protótipo. Não contém um certificado
                oficial.
              </p>
              <DocumentLink
                file={
                  new File(
                    [
                      `Relatório de demonstração\nReferência: ${id}\nResultado: ${result}\nInspeave, Lda. · Câmara Municipal de Aveiro\nSem validade oficial.\n`,
                    ],
                    `relatorio-${id.replace(/\W+/g, '-')}.txt`,
                    { type: 'text/plain' },
                  )
                }
              />
            </>
          )}
        </>
      ),
    });
  }

  return {
    route,
    go,
    origin,
    back,
    dashboardView,
    setDashboardView,
    canResolveComplaint,
    resolveComplaint,
    elevators,
    setElevators,
    requests,
    setRequests,
    complaints,
    setComplaints,
    elevatorNotices,
    setElevatorNotices,
    registrations,
    setRegistrations,
    pendingRegistrations,
    setPendingRegistrations,
    pendingError,
    reloadPendingRegistrations: () => setPendingReloads((n) => n + 1),
    submittedRegistrations,
    submittedError,
    reloadSubmittedRegistrations: () => setSubmittedReloads((n) => n + 1),
    permits,
    permitsError,
    reloadPermits: () => setPermitsReloads((n) => n + 1),
    counts,
    reloadCounts: () => setCountsReloads((n) => n + 1),
    recentRequests,
    recentError,
    reloadRecentRequests: () => setRecentReloads((n) => n + 1),
    simulatedNotices,
    setSimulatedNotices,
    urbanNotices,
    setUrbanNotices,
    failedPending,
    reloadFailedPending: () => setFailedPendingReloads((n) => n + 1),
    modal,
    setModal,
    modalHere,
    closeModal,
    dirty,
    main,
    confirm,
    report,
  };
}

/**
 * A janela da app, num de três tipos:
 * - content: conteúdo para ler (ajuda, relatório, dados); `bare` tira o «Fechar» do rodapé;
 * - confirm: pergunta antes de uma ação, com Cancelar e o botão da ação;
 * - result: o resultado de uma ação, com um ícone de sucesso ou de erro; `onClose` corre
 *   quando o utilizador a fecha (ex.: um formulário volta à lista).
 */
export type Modal =
  | { kind: 'content'; title: string; body: ReactNode; bare?: boolean }
  | {
      kind: 'confirm';
      title: string;
      body: ReactNode;
      confirm: () => void;
      label: string;
      tone?: 'danger';
    }
  | {
      kind: 'result';
      title: string;
      body: ReactNode;
      tone: 'success' | 'danger';
      onClose?: () => void;
    };

/** Resultado de uma ação que correu bem; `onClose` corre quando o utilizador o fecha. */
export function successResult(title: string, body: ReactNode, onClose?: () => void): Modal {
  return { kind: 'result', title, body, tone: 'success', onClose };
}

/** Resultado de uma ação que falhou. */
export function errorResult(title: string, body: ReactNode): Modal {
  return { kind: 'result', title, body, tone: 'danger' };
}

const Context = createContext<ReturnType<typeof useModel> | null>(null);

export function PrototypeProvider({
  children,
  initialRole = 'proprietario',
}: {
  children: ReactNode;
  initialRole?: Role;
}) {
  const model = useModel(initialRole);

  return <Context.Provider value={model}>{children}</Context.Provider>;
}

export function usePrototype() {
  const value = useContext(Context);

  if (!value) throw Error('Provider em falta');

  return value;
}
