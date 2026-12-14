import { useEffect, useState } from 'react';
import { InspectionCalendar } from '@/features/dashboard/InspectionCalendar';
import { MaintenanceDashboard } from '@/features/dashboard/MaintenanceDashboard';
import { getIndicators, load } from '@/features/elevators/api';
import type { Indicators } from '@/features/elevators/api';
import { RequestCard } from '@/features/dashboard/RequestCard';
import { useElevatorCounts } from '@/features/elevators/useElevatorCounts';
import { RecentRequests, RecentRequestsState } from '@/features/inspections/RecentRequests';
import { UrgentElevators } from '@/features/dashboard/UrgentElevators';
import { localToday } from '@/shared/lib/dates';
import { Empty } from '@/shared/ui/Empty';
import { Heading } from '@/shared/ui/Heading';
import { Icon } from '@/shared/ui/Icon';
import { Metric, metricValue } from '@/shared/ui/Metric';
import { Panel } from '@/shared/ui/Panel';
import { Tabs } from '@/shared/ui/Tabs';
import { usePrototype } from '@/app/state';
import type { Role } from '@/shared/auth/roles';

export function DashboardPage() {
  const { role } = usePrototype().route;

  if (role === 'proprietario') return <OwnerDashboard />;
  if (role === 'manutencao') return <MaintenanceDashboard />;

  return <ManagerDashboard />;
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
  const counts = useElevatorCounts(role);
  const { month, setMonth } = useDashboardView();
  // Os cartões do gestor: o que está pendente hoje, contado no servidor (ELEV-67). Guardados com
  // o perfil: `undefined` enquanto carregam, `null` se o pedido falhou.
  const [saved, setSaved] = useState<{ role: Role; indicators: Indicators | null } | null>(null);
  useEffect(
    () =>
      load(
        () => getIndicators(role),
        (indicators) => setSaved({ role, indicators }),
        () => setSaved({ role, indicators: null }),
      ),
    [role],
  );
  const indicators = saved?.role === role ? saved.indicators : undefined;

  return (
    <>
      <Heading
        title="Painel geral"
        description="Visão geral dos elevadores e inspeções do município."
      />
      <section className="metrics" aria-label="Indicadores">
        <Metric
          label="Validações pendentes"
          value={metricValue(indicators, (i) => i.pendingValidations)}
          description="Registos para analisar"
          tone="green"
        />
        <Metric
          label="Avisos urgentes"
          value={metricValue(indicators, (i) => i.urgentNotices)}
          description="Prazo nos próximos 30 dias"
          tone="yellow"
        />
        <Metric
          label="Inspeções em atraso"
          value={metricValue(indicators, (i) => i.overdueInspections)}
          description="Certificado caducado"
          tone="red"
        />
        <Metric
          label="Inspeções reprovadas"
          value={metricValue(counts, (c) => c.byStatus.Reprovada)}
          description="Necessitam de intervenção"
          tone="red"
        />
      </section>
      <Panel title="Calendário">
        <InspectionCalendar role={role} month={month} setMonth={setMonth} dense />
      </Panel>
      <RecentRequests />
    </>
  );
}

function OwnerDashboard() {
  const s = usePrototype();
  const role = s.route.role;
  const counts = useElevatorCounts(role);
  const count = (state: string) => metricValue(counts, (c) => c.byStatus[state]);
  const { view, month, setView, setMonth } = useDashboardView();

  return (
    <>
      <Heading
        title="Painel geral"
        description="Visão geral dos seus elevadores e pedidos de inspeção."
      />
      <section className="metrics" aria-label="Indicadores">
        <Metric
          label="Elevadores registados"
          value={metricValue(counts, (c) => c.total)}
          description="Sob a sua propriedade"
        />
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
        {view === 'Calendário' ? (
          <InspectionCalendar role={role} month={month} setMonth={setMonth} />
        ) : (
          <UrgentElevators role={role} total={counts?.total} />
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
