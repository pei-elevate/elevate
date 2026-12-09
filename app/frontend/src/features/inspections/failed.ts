import { requestStatusLabels } from '@/features/inspections/api';
import type { ApiAssignedRequest } from '@/features/inspections/api';
import { ApiError, api } from '@/shared/api/client';
import { withQuery } from '@/shared/api/page';
import type { ListParams, Page } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';

/** Uma inspeção reprovada, como o backend a devolve (`FailedInspectionOut`). */
export interface ApiFailedInspection {
  id: number;
  request_id: number;
  process_number: string;
  elevator: {
    id: number;
    internal_reference: string | null;
    address: string;
    maintenance_company: { name: string };
  };
  performed_date: string;
  correction_deadline: string | null;
  nonconformities: string | null;
  failed_status: 'action_required' | 'resolved' | null;
  correction_notes: string | null;
  resolved_at: string | null;
  reinspection_status: ApiAssignedRequest['status'] | null;
  reinspection_result: 'approved' | 'failed' | null;
  substatus: ApiFailedSubstatus;
}

/** Onde está cada reprovada (ELEV-65), calculada no servidor pela correção e pela reinspeção. */
export type ApiFailedSubstatus =
  | 'awaiting_correction'
  | 'correction_overdue'
  | 'awaiting_reinspection_request'
  | 'reinspection_request_overdue'
  | 'reinspection_in_progress'
  | 'reinspection_approved'
  | 'reinspection_failed';

/** O texto de cada situação, pela ordem em que o processo avança. */
export const substatusLabels: Record<ApiFailedSubstatus, string> = {
  awaiting_correction: 'Aguarda correção',
  correction_overdue: 'Correção em atraso',
  awaiting_reinspection_request: 'Reinspeção por pedir',
  reinspection_request_overdue: 'Reinspeção por pedir, fora do prazo',
  reinspection_in_progress: 'Reinspeção em curso',
  reinspection_approved: 'Reinspeção aprovada',
  reinspection_failed: 'Reinspeção reprovada',
};

/** Uma reprovada como a página a mostra, com os textos em português. */
export interface FailedInspection {
  /** Id da inspeção na API, para confirmar a correção. */
  key: number;
  /** Id do pedido, para descarregar o relatório. */
  requestKey: number;
  processNumber: string;
  elevator: string;
  elevatorKey: number;
  address: string;
  company: string;
  performed: string;
  deadline: string | null;
  nonconformities: string;
  resolved: boolean;
  correctionNotes: string | null;
  resolvedAt: string | null;
  /**
   * Estado do pedido de reinspeção («Por agendar»…), ou o resultado depois de feita
   * («Aprovada», «Reprovada»); null se ainda não foi pedida.
   */
  reinspection: string | null;
  /** Onde está a reprovada («Correção em atraso»…), para o gestor ver o que pede atenção. */
  substatus: string;
}

/** Valores do separador «Correções» e o filtro que cada um envia ao servidor. */
export const failedStatusFilters = {
  'Não corrigidas': 'action_required',
  Corrigidas: 'resolved',
} as const;

const resultLabels = { approved: 'Aprovada', failed: 'Reprovada' } as const;

export function toFailedInspection(f: ApiFailedInspection): FailedInspection {
  return {
    key: f.id,
    requestKey: f.request_id,
    processNumber: f.process_number,
    elevator: f.elevator.internal_reference ?? '',
    elevatorKey: f.elevator.id,
    address: f.elevator.address,
    company: f.elevator.maintenance_company.name,
    performed: f.performed_date,
    deadline: f.correction_deadline,
    nonconformities: f.nonconformities ?? '',
    resolved: f.failed_status === 'resolved',
    correctionNotes: f.correction_notes,
    resolvedAt: f.resolved_at,
    reinspection: f.reinspection_result
      ? resultLabels[f.reinspection_result]
      : f.reinspection_status
        ? requestStatusLabels[f.reinspection_status]
        : null,
    substatus: substatusLabels[f.substatus],
  };
}

/**
 * Uma página das reprovadas que o perfil acompanha: as dos elevadores da empresa de
 * manutenção, ou todas para o gestor. O servidor filtra, pesquisa e pagina.
 */
export async function listFailedInspections(
  role: Role,
  params: ListParams = {},
  signal?: AbortSignal,
): Promise<Page<FailedInspection>> {
  const page = await api<Page<ApiFailedInspection>>(
    withQuery('/inspections/failed', params),
    role,
    { signal },
  );
  return { ...page, items: page.items.map(toFailedInspection) };
}

/** Quantas reprovadas estão por corrigir, para o contador do menu (só o total). */
export async function countPendingFailed(role: Role): Promise<number> {
  const path = withQuery('/inspections/failed', { failed_status: 'action_required', size: '1' });
  return (await api<Page<ApiFailedInspection>>(path, role)).total;
}

/** Confirma que as não conformidades de uma reprovada (`key`) foram corrigidas. */
export async function resolveFailedInspection(
  role: Role,
  key: number,
  notes: string,
): Promise<FailedInspection> {
  const resolved = await api<ApiFailedInspection>(`/inspections/failed/${key}/resolve`, role, {
    method: 'POST',
    body: { correction_notes: notes },
  });
  return toFailedInspection(resolved);
}

/** Mensagem a mostrar quando confirmar a correção falha. */
export function resolveError(error: unknown): string {
  if (error instanceof ApiError && error.status === 409)
    return 'Esta reprovação já foi dada como corrigida. Atualize a lista.';
  if (error instanceof ApiError && error.status === 422)
    return 'Indique o que foi corrigido (até 2000 caracteres).';

  return 'Não foi possível guardar a correção. Tente novamente.';
}
