import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { CalendarEvent, CalendarMarks } from '@/features/dashboard/calendar';
import { formatDate, localToday } from '@/shared/lib/dates';
import { keyed } from '@/shared/lib/keyed';
import { Badge, badgeTone } from '@/shared/ui/Badge';
import { Empty } from '@/shared/ui/Empty';
import { PAGE_SIZE, Pagination, usePagination } from '@/shared/ui/Pagination';

/**
 * Calendário de um mês, com os eventos por baixo, e a vista dos meses do ano. Só desenha: quem
 * o usa diz de onde vêm os eventos (`InspectionCalendar` e `MunicipalCalendar`).
 */
export function CalendarView({
  month,
  setMonth,
  months,
  setMonths,
  events,
  marksOf,
  dense = false,
  state,
}: {
  /** Primeiro dia do mês aberto (AAAA-MM-01). */
  month: string;
  setMonth: (value: string) => void;
  /** Se está aberta a vista dos meses do ano. */
  months: boolean;
  setMonths: (value: boolean) => void;
  /** Os eventos do mês aberto, por data. */
  events: CalendarEvent[];
  /** Quantos eventos tem um mês (AAAA-MM), para a vista do ano. */
  marksOf: (month: string) => CalendarMarks;
  /**
   * Muitos eventos: um ponto por estado em vez de um por evento, e a lista, por páginas, só
   * com os do dia escolhido.
   */
  dense?: boolean;
  /** A carregar ou erro, em vez da lista de eventos. */
  state?: ReactNode;
}) {
  const today = localToday();
  const [day, setDay] = useState('');
  const [flash, setFlash] = useState({ date: '', n: 0 });
  const [dir, setDir] = useState<'up' | 'down'>('down');
  const ref = useRef<HTMLDivElement>(null);
  const first = new Date(`${month}T12:00:00`);
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const label = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(first);
  const year = month.slice(0, 4);
  const ofDay = events.filter((e) => e.date === day);
  const shown = day || dense ? ofDay : events;
  // Sem dia escolhido mas com eventos no mês: falta escolher o dia, não é uma lista vazia.
  const pickDay = !day && events.length > 0;

  const pages = usePagination(shown, {
    size: dense ? PAGE_SIZE : Math.max(1, shown.length),
    reset: `${month}/${day}`,
  });

  useEffect(() => {
    // Um clique numa zona sem ação do cartão deixa de ter um dia escolhido. Com muitos eventos,
    // a lista não conta: um clique ao lado de um botão fá-la-ia desaparecer.
    const active = `button, a, input, select, textarea, label${dense ? ', .calendar-events, .pagination-footer' : ''}`;
    const card = ref.current?.closest('.panel');
    if (!card) return;
    function reset(e: Event) {
      if (!(e.target as Element).closest(active)) setDay('');
    }
    card.addEventListener('click', reset);
    return () => card.removeEventListener('click', reset);
  }, [dense]);

  function move(step: number) {
    const d = new Date(first.getFullYear(), first.getMonth() + (months ? step * 12 : step), 1);
    setMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
    setDay('');
    setDir(step > 0 ? 'up' : 'down');
  }

  function open(value: string) {
    setMonth(value);
    setDay('');
    setMonths(false);
  }

  return (
    <div className="calendar" ref={ref}>
      <div className="calendar-nav">
        <button
          className="text-button"
          aria-label={months ? 'Ano anterior' : 'Mês anterior'}
          onClick={() => move(-1)}
        >
          ‹
        </button>
        <h3 aria-live="polite">
          {months ? (
            year
          ) : (
            <button
              className="calendar-title"
              aria-label={`${label}, ver os meses de ${year}`}
              onClick={() => setMonths(true)}
            >
              {label[0].toUpperCase() + label.slice(1)}
            </button>
          )}
        </h3>
        <button
          className="text-button"
          aria-label={months ? 'Ano seguinte' : 'Mês seguinte'}
          onClick={() => move(1)}
        >
          ›
        </button>
      </div>
      {months ? (
        <div className="calendar-months">
          {Array.from({ length: 12 }, (_, i) => {
            const value = `${year}-${String(i + 1).padStart(2, '0')}-01`;
            const marks = marksOf(value.slice(0, 7));
            const name = new Intl.DateTimeFormat('pt-PT', { month: 'long' }).format(
              new Date(`${value}T12:00:00`),
            );

            return (
              <button
                key={value}
                className={today.startsWith(value.slice(0, 7)) ? 'today' : ''}
                aria-pressed={value === month}
                aria-label={`${name} de ${year}${countLabel(marks.count)}`}
                onClick={() => open(value)}
              >
                {name[0].toUpperCase() + name.slice(1)}
                <Dots statuses={marks.statuses} dense={dense} />
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <div className="calendar-grid" key={month} data-lift={dir}>
            {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((d) => (
              <span key={d} aria-hidden="true">
                {d}
              </span>
            ))}
            {Array.from({ length: offset }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: células vazias antes do dia 1, sem identidade própria
              <span key={`vazio-${i}`} />
            ))}
            {Array.from({ length: days }, (_, i) => {
              const date = month.slice(0, 8) + String(i + 1).padStart(2, '0');
              const marks = events.filter((e) => e.date === date);
              // As semanas chegam como andares, de cima para baixo.
              const floor = Math.floor((offset + i) / 7);

              return (
                <button
                  key={date === flash.date ? `${date}-${flash.n}` : date}
                  className={`${date === today ? 'today' : ''} ${date === flash.date ? 'flash' : ''}`}
                  aria-pressed={date === day}
                  aria-label={`${formatDate(date)}${countLabel(marks.length)}`}
                  onClick={() => setDay(date === day ? '' : date)}
                  style={{ '--floor': floor } as CSSProperties}
                >
                  {i + 1}
                  <Dots statuses={marks.map((e) => e.status)} dense={dense} />
                </button>
              );
            })}
          </div>
          {!state && (
            <ul className="calendar-events">
              {pages.items.map((e) => (
                <li key={e.key}>
                  <button
                    className="calendar-event"
                    aria-label={`Mostrar ${formatDate(e.date)} no calendário`}
                    onClick={() => setFlash({ date: e.date, n: flash.n + 1 })}
                  >
                    <time>{formatDate(e.date)}</time>
                    <span>
                      <strong>
                        {e.elevator} · {e.title}
                      </strong>
                      <small>{e.address}</small>
                    </span>
                  </button>
                  <Badge>{e.status}</Badge>
                </li>
              ))}
              {!shown.length && (
                <li className="calendar-empty">
                  {pickDay ? (
                    <div className="empty">
                      <p>Selecione um dia para ver os eventos.</p>
                    </div>
                  ) : (
                    <Empty>{day ? 'Sem eventos neste dia.' : 'Sem eventos neste mês.'}</Empty>
                  )}
                </li>
              )}
            </ul>
          )}
          {!state && <Pagination pagination={pages} footer />}
        </>
      )}
      {state && <div className="calendar-state">{state}</div>}
    </div>
  );
}

function countLabel(count: number) {
  return count ? `, ${count} ${count > 1 ? 'eventos' : 'evento'}` : '';
}

function Dots({ statuses, dense }: { statuses: string[]; dense: boolean }) {
  return (
    <span className="calendar-dots" aria-hidden="true">
      {keyed(dense ? [...new Set(statuses)] : statuses).map(({ text, key }) => (
        <i key={key} className={badgeTone(text)} />
      ))}
    </span>
  );
}
