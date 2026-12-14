import { UrgentElevators } from '@/features/dashboard/UrgentElevators';
import { RegisterElevatorButton } from '@/features/elevators/RegisterElevatorButton';
import { registrationStatusLabels } from '@/features/elevators/registration';
import { useElevatorCounts } from '@/features/elevators/useElevatorCounts';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { Icon } from '@/shared/ui/Icon';
import { Metric, metricValue } from '@/shared/ui/Metric';
import { Pagination, usePagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { usePrototype } from '@/app/state';

export function MaintenanceDashboard() {
  const s = usePrototype();
  const role = s.route.role;
  const counts = useElevatorCounts(role);
  // O backend devolve apenas os registos que a empresa submeteu.
  const submitted = s.submittedRegistrations ?? [];
  const submittedPages = usePagination(submitted);

  return (
    <>
      <Heading
        title="Painel geral"
        description="Elevadores abrangidos pelo seu contrato de manutenção."
      />
      <section className="metrics" aria-label="Indicadores">
        <Metric
          label="Elevadores"
          value={metricValue(counts, (c) => c.total)}
          description="Em manutenção"
        />
        {['A vencer', 'Em atraso', 'Reprovada'].map((st) => (
          <Metric
            key={st}
            tone={st === 'A vencer' ? 'yellow' : 'red'}
            label={st === 'Reprovada' ? 'Reprovados' : st}
            value={metricValue(counts, (c) => c.byStatus[st])}
            description={
              st === 'A vencer'
                ? 'Prazo próximo do fim'
                : st === 'Em atraso'
                  ? 'Certificado caducado'
                  : 'Necessitam de intervenção'
            }
          />
        ))}
      </section>
      <Panel
        title="Elevadores"
        tools={
          <div className="panel-tools">
            <RegisterElevatorButton />
            <button className="text-button" onClick={() => s.go('elevadores')}>
              Ver todos os elevadores <Icon name="arrow" />
            </button>
          </div>
        }
      >
        <UrgentElevators role={role} total={counts?.total} />
      </Panel>
      {submitted.length > 0 && (
        <Panel title="Registos submetidos">
          {submittedPages.items.map((r) => (
            <div className="pending-row" key={r.id}>
              <div>
                <strong>{r.address}</strong>
                <small>{r.owner.name}</small>
              </div>
              <Badge>{registrationStatusLabels[r.registration_status]}</Badge>
              <span>
                {r.registration_status === 'rejected'
                  ? r.rejected_reason
                  : 'A aguardar referência interna'}
              </span>
              {r.registration_status === 'rejected' && (
                <Button onClick={() => s.go('registar', String(r.id))}>
                  Corrigir e voltar a submeter
                </Button>
              )}
            </div>
          ))}
          <Pagination pagination={submittedPages} footer />
        </Panel>
      )}
    </>
  );
}
