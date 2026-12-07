import { useEffect, useState } from 'react';
import { InspectionCalendar } from '@/features/dashboard/InspectionCalendar';
import { getElevatorCounts, getIndicators, listElevators, load } from '@/features/elevators/api';
import type { ElevatorCounts, Indicators } from '@/features/elevators/api';
import type { ListParams } from '@/shared/api/page';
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

// O proprietário vê todos os seus elevadores no painel, página a página (no URL); os outros
// perfis, só os primeiros cinco.
const ownerOptions = {};
const othersOptions = { inUrl: false, size: 5 };

export function DashboardPage() {
  const s = usePrototype();
  const role = s.route.role;
  const owner = role === 'proprietario';
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listElevators(role, params, signal),
    owner ? ownerOptions : othersOptions,
  );
  // O calendário mostra os eventos dos elevadores desta página, e não do âmbito todo.
  const items = list.items ?? [];
  // As métricas contam todos os elevadores do perfil, no servidor.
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
  // Os cartões do gestor: o que está pendente hoje, contado no servidor (ELEV-67).
  const [indicators, setIndicators] = useState<Indicators | null>(null);
  useEffect(() => {
    if (owner) return;
    return load(
      () => getIndicators(role),
      setIndicators,
      () => setIndicators(null),
    );
  }, [role, owner]);
  // A vista fica no modelo para se manter ao voltar dos detalhes.
  const saved = s.dashboardView[s.route.role] || {
    view: 'Tabela',
    month: `${localToday().slice(0, 7)}-01`,
  };
  const { view, month } = saved;
  const update = (changes: Partial<typeof saved>) =>
    s.setDashboardView((previous) => ({
      ...previous,
      [s.route.role]: { ...saved, ...changes },
    }));
  const setView = (value: string) => update({ view: value });
  const count = (state: string) => counts?.byStatus[state] ?? 0;
  const viewTabs = (
    <Tabs items={['Tabela', 'Calendário']} value={view} onChange={setView} label="Vista" />
  );

  return (
    <>
      <Heading
        title="Painel geral"
        description={
          owner
            ? 'Visão geral dos seus elevadores e pedidos de inspeção.'
            : 'Visão geral dos elevadores e inspeções do município.'
        }
      />
      {owner && (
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
      )}
      <section className="metrics" aria-label="Indicadores">
        {owner ? (
          <>
            <Metric
              label="Elevadores registados"
              value={counts?.total ?? 0}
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
          </>
        ) : (
          <>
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
          </>
        )}
      </section>
      <Panel
        title={owner ? 'Os meus elevadores' : 'Elevadores'}
        tools={
          <div className="panel-tools">
            {viewTabs}
            <button className="text-button" onClick={() => s.go(owner ? 'elevadores' : 'cadastro')}>
              Ver todos os elevadores <Icon name="arrow" />
            </button>
          </div>
        }
      >
        {!list.items || list.error ? (
          <ElevatorsState error={list.error} onRetry={list.reload} />
        ) : view === 'Calendário' ? (
          <InspectionCalendar
            items={items}
            month={month}
            setMonth={(value) => update({ month: value })}
          />
        ) : (
          <>
            <ElevatorTable items={items} compact={!owner} />
            {owner && (
              <ServerPagination
                page={list.page}
                pages={list.pages}
                size={list.size}
                total={list.total}
                onChange={list.setPage}
                footer
              />
            )}
          </>
        )}
      </Panel>
      {/* Os pedidos de inspeção vêm da API: o estado, a data marcada e o resultado (ELEV-55). */}
      {owner &&
        (!s.recentRequests || s.recentError ? (
          <RecentRequestsState />
        ) : (
          <div className="request-cards">
            {/* Só os dois pedidos mais recentes (a API já os devolve do mais novo para o mais antigo). */}
            {s.recentRequests.slice(0, 2).map((r) => (
              <RequestCard key={r.id} request={r} />
            ))}
            {!s.recentRequests.length && <Empty>Ainda não há pedidos de inspeção.</Empty>}
          </div>
        ))}
      {!owner && <RecentRequests page="pedidos" />}
    </>
  );
}
