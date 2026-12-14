import type { Request } from '@/features/inspections/types';
import { ApiError, api, apiFile } from '@/shared/api/client';
import { withQuery } from '@/shared/api/page';
import type { ListParams, Page } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';

/** Pedido atribuído à empresa de inspeção, como o backend o devolve (`AssignedRequestOut`). */
export interface ApiAssignedRequest {
  id: number;
  process_number: string;
  type: 'periodic' | 'extraordinary' | 'reinspection';
  status: 'awaiting_scheduling' | 'scheduled' | 'completed';
  submitted_at: string;
  scheduled_at: string | null;
  // A última alteração: chegada, agendamento ou resultado (ELEV-87).
  updated_at: string;
  elevator: {
    internal_reference: string | null;
    dge_number: string | null;
    address: string;
    maintenance_company: { name: string; phone: string | null; email: string | null };
  };
  inspection: {
    performed_date: string;
    result: 'approved' | 'failed';
  } | null;
}

/**
 * Pedido acompanhado pela empresa de manutenção ou pelo gestor, como o backend o devolve
 * (`RequestStatusOut`): também traz a empresa de inspeção que o trata.
 */
export interface ApiTrackedRequest extends ApiAssignedRequest {
  elevator: ApiAssignedRequest['elevator'] & { id: number };
  inspection_company: { name: string; phone: string | null; email: string | null };
  // Reinspeção pedida antes da correção, ou depois do prazo (ELEV-76).
  correction_pending: boolean;
  past_deadline: boolean;
}

export const requestStatusLabels: Record<ApiAssignedRequest['status'], string> = {
  awaiting_scheduling: 'Por agendar',
  scheduled: 'Agendado',
  completed: 'Concluído',
};

export const scopes: Record<ApiAssignedRequest['type'], string> = {
  periodic: 'Inspeção',
  extraordinary: 'Inspeção extraordinária',
  reinspection: 'Reinspeção',
};

export const results: Record<'approved' | 'failed', string> = {
  approved: 'Aprovada',
  failed: 'Reprovada',
};

/** Uma página dos pedidos atribuídos à empresa de inspeção, já no formato da tabela. */
export async function listAssignedRequests(
  role: Role,
  params: ListParams = {},
  signal?: AbortSignal,
): Promise<Page<Request>> {
  const page = await api<Page<ApiAssignedRequest>>(
    withQuery('/inspections/assigned', params),
    role,
    { signal },
  );
  return { ...page, items: page.items.map(toRequest) };
}

/** Um pedido atribuído à empresa de inspeção (`key` é o id da API). */
export async function getAssignedRequest(role: Role, key: number): Promise<Request> {
  return toRequest(await api<ApiAssignedRequest>(`/inspections/assigned/${key}`, role));
}

/** Quantos pedidos há, ao todo e por estado (com os rótulos em português). */
export interface RequestCounts {
  total: number;
  byStatus: Record<string, number>;
}

type ApiRequestCounts = { total: number; by_status: Record<ApiAssignedRequest['status'], number> };

function toCounts(counts: ApiRequestCounts): RequestCounts {
  return {
    total: counts.total,
    byStatus: Object.fromEntries(
      Object.entries(counts.by_status).map(([k, n]) => [
        requestStatusLabels[k as ApiAssignedRequest['status']],
        n,
      ]),
    ),
  };
}

/** Contagens dos pedidos que o perfil acompanha; com `open`, sem os concluídos. */
export async function getRequestCounts(role: Role, { open = false } = {}) {
  const path = withQuery('/inspections/requests/counts', { open: open ? 'true' : undefined });
  return toCounts(await api<ApiRequestCounts>(path, role));
}

/** Contagens dos pedidos atribuídos à empresa de inspeção. */
export async function getAssignedCounts(role: Role) {
  return toCounts(await api<ApiRequestCounts>('/inspections/assigned/counts', role));
}

/** Agenda um pedido por agendar: `scheduledAt` é a data e hora locais, sem fuso (2026-12-02T10:00). */
export function scheduleRequest(role: Role, key: number, scheduledAt: string) {
  return api<ApiAssignedRequest>(`/inspections/requests/${key}/schedule`, role, {
    method: 'POST',
    body: { scheduled_at: scheduledAt },
  });
}

/** Mensagem a mostrar quando o agendamento falha. */
export function scheduleError(error: unknown): string {
  if (error instanceof ApiError && error.status === 409)
    return 'Este pedido já foi agendado ou concluído. Atualize a lista.';
  if (error instanceof ApiError && error.status === 422)
    return 'Escolha a data de hoje ou uma data futura.';

  return 'Não foi possível agendar a inspeção. Tente novamente.';
}

/** Regras do município para o formulário do resultado (`InspectionSettingsOut`). */
export interface InspectionSettings {
  /** Dias que o proprietário tem, após uma reprovação, para pedir a reinspeção. */
  reinspection_request_days: number;
}

export function fetchInspectionSettings(role: Role) {
  return api<InspectionSettings>('/inspections/settings', role);
}

