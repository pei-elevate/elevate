import { Button } from '@/shared/ui/Button';
import { usePrototype } from '@/app/state';

/** Abre o registo de um elevador novo, no painel e na lista da empresa de manutenção. */
export function RegisterElevatorButton() {
  const s = usePrototype();

  return (
    <Button variant="primary" className="add-button" onClick={() => s.go('registar')}>
      <span aria-hidden="true">+</span> Registar elevador
    </Button>
  );
}
