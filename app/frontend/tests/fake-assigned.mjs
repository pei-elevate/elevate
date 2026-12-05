// Resposta simulada aos endpoints dos pedidos atribuídos (ELEV-64), como o servidor: a lista
// paginada e filtrada pelo estado, as contagens e um pedido pelo id.

/**
 * A resposta a `url` com os pedidos de `answer()` (lista, ou código de erro), ou null se o
 * URL não for dos pedidos atribuídos.
 */
export function assignedResponse(url, answer) {
  const { pathname, searchParams } = new URL(String(url), 'http://x');
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  const one = /^\/api\/inspections\/assigned\/(\d+)$/.exec(pathname);
  if (
    pathname !== '/api/inspections/assigned' &&
    pathname !== '/api/inspections/assigned/counts' &&
    !one
  )
    return null;

  const value = answer();
  if (typeof value === 'number') return json(value, {});
  if (one) {
    const request = value.find((r) => r.id === Number(one[1]));
    return request ? json(200, request) : json(404, { detail: 'Inspection request not found' });
  }
  const statuses = searchParams.getAll('status');
  const items = value.filter((r) => !statuses.length || statuses.includes(r.status));
  if (pathname.endsWith('/counts')) {
    const by_status = { awaiting_scheduling: 0, scheduled: 0, completed: 0 };
    for (const r of items) by_status[r.status] += 1;
    return json(200, { total: items.length, by_status });
  }
  return json(200, { items, total: items.length, page: 1, size: 10 });
}
