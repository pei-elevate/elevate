import { SkeletonBadge, Txt } from '@/shared/ui/Skeleton';

/**
 * Os eventos do calendário a carregar, com a marcação dos verdadeiros (`calendar-event`) e texto
 * de exemplo com o comprimento típico.
 */
export function CalendarEventsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <ul className="calendar-events">
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: as linhas do esqueleto são todas iguais e nunca mudam de ordem
        <li key={`event-${i}`}>
          <div className="calendar-event">
            <time>
              <Txt>12/12/2026</Txt>
            </time>
            <span>
              <strong>
                <Txt>01.05.0079 · Fim do certificado</Txt>
              </strong>
              <small>
                <Txt>Rua de Viseu 12</Txt>
              </small>
            </span>
          </div>
          <SkeletonBadge>Em atraso</SkeletonBadge>
        </li>
      ))}
    </ul>
  );
}
