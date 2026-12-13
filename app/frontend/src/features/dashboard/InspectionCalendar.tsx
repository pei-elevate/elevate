import { useEffect, useState } from 'react';
import { CalendarView } from '@/features/dashboard/CalendarView';
import { getCalendarMonth, getCalendarYear } from '@/features/dashboard/calendar';
import { load } from '@/features/elevators/api';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import type { Role } from '@/shared/auth/roles';

/**
 * Calendário do painel, com os eventos vindos da API: os de todo o município para o gestor, os
 * dos próprios elevadores para o proprietário (ELEV-85).
 */
export function InspectionCalendar({
  role,
  month,
  setMonth,
  dense = false,
}: {
  role: Role;
  month: string;
  setMonth: (value: string) => void;
  /** Muitos eventos: ver `CalendarView`. */
  dense?: boolean;
}) {
  const [months, setMonths] = useState(false);
  const events = usePeriod(role, month.slice(0, 7), getCalendarMonth);
  // As contagens do ano só são precisas com a vista dos meses aberta.
  const year = usePeriod(role, months ? month.slice(0, 4) : '', getCalendarYear);
  const current = months ? year : events;

  return (
    <CalendarView
      month={month}
      setMonth={setMonth}
      months={months}
      setMonths={setMonths}
      events={events.data ?? []}
      marksOf={(value) => year.data?.[value] ?? { count: 0, statuses: [] }}
      dense={dense}
      state={
        current.error ? (
          <Banner
            tone="warning"
            action={<Button onClick={current.reload}>Tentar novamente</Button>}
          >
            Não foi possível carregar o calendário.
          </Banner>
        ) : (
          !current.data && <p role="status">A carregar calendário…</p>
        )
      }
    />
  );
}

/**
 * Pede os dados de um período (mês ou ano) sempre que ele muda; vazio, não pede nada. Guardados
 * com o período, para nunca mostrar os de outro enquanto os novos carregam.
 */
function usePeriod<T>(
  role: Role,
  period: string,
  fetcher: (role: Role, period: string) => Promise<T>,
) {
  const [saved, setSaved] = useState<{ period: string; data?: T; error?: boolean } | null>(null);
  const [reloads, setReloads] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reloads é o gatilho para voltar a pedir depois de um erro
  useEffect(() => {
    if (!period) return;

    return load(
      () => fetcher(role, period),
      (data) => setSaved({ period, data }),
      () => setSaved({ period, error: true }),
    );
  }, [role, period, fetcher, reloads]);
  const current = saved?.period === period ? saved : null;

  return {
    data: current?.data,
    error: current?.error ?? false,
    reload: () => {
      setSaved(null);
      setReloads((n) => n + 1);
    },
  };
}
