import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { SortHeader } from '@/shared/ui/SortHeader';
import type { SortState } from '@/shared/ui/SortHeader';

/** Cabeçalho de uma coluna: só o título, ou o título e o campo por que a coluna ordena. */
export type Header = string | { label: string; field: string };

const headerLabel = (h: Header) => (typeof h === 'string' ? h : h.label);

/** A tabela é mais larga do que a área visível, ou seja, a região tem scroll. */
export function hasOverflow(el: { scrollWidth: number; clientWidth: number }) {
  return el.scrollWidth > el.clientWidth;
}

/**
 * Larguras com o mesmo espaço entre as colunas: cada uma fica com a do seu conteúdo (`natural`)
 * e o que sobra reparte-se por igual entre elas (a última encosta à direita). Se não couberem,
 * as mais largas encolhem até à mesma largura, sem passar do mínimo de cada uma (`min`), e o
 * texto delas passa a ter mais linhas.
 */
export function evenWidths(natural: number[], min: number[], available: number) {
  const sum = (widths: number[]) => widths.reduce((a, b) => a + b, 0);
  const spare = available - sum(natural);
  if (spare >= 0)
    return natural.map((w, i) => (i < natural.length - 1 ? w + spare / (natural.length - 1) : w));

  const capped = (limit: number) => natural.map((w, i) => Math.max(min[i], Math.min(w, limit)));
  let limit = Math.max(...natural);
  while (limit > 0 && sum(capped(limit)) > available) limit -= 1;

  return capped(limit);
}

/** As larguras das colunas com a tabela à largura dada: `max-content` (uma linha) ou `min-content`. */
function widthsAt(table: HTMLTableElement, width: 'max-content' | 'min-content') {
  const before = table.style.width;
  table.style.width = width;
  const widths = [...(table.tHead?.rows[0]?.cells ?? [])].map((th) =>
    Math.ceil(th.getBoundingClientRect().width),
  );
  table.style.width = before;

  return widths;
}

export function DataTable({
  headers,
  children,
  stacked = false,
  even = false,
  sort,
}: {
  headers: Header[];
  children: ReactNode;
  stacked?: boolean;
  /** O mesmo espaço entre todas as colunas. */
  even?: boolean;
  /** Com a ordenação, as colunas com campo passam a ordenar a lista ao clicar. */
  sort?: SortState;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);

  // Só há scroll se a tabela transbordar; volta a medir quando a região ou a tabela mudam de tamanho.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScrollable(hasOverflow(el));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  // Uma tabela ordenável muda de linhas ao ordenar e ao mudar de página. Para as colunas não
  // saltarem, guardam-se as larguras naturais da primeira vez que há linhas e ficam fixas daí em
  // diante, em percentagem, para acompanharem a largura da janela.
  const [widths, setWidths] = useState<{ cols: string[]; total: number } | null>(null);
  useLayoutEffect(() => {
    if (!(sort || even) || widths) return;
    const table = ref.current?.querySelector('table');
    const hasRows = [...(table?.tBodies[0]?.rows ?? [])].some((row) => row.cells.length > 1);
    if (!table || !hasRows) return;
    const current = [...(table.tHead?.rows[0]?.cells ?? [])].map((th) => th.offsetWidth);
    // Cabeçalho escondido (cartões em ecrãs estreitos): mede-se quando voltar a ser tabela.
    if (!current.some(Boolean)) return;
    const measured = even
      ? evenWidths(
          widthsAt(table, 'max-content'),
          widthsAt(table, 'min-content'),
          ref.current?.clientWidth ?? 0,
        )
      : current;
    const total = measured.reduce((a, b) => a + b, 0);
    setWidths({ cols: measured.map((w) => `${(w / total) * 100}%`), total });
  });

  // Em ecrãs estreitos, cada linha passa a cartão e as células mostram o título da coluna.
  useEffect(() => {
    if (!stacked) return;
    ref.current?.querySelectorAll('tbody tr').forEach((row) => {
      [...row.children].forEach((cell, i) => {
        const label = headers[i] && headerLabel(headers[i]);
        if (label && (cell as HTMLTableCellElement).colSpan === 1)
          cell.setAttribute('data-label', label);
      });
    });
  });

  return (
    // Região com foco, só quando tem scroll, para se poder deslocar a tabela com o teclado
    // (padrão recomendado para tabelas com scroll); trocar por <section> mudaria o HTML auditado.
    // biome-ignore lint/a11y/useSemanticElements: mantém o HTML auditado
    <div
      ref={ref}
      className={`table-scroll${stacked ? ' stacked' : ''}`}
      tabIndex={scrollable ? 0 : undefined}
      role="region"
      aria-label="Tabela de resultados"
    >
      <table
        className={widths ? 'fixed-columns' : undefined}
        style={widths ? ({ '--table-width': `${widths.total}px` } as CSSProperties) : undefined}
      >
        {widths && (
          <colgroup>
            {widths.cols.map((width, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: uma coluna por cabeçalho, sempre na mesma ordem
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
        )}
        <thead>
          <tr>
            {headers.map((h, i) =>
              typeof h !== 'string' && sort ? (
                <SortHeader key={h.field} label={h.label} field={h.field} {...sort} />
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: cabeçalhos fixos, e o das ações é vazio
                <th key={i} scope="col">
                  {headerLabel(h) || <span className="sr-only">Ações</span>}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
