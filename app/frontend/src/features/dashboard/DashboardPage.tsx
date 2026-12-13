import { useEffect, useState } from 'react';
import { InspectionCalendar } from '@/features/dashboard/InspectionCalendar';
import { MunicipalCalendar } from '@/features/dashboard/MunicipalCalendar';
import { getElevatorCounts, getIndicators, listElevators, load } from '@/features/elevators/api';
import type { ElevatorCounts, Indicators } from '@/features/elevators/api';
import type { ListParams } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';
import { useServerList } from '@/shared/lib/useServerList';
import { RequestCard } from '@/features/dashboard/RequestCard';
import { ElevatorTable } from '@/features/elevators/ElevatorTable';
import { ElevatorsState } from '@/features/elevators/ElevatorsState';
import { RecentRequests, RecentRequestsState } from '@/features/inspections/RecentRequests';
import { noticeModal } from '@/features/notices/noticeModal';
import { localToday } from '@/shared/lib/dates';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Empty } from '@/shared/ui/Empty';
import { Heading } from '@/shared/ui/Heading';
import { Icon } from '@/shared/ui/Icon';
import { Metric } from '@/shared/ui/Metric';
import { ServerPagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Tabs } from '@/shared/ui/Tabs';
import { usePrototype } from '@/app/state';

export function DashboardPage() {
  const s = usePrototype();

  return s.route.role === 'proprietario' ? <OwnerDashboard /> : <ManagerDashboard />;
}

/** As contagens de todos os elevadores do perfil, no servidor, para as métricas. */
function useElevatorCounts(role: Role) {
  const [counts, setCounts] = useState<ElevatorCounts | null>(null);
  useEffect(
    () =>
      load(
        () => getElevatorCounts(role),
        setCounts,
        () => setCounts(null),
      ),
    [role],
  );

  return { total: counts?.total ?? 0, count: (state: string) => counts?.byStatus[state] ?? 0 };
}

/** A vista e o mês do painel ficam no modelo, para se manterem ao voltar dos detalhes. */
function useDashboardView() {
  const s = usePrototype();
  const saved = s.dashboardView[s.route.role] || {
    view: 'Tabela',
    month: `${localToday().slice(0, 7)}-01`,
  };
  const update = (changes: Partial<typeof saved>) =>
    s.setDashboardView((previous) => ({
      ...previous,
      [s.route.role]: { ...saved, ...changes },
    }));

  return {
    ...saved,
    setView: (view: string) => update({ view }),
    setMonth: (month: string) => update({ month }),
  };
}

function ManagerDashboard() {
  const s = usePrototype();
  const role = s.route.role;
  const { count } = useElevatorCounts(role);
  const { month, setMonth } = useDashboardView();
  // Os cartões do gestor: o que está pendente hoje, contado no servidor (ELEV-67).
  const [indicators, setIndicators] = useState<Indicators | null>(null);
  useEffect(
    () =>
      load(
        () => getIndicators(role),
        setIndicators,
        () => setIndicators(null),
      ),
    [role],
  );

  return (
    <>
      <Heading
        title="Painel geral"
        description="Visão geral dos elevadores e inspeções do município."
      />
      <section className="metrics" aria-label="Indicadores">
        <Metric
          label="Validações pendentes"
          value={indicators?.pendingValidations ?? '—'}
          description="Registos para analisar"
          tone="green"
        />
        <Metric
          label="Avisos urgentes"
          value={indicators?.urgentNotices ?? '—'}
          description="Prazo nos próximos 30 dias"
          tone="yellow"
        />
        <Metric
          label="Inspeções em atraso"
          value={indicators?.overdueInspections ?? '—'}
          description="Certificado caducado"
          tone="red"
        />
        <Metric
          label="Inspeções reprovadas"
          value={count('Reprovada')}
          description="Necessitam de intervenção"
          tone="red"
        />
      </section>
      <Panel title="Calendário">
        <MunicipalCalendar role={role} month={month} setMonth={setMonth} />
      </Panel>
      <RecentRequests page="pedidos" />
    </>
  );
}

function OwnerDashboard() {
  const s = usePrototype();
  const role = s.route.role;
  // Todos os elevadores do proprietário, página a página (no URL).
  const list = useServerList((params: ListParams, signal: AbortSignal) =>
    listElevators(role, params, signal),
  );
  // O calendário mostra os eventos dos elevadores desta página, e não do âmbito todo.
  const items = list.items ?? [];
  const { total, count } = useElevatorCounts(role);
  const { view, month, setView, setMonth } = useDashboardView();

  return (
    <>
      <Heading
        title="Painel geral"
        description="Visão geral dos seus elevadores e pedidos de inspeção."
      />
      <Banner
        tone="warning"
        action={
          <Button
            className="primary"
            onClick={() => {
              const notice = s.elevatorNotices.find((n) => n.id === 'AV-001');
              const elevator = s.elevators.find((e) => e.id === notice?.elevator);
              if (notice && elevator) s.setModal(noticeModal(elevator, notice));
            }}
          >
            Ver aviso <Icon name="arrow" />
          </Button>
        }
      >
        <strong>Inspeção a vencer — 01.05.0079</strong>
        <p>
          O certificado termina a 12/12/2026. Consulte o aviso dirigido a si e à sua empresa de
          manutenção.
        </p>
      </Banner>
      <section className="metrics" aria-label="Indicadores">
        <Metric label="Elevadores registados" value={total} description="Sob a sua propriedade" />
        <Metric
          label="Inspeções válidas"
          value={count('Válida')}
          description="Certificado em vigor"
          tone="green"
        />
        <Metric
          label="A vencer"
          value={count('A vencer')}
          description="Prazo próximo do fim"
          tone="yellow"
        />
        <Metric
          label="Em atraso"
          value={count('Em atraso')}
          description="Certificado caducado"
          tone="red"
        />
      </section>
      <Panel
        title="Os meus elevadores"
        tools={
          <div className="panel-tools">
            <Tabs items={['Tabela', 'Calendário']} value={view} onChange={setView} label="Vista" />
            <button className="text-button" onClick={() => s.go('elevadores')}>
              Ver todos os elevadores <Icon name="arrow" />
            </button>
          </div>
        }
      >
        {!list.items || list.error ? (
          <ElevatorsState error={list.error} onRetry={list.reload} />
        ) : view === 'Calendário' ? (
          <InspectionCalendar items={items} month={month} setMonth={setMonth} />
        ) : (
          <>
            <ElevatorTable items={items} />
            <ServerPagination
              page={list.page}
              pages={list.pages}
              size={list.size}
              total={list.total}
              onChange={list.setPage}
              footer
            />
          </>
        )}
      </Panel>
      {/* Os pedidos de inspeção vêm da API: o estado, a data marcada e o resultado (ELEV-55). */}
      {!s.recentRequests || s.recentError ? (
        <RecentRequestsState />
      ) : (
        <div className="request-cards">
          {/* Só os dois pedidos mais recentes (a API já os devolve do mais novo para o mais antigo). */}
          {s.recentRequests.slice(0, 2).map((r) => (
            <RequestCard key={r.id} request={r} />
          ))}
          {!s.recentRequests.length && <Empty>Ainda não há pedidos de inspeção.</Empty>}
        </div>
      )}
    </>
  );
}
