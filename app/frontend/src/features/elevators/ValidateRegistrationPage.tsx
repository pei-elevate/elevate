import { useEffect, useState } from 'react';
import { approveRegistration, decisionError, rejectRegistration } from '@/features/elevators/api';
import { listPermits } from '@/features/permits/api';
import type { PermitSummary } from '@/features/permits/api';
import { formatDate } from '@/shared/lib/dates';
import { Badge } from '@/shared/ui/Badge';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Empty } from '@/shared/ui/Empty';
import { Heading } from '@/shared/ui/Heading';
import { Icon } from '@/shared/ui/Icon';
import { Pagination, usePagination } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Summary } from '@/shared/ui/Summary';
import { errorResult, successResult, usePrototype } from '@/app/state';
import {
  Loading,
  SkeletonBadge,
  SkeletonButton,
  SkeletonControl,
  SkeletonLink,
  Txt,
} from '@/shared/ui/Skeleton';

export function ValidateRegistrationPage() {
  const s = usePrototype();
  const role = s.route.role;
  const pending = s.pendingRegistrations;
  const pendingPages = usePagination(pending ?? []);
  const [permits, setPermits] = useState<PermitSummary[]>([]);
  const [permitsError, setPermitsError] = useState(false);
  // Muda para voltar a pedir os alvarás ao backend.
  const [permitReloads, setPermitReloads] = useState(0);
  const loadError = s.pendingError || permitsError;
  const [selected, setSelected] = useState(Number(s.route.id) || 0);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  // Id do alvará escolhido ('' = sem alvará); null mantém o sugerido.
  const [association, setAssociation] = useState<string | null>(null);
  const reg = pending?.find((r) => r.id === selected) || pending?.[0];

  // biome-ignore lint/correctness/useExhaustiveDependencies: permitReloads é o gatilho para tentar de novo
  useEffect(() => {
    let cancelled = false;
    setPermitsError(false);
    listPermits(role)
      .then((items) => {
        if (!cancelled) setPermits(items);
      })
      .catch(() => {
        if (!cancelled) setPermitsError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [role, permitReloads]);

  function retry() {
    s.reloadPendingRegistrations();
    setPermitReloads((n) => n + 1);
  }

  function reset() {
    s.dirty.current = false;
    setReason('');
    setError('');
    setAssociation(null);
  }

  function decide(approve: boolean) {
    if (!reg) return;

    if (!approve && !reason.trim()) {
      setError('Indique o motivo da rejeição.');
      document.getElementById('reason')?.focus();

      return;
    }

    const chosen = association ?? String(reg.permit?.id ?? '');
    const summary = `O registo de ${reg.address}, submetido por ${reg.maintenance_company.name}`;

    s.confirm(
      approve ? 'Aprovar registo' : 'Rejeitar registo',
      approve
        ? 'Aprovar os dados e atribuir uma referência interna ao elevador?'
        : `Motivo: ${reason.trim()}`,
      async () => {
        const show = s.modalHere();
        try {
          const result = approve
            ? await approveRegistration(role, reg.id, chosen ? Number(chosen) : null)
            : await rejectRegistration(role, reg.id, reason.trim());

          s.setPendingRegistrations((items) => items?.filter((r) => r.id !== reg.id) ?? null);
          // Volta a pedir a lista: um pedido feito antes da decisão é descartado e não pode
          // trazer de volta o registo já decidido.
          s.reloadPendingRegistrations();
          // A decisão muda o estado do alvará associado (por validar → registado).
          s.reloadPermits();
          reset();
          show(
            approve
              ? successResult(
                  'Registo aprovado',
                  <p>
                    <strong>Referência interna atribuída:</strong> {result.internal_reference}
                  </p>,
                )
              : successResult(
                  'Rejeição registada',
                  <>
                    <p>{summary}, foi rejeitado.</p>
                    <p>
                      <strong>Motivo:</strong> {result.rejected_reason}
                    </p>
                  </>,
                ),
          );
        } catch (e) {
          show(errorResult('Decisão não guardada', decisionError(e)));
          retry();
        }
      },
      approve ? 'Aprovar e atribuir referência' : 'Rejeitar registo',
      approve ? undefined : 'danger',
    );
  }

  return (
    <>
      <Heading
        title="Validar registo"
        description="Registos submetidos pelas empresas de manutenção."
      />
      {loadError ? (
        <Banner tone="warning" action={<Button onClick={retry}>Tentar novamente</Button>}>
          Não foi possível carregar os registos.
        </Banner>
      ) : !pending ? (
        <Loading label="A carregar registos…">
          <ValidationSkeleton />
        </Loading>
      ) : !reg ? (
        <Panel>
          <Empty>Todos os registos foram analisados.</Empty>
        </Panel>
      ) : (
        <div className="split-panel">
          <Panel title={`Por validar (${pending.length})`} className="selection-list">
            {pendingPages.items.map((r) => (
              <button
                key={r.id}
                className={`selection-item ${reg.id === r.id ? 'selected' : ''}`}
                aria-pressed={reg.id === r.id}
                onClick={() => {
                  if (s.dirty.current && !window.confirm('Descartar a decisão por guardar?'))
                    return;

                  reset();
                  setSelected(r.id);
                }}
              >
                <strong>{r.address}</strong>
                <span>{r.maintenance_company.name}</span>
              </button>
            ))}
            <Pagination pagination={pendingPages} footer />
          </Panel>
          <Panel className="validation-panel">
            <div className="panel-heading">
              <h2>{reg.address}</h2>
              <Badge>Por validar</Badge>
            </div>
            <div className="association">
              <label htmlFor="association">Alvará do Urbanismo associado</label>
              <small>Altere a associação se o registo corresponder a outro alvará.</small>
              <select
                id="association"
                value={association ?? String(reg.permit?.id ?? '')}
                onChange={(e) => {
                  setAssociation(e.target.value);
                  s.dirty.current = true;
                }}
              >
                <option value="">Sem alvará associado</option>
                {/* O sugerido aparece já, mesmo antes de a lista de alvarás chegar. */}
                {(reg.permit && !permits.some((p) => p.id === reg.permit?.id)
                  ? [reg.permit, ...permits]
                  : permits
                ).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.permit_number} — {p.address}
                  </option>
                ))}
              </select>
            </div>
            <Summary
              items={[
                [
                  'Morada',
                  `${reg.address}${reg.building ? ` — ${reg.building}` : ''}, ${reg.postal_code}, Aveiro`,
                ],
                ['Freguesia', reg.parish],
                ['Entidade', `${reg.owner.name} · NIF ${reg.owner.nif}`],
                [
                  'Contacto do proprietário',
                  [reg.owner.email, reg.owner.phone].filter(Boolean).join(' · '),
                ],
                ['Empresa de manutenção', reg.maintenance_company.name],
                ['Entrada em serviço', formatDate(reg.service_date)],
              ]}
            />
            {reg.registration_document && (
              <div className="inset">
                <button
                  className="text-button"
                  onClick={() => s.report(reg.registration_document ?? '', 'Documento de suporte')}
                >
                  <Icon name="download" />
                  {reg.registration_document}
                </button>
              </div>
            )}
            <section className="decision">
              <h3>Decisão</h3>
              <label htmlFor="reason">Motivo (obrigatório em caso de rejeição)</label>
              <textarea
                id="reason"
                rows={3}
                value={reason}
                aria-invalid={!!error}
                aria-describedby={error ? 'reason-error' : undefined}
                placeholder="Ex.: O NIF não corresponde aos dados do edifício."
                onChange={(e) => {
                  setReason(e.target.value);
                  s.dirty.current = true;
                  setError('');
                }}
              />
              {error && (
                <p id="reason-error" className="field-error" role="alert">
                  {error}
                </p>
              )}
              <div className="form-actions">
                <Button variant="danger" onClick={() => decide(false)}>
                  Rejeitar
                </Button>
                <Button variant="primary" onClick={() => decide(true)}>
                  Aprovar e atribuir referência
                </Button>
              </div>
            </section>
          </Panel>
        </div>
      )}
    </>
  );
}

