import { useEffect, useState } from 'react';
import { fetchInspectionSettings } from '@/features/inspections/api';
import type { Role } from '@/shared/auth/roles';
import { addDays, formatDate, isISODate } from '@/shared/lib/dates';

/** Dias que o município dá ao proprietário para pedir a reinspeção, ou `null` sem resposta. */
function useReinspectionDays(role: Role) {
  const [days, setDays] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    fetchInspectionSettings(role)
      .then((settings) => current && setDays(settings.reinspection_request_days))
      .catch(() => current && setFailed(true));

    return () => {
      current = false;
    };
  }, [role]);

  return { days, failed };
}

/**
 * Prazo de correção de uma reprovação: não se escreve, é a data de realização mais os dias que o
 * proprietário tem para pedir a reinspeção. O backend calcula-o da mesma forma ao gravar.
 */
export function CorrectionDeadline({
  role,
  performed,
  company,
}: {
  role: Role;
  performed: string;
  /** Empresa de manutenção do elevador, que tem de corrigir. */
  company: string;
}) {
  const { days, failed } = useReinspectionDays(role);

  return (
    <div className="field">
      <span id="deadline-label" className="field-label">
        Prazo de correção
      </span>
      <p className="field-hint" aria-live="polite">
        {deadlineText(days, failed, performed, company)}
      </p>
    </div>
  );
}

function deadlineText(days: number | null, failed: boolean, performed: string, company: string) {
  if (failed) return 'Calculado pela Câmara a partir da data de realização.';
  if (days === null) return 'A calcular o prazo…';

  const who = `A ${company} terá de corrigir as não conformidades`;

  return isISODate(performed) ? (
    <>
      {who} até ao dia <strong>{formatDate(addDays(performed, days))}</strong>.
    </>
  ) : (
    `${who} até ${days} dias após a data de realização.`
  );
}
