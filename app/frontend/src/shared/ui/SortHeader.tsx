/** Ordenação atual de uma lista e como mudá-la, para os cabeçalhos ordenáveis. */
export type SortState = {
  sort?: string;
  dir?: string;
  onSort: (field: string) => void;
};

/**
 * Cabeçalho de coluna que ordena a lista ao clicar: ascendente, descendente e sem ordenação.
 * O `aria-sort` diz aos leitores de ecrã como a coluna está ordenada.
 */
export function SortHeader({
  label,
  field,
  sort,
  dir,
  onSort,
}: { label: string; field: string } & SortState) {
  const active = sort === field;
  const direction = active ? (dir === 'desc' ? 'descending' : 'ascending') : 'none';

  return (
    <th scope="col" aria-sort={direction}>
      <button type="button" className="sort-header" onClick={() => onSort(field)}>
        {label}
        <SortIndicator />
      </button>
    </th>
  );
}

/**
 * Seta da ordenação: um triângulo para cima e outro para baixo, sempre os dois, para a coluna
 * não mudar de largura. A cor (no CSS, pelo `aria-sort` do cabeçalho) diz a direção.
 */
function SortIndicator() {
  return (
    <svg
      className="sort-indicator"
      width="12"
      height="16"
      viewBox="0 0 12 16"
      aria-hidden="true"
      focusable="false"
    >
      <path className="sort-up" d="M6 1.5 11 7H1z" />
      <path className="sort-down" d="M6 14.5 1 9h10z" />
    </svg>
  );
}
