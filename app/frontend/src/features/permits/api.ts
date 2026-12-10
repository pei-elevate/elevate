import { ApiError, api } from '@/shared/api/client';
import type { Role } from '@/shared/auth/roles';

/** Os campos do alvará que o ecrã de validação de registos usa. */
export interface PermitSummary {
  id: number;
  permit_number: string;
  permit_date: string;
  address: string;
  num_elevators: number;
}

/** Por registar, por validar ou registado: calculado no backend a partir dos elevadores ligados. */
export type PermitStatus = 'missing' | 'pending' | 'registered';

/** Alvará como o backend o devolve (`PermitOut`). */
export interface ApiPermit extends PermitSummary {
  postal_code: string;
  parish: string;
  owner_name: string;
  registered: number;
  pending: number;
  missing: number;
  status: PermitStatus;
  last_alert_at: string | null;
  /** Data a partir da qual se pode reemitir o alerta (`YYYY-MM-DD`); nula se nunca foi alertado. */
  alert_allowed_from: string | null;
}

/** Alvará como o Urbanismo o regista (`NewPermit`). */
export interface NewPermitBody {
  permit_number: string;
  permit_date: string;
  address: string;
  postal_code: string;
  parish: string;
  num_elevators: number;
  owner_name: string;
  owner_nif: string;
  owner_email: string;
  owner_phone: string | null;
}

export function listPermits(role: Role) {
  return api<ApiPermit[]>('/permits', role);
}

export function createPermit(role: Role, body: NewPermitBody) {
  return api<ApiPermit>('/permits', role, { method: 'POST', body });
}

/** Alerta o proprietário do alvará sobre os elevadores por registar, e devolve o alvará atualizado. */
export function alertPermitOwner(role: Role, id: number) {
  return api<ApiPermit>(`/permits/${id}/alerts`, role, { method: 'POST' });
}

/** Mensagem para o utilizador quando o alerta ao proprietário não foi emitido. */
export function alertError(error: unknown): string {
  if (error instanceof ApiError && error.status === 409)
    return 'Não foi possível emitir o alerta: o alvará já não tem elevadores por registar ou já foi alertado recentemente.';

  return 'Não foi possível emitir o alerta. Tente novamente.';
}

/** Mensagem para o utilizador quando o alvará não foi guardado, e o campo a que se refere. */
export function permitError(error: unknown): { field?: 'permit'; message: string } {
  if (error instanceof ApiError && error.status === 409)
    return { field: 'permit', message: 'Já existe um alvará registado com este número.' };

  return { message: 'Não foi possível guardar o alvará. Tente novamente.' };
}
