import type { LoadError } from '@/features/elevators/useElevatorResource';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';

/**
 * O que as páginas de um elevador mostram enquanto ele não chega: «não encontrado» (id inválido
 * ou 404, com o regresso à lista), ou «a carregar», com o aviso e «Tentar de novo» se falhou.
 */
export function ElevatorLoading({
  notFound,
  error,
  onRetry,
  onBack,
}: {
  notFound: boolean;
  error: LoadError;
  onRetry: () => void;
  onBack: () => void;
}) {
  if (notFound)
    return (
      <>
        <Heading title="Elevador não encontrado" />
        <Button onClick={onBack}>Voltar aos elevadores</Button>
      </>
    );

  return (
    <>
      <Heading title="A carregar elevador…" />
      {error && (
        <Banner tone="warning" action={<Button onClick={onRetry}>Tentar de novo</Button>}>
          Não foi possível carregar o elevador.
        </Banner>
      )}
    </>
  );
}
