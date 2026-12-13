import { getElevator, toElevator } from '@/features/elevators/api';
import { elevatorDataSections } from '@/features/elevators/elevatorData';
import { detailPage, listLabel, listPage } from '@/features/elevators/links';
import { elevatorKey, useElevatorResource } from '@/features/elevators/useElevatorResource';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { Panel } from '@/shared/ui/Panel';
import { Summary } from '@/shared/ui/Summary';
import { usePrototype } from '@/app/state';

/**
 * «Ver todos os dados» de um elevador (ELEV-86): os dados da ficha numa página própria, com
 * endereço, em vez de numa janela. Pede o mesmo `GET /elevators/{id}` que a ficha, para que
 * recarregar ou abrir o endereço diretamente também funcione.
 */
export function ElevatorDataPage() {
  const s = usePrototype();
  const role = s.route.role;
  const key = elevatorKey(s.route.id);
  const detail = useElevatorResource(getElevator, role, key);
  // A origem da ficha (ex.: «Inspeções reprovadas») segue para lá ao voltar.
  const toList = () => s.go(s.origin?.page || listPage(role));
  const toDetails = () => s.go(detailPage(role), s.route.id, role, s.origin);

  if (key === null || detail.error === 'not_found')
    return (
      <>
        <Heading title="Elevador não encontrado" />
        <Button onClick={() => s.go(listPage(role))}>Voltar aos elevadores</Button>
      </>
    );
  if (!detail.data)
    return (
      <>
        <Heading title="A carregar elevador…" />
        {detail.error && (
          <Banner tone="warning" action={<Button onClick={detail.retry}>Tentar de novo</Button>}>
            Não foi possível carregar o elevador.
          </Banner>
        )}
      </>
    );

  const e = toElevator(detail.data);

  return (
    <>
      <div className="breadcrumb">
        <button onClick={toList}>{s.origin?.label || listLabel(role)}</button>
        <span>/</span>
        <button onClick={toDetails}>{e.id}</button>
        <span>/</span>
        <span>Dados</span>
      </div>
      <Heading
        title={`Dados do elevador ${e.id}`}
        description={`${e.owner} · ${e.address}, Aveiro`}
        onBack={() => s.back(detailPage(role), s.route.id)}
      />
      {elevatorDataSections(detail.data).map(([title, items]) => (
        <Panel key={title} title={title}>
          <Summary items={items} />
        </Panel>
      ))}
    </>
  );
}
