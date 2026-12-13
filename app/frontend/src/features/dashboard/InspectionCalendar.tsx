import { useState } from 'react';
import { CalendarView } from '@/features/dashboard/CalendarView';
import { ElevatorsState } from '@/features/elevators/ElevatorsState';
import { listElevators } from '@/features/elevators/api';
import type { Elevator } from '@/features/elevators/types';
import type { ListParams } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';
import { useServerList } from '@/shared/lib/useServerList';
import { usePrototype } from '@/app/state';

/** Calendário do proprietário: os eventos dos elevadores dados, com os pedidos de exemplo. */
function InspectionCalendar({
  items,
  month,
  setMonth,
}: {
  items: Elevator[];
  month: string;
  setMonth: (value: string) => void;
}) {
  const s = usePrototype();
  const [months, setMonths] = useState(false);
  const all = [
    ...s.requests
      .filter((r) => r.status === 'Agendado' && items.some((e) => e.id === r.elevator))
      .map((r) => ({
        date: r.scheduled.slice(0, 10),
        elevator: r.elevator,
        title: `${r.scope} agendada às ${r.scheduled.slice(11)}`,
        status: r.status,
      })),
    ...items
      .filter((e) => e.validUntil)
      .map((e) => ({
        date: e.validUntil,
        elevator: e.id,
        title: 'Fim do certificado',
        status: e.status,
      })),
  ]
    .map((e) => ({
      ...e,
      key: e.date + e.elevator + e.title,
      address: items.find((i) => i.id === e.elevator)?.address ?? '',
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const of = (value: string) => all.filter((e) => e.date.startsWith(value));

  return (
    <CalendarView
      month={month}
      setMonth={setMonth}
      months={months}
      setMonths={setMonths}
      events={of(month.slice(0, 7))}
      marksOf={(value) => ({ count: of(value).length, statuses: of(value).map((e) => e.status) })}
    />
  );
}

// Todos os elevadores do proprietário (o servidor dá até 100 por página), os primeiros a vencer
// à frente.
const calendarOptions = { inUrl: false, size: 100, fixed: { sort: 'valid_until', dir: 'asc' } };

/** O calendário do proprietário, com os eventos de todos os elevadores dele. */
export function OwnerCalendar({
  role,
  month,
  setMonth,
}: {
  role: Role;
  month: string;
  setMonth: (value: string) => void;
}) {
  const list = useServerList(
    (params: ListParams, signal: AbortSignal) => listElevators(role, params, signal),
    calendarOptions,
  );

  if (!list.items || list.error) return <ElevatorsState error={list.error} onRetry={list.reload} />;

  return <InspectionCalendar items={list.items} month={month} setMonth={setMonth} />;
}
