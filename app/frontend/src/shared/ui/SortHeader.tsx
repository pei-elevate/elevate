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
        <span className="sort-indicator" aria-hidden="true">
          {direction === 'ascending' ? '▲' : direction === 'descending' ? '▼' : '↕'}
        </span>
      </button>
    </th>
  );
}
