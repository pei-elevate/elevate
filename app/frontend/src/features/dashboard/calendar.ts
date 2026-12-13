import { certificateLabels } from '@/features/elevators/api';
import { requestStatusLabels, scopes } from '@/features/inspections/api';
import { api } from '@/shared/api/client';
import { withQuery } from '@/shared/api/page';
import type { Role } from '@/shared/auth/roles';

/** Evento do calendário: uma inspeção agendada ou o fim de um certificado. */
export interface CalendarEvent {
  key: string;
  /** AAAA-MM-DD. */
  date: string;
  elevator: string;
  title: string;
  status: string;
  address: string;
}

/** Quantos eventos há num dia ou mês e os estados deles, para os pontos. */
export interface CalendarMarks {
  count: number;
  statuses: string[];
}

type CertificateStatus = keyof typeof certificateLabels;

interface ApiCalendarElevator {
  id: number;
  internal_reference: string;
  address: string;
}

/** Eventos de um mês, dos elevadores que o perfil vê (`CalendarMonthOut`). */
interface ApiCalendarMonth {
  inspections: {
    request_id: number;
    type: keyof typeof scopes;
    scheduled_at: string;
    elevator: ApiCalendarElevator;
  }[];
  certificates: {
    valid_until: string;
    certificate_status: CertificateStatus;
    elevator: ApiCalendarElevator;
  }[];
}

/** Quantos eventos tem um mês (`CalendarMonthCountsOut`). */
interface ApiCalendarMonthCounts {
  month: number;
  scheduled: number;
  certificates: Partial<Record<CertificateStatus, number>>;
}

/** Os eventos do mês `month` (AAAA-MM), por data. */
export async function getCalendarMonth(role: Role, month: string): Promise<CalendarEvent[]> {
  const [year, number] = month.split('-');
  const path = withQuery('/elevators/calendar', { year, month: String(Number(number)) });
  const { inspections, certificates } = await api<ApiCalendarMonth>(path, role);

  return [
    ...inspections.map((i) => ({
      key: `inspecao-${i.request_id}`,
      date: i.scheduled_at.slice(0, 10),
      elevator: i.elevator.internal_reference,
      title: `${scopes[i.type]} agendada às ${i.scheduled_at.slice(11, 16)}`,
      status: requestStatusLabels.scheduled,
      address: i.elevator.address,
    })),
    ...certificates.map((c) => ({
      key: `certificado-${c.elevator.id}`,
      date: c.valid_until,
      elevator: c.elevator.internal_reference,
      title: 'Fim do certificado',
      status: certificateLabels[c.certificate_status],
      address: c.elevator.address,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

/** As contagens dos meses de um ano, por mês (AAAA-MM). */
export async function getCalendarYear(
  role: Role,
  year: string,
): Promise<Record<string, CalendarMarks>> {
  const months = await api<ApiCalendarMonthCounts[]>(
    withQuery('/elevators/calendar/months', { year }),
    role,
  );

  return Object.fromEntries(
    months.map(({ month, scheduled, certificates }) => {
      const statuses = Object.entries(certificates) as [CertificateStatus, number][];

      return [
        `${year}-${String(month).padStart(2, '0')}`,
        {
          count: statuses.reduce((sum, [, n]) => sum + n, scheduled),
          statuses: [
            ...(scheduled ? [requestStatusLabels.scheduled] : []),
            ...statuses.map(([status]) => certificateLabels[status]),
          ],
        },
      ];
    }),
  );
}
