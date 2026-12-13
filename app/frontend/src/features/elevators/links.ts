import type { Elevator } from '@/features/elevators/types';
import type { Role } from '@/shared/auth/roles';

export function detailPage(role: Role) {
  return role === 'gestor' ? 'historico' : 'detalhes';
}

/** Lista de onde se chega à ficha de um elevador, e o seu nome no caminho do topo. */
export function listPage(role: Role) {
  return role === 'gestor' ? 'cadastro' : 'elevadores';
}

export function listLabel(role: Role) {
  if (role === 'gestor') return 'Elevadores registados';
  if (role === 'manutencao') return 'Painel geral';
  if (role === 'proprietario') return 'Os meus elevadores';
  return 'Elevadores';
}

/** Perfis que podem abrir a ficha de um elevador (os outros recebem 403 da API). */
export function canViewElevators(role: string) {
  return role === 'proprietario' || role === 'manutencao' || role === 'gestor';
}

/**
 * Id da ficha (o id da API) a partir da referência interna, para os ecrãs que ainda usam os
 * mocks. Sem correspondência, fica a referência, e a ficha mostra «não encontrado».
 */
export function detailId(reference: string, items: Pick<Elevator, 'id' | 'key'>[] | null) {
  const key = items?.find((e) => e.id === reference)?.key;
  return key === undefined ? reference : String(key);
}
