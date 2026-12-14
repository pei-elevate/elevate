import { SkeletonBadge, Txt } from '@/shared/ui/Skeleton';

// As etapas de um pedido, como nos cartões verdadeiros.
const STEPS = ['Submetido', 'Validado', 'Agendado', 'Concluído'];

/**
 * Cartões de pedido a carregar, com a marcação dos verdadeiros (`request-card`): o processo e o
 * estado, as quatro etapas e a caixa da data e do resultado, em texto de exemplo com o
 * comprimento típico, que quebra de linha como o verdadeiro.
 */
export function RequestCardsSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div className="request-cards">
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: as linhas do esqueleto são todas iguais e nunca mudam de ordem
        <section className="panel request-card" key={`card-${i}`}>
          <div className="request-title">
            <div>
              <h2>
                <Txt>Processo n.º 2026/0402</Txt>
              </h2>
              <p>
                <Txt>01.05.0112 · Inspeção extraordinária</Txt>
              </p>
              <small>
                <Txt>Atualizado a 13/12/2026</Txt>
              </small>
            </div>
            <SkeletonBadge>Por agendar</SkeletonBadge>
          </div>
          <ol className="stepper">
            {STEPS.map((step, n) => (
              <li key={step}>
                <span />
                <strong>
                  <Txt>{step}</Txt>
                </strong>
                {/* A data em que o pedido foi submetido, por baixo da primeira etapa. */}
                <small>{n === 0 && <Txt>17/11/2026</Txt>}</small>
              </li>
            ))}
          </ol>
          <div className="result-box">
            <div>
              <small>
                <Txt>Data da inspeção</Txt>
              </small>
              <strong>
                <Txt>A aguardar agendamento</Txt>
              </strong>
            </div>
            <div>
              <small>
                <Txt>Resultado</Txt>
              </small>
              <strong>
                <Txt>Disponível após a inspeção</Txt>
              </strong>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}