// Os registos de exemplo da lista e os dados do escolhido, para o esqueleto: os rótulos de
// Summary e valores com o comprimento típico, que quebram de linha como os verdadeiros.
const SAMPLE_ITEMS = [
  ['Rua do Gravito 18', 'Elevar, Lda.'],
  ['Rua Cónego Maio 22', 'Ascende, Lda.'],
];
const SAMPLE_FIELDS: [string, string][] = [
  ['Morada', 'Rua do Gravito 18, 3810-000, Aveiro'],
  ['Freguesia', 'Glória e Vera Cruz'],
  ['Entidade', 'Condomínio Gravito 18 · NIF 900000007'],
  ['Contacto do proprietário', 'administracao@exemplo.pt'],
  ['Empresa de manutenção', 'Elevar, Lda.'],
  ['Entrada em serviço', '01/10/2026'],
];

/**
 * A página a carregar, com a forma da verdadeira: a lista dos registos por validar e o registo
 * escolhido (o alvará associado, os seis dados, o documento e a decisão), com os textos fixos
 * verdadeiros e valores de exemplo.
 */
export function ValidationSkeleton() {
  return (
    <div className="split-panel">
      <section className="panel selection-list">
        <div className="panel-heading">
          <h2>
            <Txt>Por validar (2)</Txt>
          </h2>
        </div>
        {SAMPLE_ITEMS.map(([address, company]) => (
          <div className="selection-item" key={address}>
            <strong>
              <Txt>{address}</Txt>
            </strong>
            <span>
              <Txt>{company}</Txt>
            </span>
          </div>
        ))}
      </section>
      <section className="panel validation-panel">
        <div className="panel-heading">
          <h2>
            <Txt>Rua do Gravito 18</Txt>
          </h2>
          <SkeletonBadge>Por validar</SkeletonBadge>
        </div>
        <div className="association">
          <span className="field-label">
            <Txt>Alvará do Urbanismo associado</Txt>
          </span>
          <small>
            <Txt>Altere a associação se o registo corresponder a outro alvará.</Txt>
          </small>
          <SkeletonControl />
        </div>
        <dl className="summary">
          {SAMPLE_FIELDS.map(([label, value]) => (
            <div key={label}>
              <dt>
                <Txt>{label}</Txt>
              </dt>
              <dd>
                <Txt>{value}</Txt>
              </dd>
            </div>
          ))}
        </dl>
        <div className="inset">
          <SkeletonLink>contrato-manutencao.pdf</SkeletonLink>
        </div>
        <div className="decision">
          <h3>
            <Txt>Decisão</Txt>
          </h3>
          <span className="field-label">
            <Txt>Motivo (obrigatório em caso de rejeição)</Txt>
          </span>
          <SkeletonControl rows={3} />
          <div className="form-actions">
            <SkeletonButton className="danger">Rejeitar</SkeletonButton>
            <SkeletonButton className="primary">Aprovar e atribuir referência</SkeletonButton>
          </div>
        </div>
      </section>
    </div>
  );
}
