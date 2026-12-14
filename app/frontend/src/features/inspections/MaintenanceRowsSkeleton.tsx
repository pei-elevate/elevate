import { Txt } from '@/shared/ui/Skeleton';

/**
 * Os prazos (`deadline-row`) ou as visitas agendadas (`scheduled-visit`) da empresa de manutenção a
 * carregar, com a marcação das linhas verdadeiras e texto de exemplo com o comprimento típico.
 */
export function MaintenanceRowsSkeleton({
  count,
  kind,
}: {
  count: number;
  kind: 'deadline' | 'visit';
}) {
  if (kind === 'visit')
    return (
      <>
        {Array.from({ length: count }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: as linhas do esqueleto são todas iguais e nunca mudam de ordem
          <div className="scheduled-visit" key={`visit-${i}`}>
            <span className="calendar-day full-date">
              <Txt>19/11/2026</Txt>
            </span>
            <div>
              <strong>
                <Txt>01.05.0154 · Inspeção</Txt>
              </strong>
              <p>
                <Txt>Av. Dr. Lourenço Peixinho 85 · 10:00</Txt>
              </p>
              <small>
                <Txt>Inspeave, Lda.</Txt>
              </small>
            </div>
          </div>
        ))}
      </>
    );

  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: as linhas do esqueleto são todas iguais e nunca mudam de ordem
        <div className="deadline-row" key={`deadline-${i}`}>
          <div>
            <strong>
              <Txt>01.05.0154</Txt>
            </strong>
            <p>
              <Txt>Av. Dr. Lourenço Peixinho 85</Txt>
            </p>
          </div>
          <div>
            <strong>
              <Txt>20/06/2026</Txt>
            </strong>
            <small>
              <Txt>Fim de validade do certificado</Txt>
            </small>
          </div>
        </div>
      ))}
    </>
  );
}