/** Valores do formulário do resultado, com as datas já em AAAA-MM-DD. */
export type ResultValues = Record<string, string>;

/**
 * Submete o resultado e o PDF de um pedido agendado (`key` é o id da API). Só vão os campos
 * do resultado escolhido: a validade se aprovada, as não conformidades se reprovada. O prazo de
 * correção não vai: o backend calcula-o a partir da data de realização.
 */
export function submitResult(role: Role, key: number, values: ResultValues, report: File) {
  const approved = values.result === 'Aprovada';
  const body = new FormData();
  body.append('result', approved ? 'approved' : 'failed');
  body.append('performed_date', values.performed);
  if (approved) body.append('valid_until', values.validUntil);
  else body.append('nonconformities', values.nonconformities ?? '');
  body.append('report', report);

  return api<ApiAssignedRequest>(`/inspections/requests/${key}/result`, role, {
    method: 'POST',
    body,
  });
}

/**
 * Descarrega o relatório (PDF) da inspeção de um pedido (`key` é o id da API) e guarda-o com o
 * nome que o backend indica. Uma ligação simples não chega: o pedido leva o cabeçalho do perfil.
 */
export async function downloadReport(role: Role, key: number) {
  const { blob, name } = await apiFile(`/inspections/requests/${key}/report`, role);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Mensagem a mostrar quando a submissão do resultado falha. */
export function resultError(error: unknown): string {
  if (error instanceof ApiError && error.status === 409)
    return 'Este pedido já não está agendado: pode já ter resultado. Atualize a lista.';
  if (error instanceof ApiError && error.status === 422)
    return 'Verifique os dados do resultado e o PDF (até 10 MB).';

  return 'Não foi possível submeter o resultado. Tente novamente.';
}

/**
 * Uma página dos pedidos que o perfil acompanha: os dos elevadores do proprietário ou da
 * empresa de manutenção, ou todos para o gestor. Quem chama decide se pede `open=true`.
 */
export async function listRequests(
  role: Role,
  params: ListParams = {},
  signal?: AbortSignal,
): Promise<Page<Request>> {
  const page = await api<Page<ApiTrackedRequest>>(
    withQuery('/inspections/requests', params),
    role,
    { signal },
  );
  return { ...page, items: page.items.map(toTrackedRequest) };
}

/**
 * Os pedidos mais recentes, com o resultado dos concluídos, para o painel de cada perfil. O
 * gestor só vê cinco, e só os que ainda não estão concluídos (ELEV-85). Ao proprietário, os que
 * mudaram por último (ELEV-87); aos outros, os que chegaram por último.
 */
export async function listRecentRequests(role: Role) {
  const path = withQuery('/inspections/requests', {
    sort: role === 'proprietario' ? 'updated_at' : 'submitted_at',
    dir: 'desc',
    ...(role === 'gestor' ? { size: '5', open: 'true' } : { size: '6' }),
  });
  return (await api<Page<ApiTrackedRequest>>(path, role)).items;
}

/**
 * Pede os pedidos mais recentes do painel e entrega-os já no formato da tabela, ou avisa do
 * erro. Devolve uma função que cancela: uma resposta que chegue depois já não é entregue.
 */
export function loadRecentRequests(
  role: Role,
  onLoad: (items: Request[]) => void,
  onError: () => void,
) {
  return loadInto(listRecentRequests(role), toTrackedRequest, onLoad, onError);
}

function loadInto<T>(
  pending: Promise<T[]>,
  convert: (item: T) => Request,
  onLoad: (items: Request[]) => void,
  onError: () => void,
) {
  let cancelled = false;
  pending
    .then((items) => {
      if (!cancelled) onLoad(items.map(convert));
    })
    .catch(() => {
      if (!cancelled) onError();
    });

  return () => {
    cancelled = true;
  };
}

/** Converte para o formato que a tabela de pedidos já usa, com os textos em português. */
export function toRequest(r: ApiAssignedRequest): Request {
  return {
    id: r.process_number,
    key: r.id,
    elevator: r.elevator.internal_reference ?? '',
    dge: r.elevator.dge_number ?? '—',
    date: r.submitted_at.slice(0, 10),
    scope: scopes[r.type],
    status: requestStatusLabels[r.status],
    // Data e hora sem segundos, como nos dados de exemplo (2026-11-19T10:00).
    scheduled: r.scheduled_at?.slice(0, 16) ?? '',
    result: r.inspection ? results[r.inspection.result] : '',
    performed: r.inspection?.performed_date,
    updated: r.updated_at.slice(0, 16),
    address: r.elevator.address,
    company: r.elevator.maintenance_company.name,
  };
}

/** Como toRequest, com a empresa de inspeção que trata o pedido e o id do elevador. */
export function toTrackedRequest(r: ApiTrackedRequest): Request {
  return {
    ...toRequest(r),
    inspectionCompany: r.inspection_company.name,
    elevatorKey: r.elevator.id,
    correctionPending: r.correction_pending ?? false,
    pastDeadline: r.past_deadline ?? false,
  };
}
