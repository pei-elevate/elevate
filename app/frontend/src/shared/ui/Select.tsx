/** Uma opção com um valor diferente do texto (ex.: o código da API e o rótulo em português). */
export type Option = { value: string; label: string };

/**
 * Filtro de uma lista. Por omissão a etiqueta fica por cima, como numa barra só de filtros;
 * `inline` põe-na ao lado, para caber numa barra com separadores e pesquisa, e a caixa ganha a
 * largura da opção mais longa.
 */
export function Select({
  label,
  value,
  onChange,
  options,
  inline = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: (string | Option)[];
  inline?: boolean;
}) {
  return (
    <label className={inline ? 'filter filter-inline' : 'filter'}>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) =>
          typeof o === 'string' ? (
            <option key={o}>{o}</option>
          ) : (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ),
        )}
      </select>
    </label>
  );
}
