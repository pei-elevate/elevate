/** Uma página de uma lista do backend, com o total de resultados que cumprem os filtros. */
export type Page<T> = { items: T[]; total: number; page: number; size: number };

/** Parâmetros de uma lista: um valor, vários (repetidos no URL) ou nenhum. */
export type ListParams = Record<string, string | string[] | undefined>;

/**
 * Query string dos parâmetros: sem os vazios, com as chaves dos arrays repetidas e as chaves
 * por ordem, para o mesmo pedido dar sempre o mesmo URL.
 */
export function toQuery(params: ListParams): string {
  const query = new URLSearchParams();
  for (const key of Object.keys(params).sort((a, b) => a.localeCompare(b))) {
    const value = params[key];
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v !== undefined && v !== '') query.append(key, v);
    }
  }
  return query.toString();
}

/** O caminho com a query string dos parâmetros, se houver algum. */
export function withQuery(path: string, params: ListParams): string {
  const query = toQuery(params);
  return query ? `${path}?${query}` : path;
}
