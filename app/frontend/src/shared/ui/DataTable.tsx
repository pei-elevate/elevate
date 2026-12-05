import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SortHeader } from '@/shared/ui/SortHeader';
import type { SortState } from '@/shared/ui/SortHeader';

/** Cabeçalho de uma coluna: só o título, ou o título e o campo por que a coluna ordena. */
export type Header = string | { label: string; field: string };

const headerLabel = (h: Header) => (typeof h === 'string' ? h : h.label);

/** A tabela é mais larga do que a área visível, ou seja, a região tem scroll. */
export function hasOverflow(el: { scrollWidth: number; clientWidth: number }) {
  return el.scrollWidth > el.clientWidth;
}

export function DataTable({
  headers,
  children,
  stacked = false,
  sort,
}: {
  headers: Header[];
  children: ReactNode;
  stacked?: boolean;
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
      <table>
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
