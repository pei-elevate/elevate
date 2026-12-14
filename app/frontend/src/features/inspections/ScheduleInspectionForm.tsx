import { useState } from 'react';
import type { FormEvent } from 'react';
import { successResult, usePrototype } from '@/app/state';
import { scheduleError, scheduleRequest } from '@/features/inspections/api';
import {
  RequestFormHeader,
  RequestLoading,
  RequestSummary,
  requestUnavailable,
  useAssignedRequest,
} from '@/features/inspections/inspectionRequest';
import { validateSchedule } from '@/features/inspections/validation';
import { FormShell } from '@/shared/forms/FormShell';
import { useSubmissionForm } from '@/shared/forms/useSubmissionForm';
import { localToday } from '@/shared/lib/dates';
import { Panel } from '@/shared/ui/Panel';

const title = 'Agendar inspeção';
const scheduled =
  'Inspeção agendada. A data fica visível para a Câmara, a empresa de manutenção e o proprietário.';

// Agendar um pedido por agendar (ELEV-52). O reagendamento fica para mais tarde: um pedido
// já agendado não abre aqui.
export function ScheduleInspectionForm() {
  const s = usePrototype();
  const { request, loading } = useAssignedRequest();
  const [saveError, setSaveError] = useState('');
  const form = useSubmissionForm({ dirty: s.dirty, initial: { time: '09:00' } });
  const { values, field } = form;
  const back = () => s.go('agendar');

  function submit(event: FormEvent) {
    form.submit(
      event,
      () => validateSchedule(values, form.file),
      () => {
        void saveSchedule();
      },
    );
  }

  async function saveSchedule() {
    if (request?.key === undefined) return;
    const key = request.key;

    setSaveError('');
    const show = s.modalHere();
    try {
      await form.save(async () => {
        await scheduleRequest(s.route.role, key, `${values.date}T${values.time}`);
        s.reloadCounts();
      });
    } catch (error) {
      setSaveError(scheduleError(error));
      return;
    }
    show(successResult('Inspeção agendada', scheduled, back));
  }

  if (s.route.role === 'inspecao' && loading)
    return <RequestLoading title={title} kind="schedule" />;

  const unavailable = requestUnavailable(
    s.route.role,
    request,
    (status) => status === 'Por agendar',
    s.go,
  );

  if (unavailable || !request) return unavailable;

  return (
    <>
      <RequestFormHeader
        title={title}
        label="Agendar inspeções"
        parent="agendar"
        request={request}
        saveError={saveError}
      />
      <FormShell
        form={form}
        title={title}
        onSubmit={submit}
        onCancel={back}
        submitLabel="Confirmar agendamento"
      >
        <RequestSummary request={request} />
        <Panel title="Data e hora">
          <div className="form-grid">
            {field('date', 'Data da inspeção', {
              type: 'date',
              min: localToday(),
              required: true,
            })}
            {field('time', 'Hora', { type: 'time', required: true })}
          </div>
        </Panel>
        <Panel title="Destinatários do agendamento">
          <ul className="check-list">
            <li>Câmara Municipal de Aveiro</li>
            <li>{request.company} — manutenção</li>
            <li>Proprietário do elevador</li>
          </ul>
          <p className="muted inset">
            A data fica visível nos perfis destes destinatários. Não são enviados emails.
          </p>
        </Panel>
      </FormShell>
    </>
  );
}
