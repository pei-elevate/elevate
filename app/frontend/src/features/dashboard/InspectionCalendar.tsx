import { useState } from 'react';
import { CalendarView } from '@/features/dashboard/CalendarView';
import type { Elevator } from '@/features/elevators/types';
import { usePrototype } from '@/app/state';

/** Calendário do proprietário: os eventos dos elevadores dados, com os pedidos de exemplo. */
export function InspectionCalendar({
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
