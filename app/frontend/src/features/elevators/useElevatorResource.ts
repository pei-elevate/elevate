import { useEffect, useState } from 'react';
import { load } from '@/features/elevators/api';
import { ApiError } from '@/shared/api/client';
import type { Role } from '@/shared/auth/roles';

export type LoadError = 'not_found' | 'failed' | null;

/**
 * Pede um recurso do elevador `key` e guarda-o, com o erro (404 ou 403 → «não encontrado»).
 * Com `key` null não faz pedido. `fetcher` tem de ser estável (uma função do módulo).
 */
export function useElevatorResource<T>(
  fetcher: (role: Role, id: number) => Promise<T>,
  role: Role,
  key: number | null,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<LoadError>(null);
  const [reloads, setReloads] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads é um gatilho, para tentar de novo
  useEffect(() => {
    if (key === null) return;

    setData(null);
    setError(null);

    return load(
      () => fetcher(role, key),
      (value) => setData(() => value),
      // 403 (perfil sem acesso aos elevadores) é como 404: tentar de novo não adianta.
      (e) =>
        setError(
          e instanceof ApiError && (e.status === 404 || e.status === 403) ? 'not_found' : 'failed',
        ),
    );
  }, [fetcher, role, key, reloads]);

  return { data, error, retry: () => setReloads((n) => n + 1) };
}

/** Id numérico da API a partir do id do URL; outro valor nem chega a ser pedido. */
export function elevatorKey(id: string) {
  return /^\d+$/.test(id) ? Number(id) : null;
}
