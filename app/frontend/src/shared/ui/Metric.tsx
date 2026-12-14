import { Txt } from '@/shared/ui/Skeleton';

/**
 * Um contador do topo das páginas. Sem `value` (`undefined`), o número ainda está a carregar e
 * fica um número de exemplo cinzento no lugar dele, em vez de um 0 que parecia verdadeiro, e o
 * leitor de ecrã ouve «A carregar…».
 */
export function Metric({
  label,
  value,
  description,
  tone = '',
}: {
  label: string;
  value: string | number | undefined;
  description: string;
  tone?: string;
}) {
  return (
    <article className={`metric ${tone}`}>
      <span>{label}</span>
      <strong>
        {value === undefined ? (
          <>
            <span className="sr-only">A carregar…</span>
            <span aria-hidden="true">
              <Txt>00</Txt>
            </span>
          </>
        ) : (
          value
        )}
      </strong>
      <small>{description}</small>
    </article>
  );
}

/**
 * O valor de um contador a partir dos dados de onde sai: `undefined` enquanto carregam
 * (esqueleto), «—» se o pedido falhou (`null`) e 0 quando o estado não tem nenhum.
 */
export function metricValue<T>(
  data: T | null | undefined,
  pick: (data: T) => number | undefined,
): number | string | undefined {
  if (data === undefined) return undefined;
  if (data === null) return '—';
  return pick(data) ?? 0;
}
