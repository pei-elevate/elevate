import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { load } from '@/features/elevators/api';
import { getAssignedRequest } from '@/features/inspections/api';
import type { Elevator } from '@/features/elevators/types';
import type { Request } from '@/features/inspections/types';
import { usePrototype } from '@/app/state';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { Panel } from '@/shared/ui/Panel';
import { Summary } from '@/shared/ui/Summary';

/**
 * Pedido atribuído à empresa de inspeção indicado no endereço (pelo id da API), pedido ao
 * servidor. loading enquanto não chega; sem pedido, não existe ou é de outra empresa.
 */
export function useAssignedRequest() {
  const s = usePrototype();
  const { role, id } = s.route;
  const [state, setState] = useState<{ id: string; request?: Request } | null>(null);
  useEffect(() => {
    if (role !== 'inspecao') return;
    if (!/^\d+$/.test(id)) {
      setState({ id });
      return;
    }
    return load(
      () => getAssignedRequest(role, Number(id)),
      (request) => setState({ id, request }),
      () => setState({ id }),
    );
  }, [role, id]);
  const current = state?.id === id ? state : null;

  return { request: current?.request, loading: !current };
}

/**
 * Ecrã a mostrar quando o pedido não pode ser tratado: perfil errado, pedido inexistente ou
 * estado já alterado. Devolve null quando o formulário pode ser mostrado.
 */
export function requestUnavailable(
  role: string,
  request: Request | undefined,
  allowed: (status: string) => boolean,
  go: (page: string) => void,
): ReactNode | null {
  if (role !== 'inspecao') {
    return (
      <>
        <Heading title="Ação indisponível" />
        <Banner>Esta ação pertence à empresa de inspeção.</Banner>
      </>
    );
  }

  if (!request)
    return (
      <>
        <Heading title="Pedido não encontrado" />
        <Button onClick={() => go('atribuidas')}>Voltar às inspeções atribuídas</Button>
      </>
    );

  if (!allowed(request.status))
    return (
      <>
        <Heading title="Ação indisponível" />
        <Banner>O estado deste pedido já foi alterado. Consulte a lista de inspeções.</Banner>
        <Button onClick={() => go('atribuidas')}>Voltar às inspeções atribuídas</Button>
      </>
    );

  return null;
}

/** Enquanto o pedido não chega da API, comum ao agendamento e ao resultado. */
export function RequestLoading({ title }: { title: string }) {
  return (
    <>
      <Heading title={title} />
      <p role="status">A carregar pedido…</p>
    </>
  );
}

/**
 * Topo dos formulários de um pedido (agendamento e resultado): caminho de volta à lista
 * `parent`, título com o processo e o estado, e o erro da última gravação.
 */
export function RequestFormHeader({
  title,
  label,
  parent,
  request,
  saveError,
}: {
  title: string;
  label: string;
  parent: string;
  request: Request;
  saveError: string;
}) {
  const s = usePrototype();

  return (
    <>
      <div className="breadcrumb">
        <button onClick={() => s.go(parent)}>{label}</button>
        <span>/</span>
        <span>{request.elevator}</span>
      </div>
      <Heading
        title={title}
        description={`Processo n.º ${request.id}`}
        status={request.status}
        onBack={s.route.id ? () => s.back(parent) : undefined}
      />
      {saveError && (
        <div role="alert">
          <Banner tone="warning">{saveError}</Banner>
        </div>
      )}
    </>
  );
}

/**
 * Painel «Dados do pedido», comum ao agendamento e ao resultado. Sem elevador (pedidos da API),
 * usa os dados que vêm com o pedido.
 */
export function RequestSummary({
  request,
  elevator,
  extra = [],
}: {
  request: Request;
  elevator?: Elevator;
  extra?: [string, string][];
}) {
  return (
    <Panel title="Dados do pedido">
      <Summary
        items={[
          ['N.º de processo', request.id],
          ['Referência interna', elevator?.id ?? request.elevator],
          ['N.º DGE', elevator?.dge ?? request.dge ?? '—'],
          ['Morada', elevator?.address ?? request.address ?? '—'],
          ['Âmbito', request.scope],
          ['Empresa de manutenção', elevator?.company ?? request.company ?? '—'],
          ...extra,
        ]}
      />
    </Panel>
  );
}
