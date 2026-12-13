import { useState } from 'react';
import type { FormEvent } from 'react';
import { resolveError, resolveFailedInspection } from '@/features/inspections/failed';
import type { FailedInspection } from '@/features/inspections/failed';
import { formatDate } from '@/shared/lib/dates';
import { keyed } from '@/shared/lib/keyed';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { usePrototype } from '@/app/state';

/** O máximo que o backend aceita em «O que foi corrigido». */
const MAX_NOTES = 2000;

/**
 * Conteúdo da janela «Assinalar como corrigido» (ELEV-62): as não conformidades da reprovação
 * e o que a manutenção corrigiu, que vem preenchido com elas e pode ser alterado. Quando se
 * corrigiu é registado pelo servidor.
 */
export function ResolveCorrection({
  failed,
  onResolved,
}: {
  failed: FailedInspection;
  onResolved: () => void;
}) {
  const s = usePrototype();
  const [notes, setNotes] = useState(failed.nonconformities);
  const [fieldError, setFieldError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const items = keyed(failed.nonconformities.split('\n').filter((line) => line.trim()));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!notes.trim()) {
      setFieldError('Indique o que foi corrigido.');
      document.getElementById('correction-notes')?.focus();
      return;
    }

    setSaving(true);
    setSaveError('');
    const show = s.modalHere();
    try {
      await resolveFailedInspection(s.route.role, failed.key, notes.trim());
    } catch (error) {
      setSaveError(resolveError(error));
      setSaving(false);
      return;
    }
    onResolved();
    show({
      kind: 'result',
      title: 'Correção registada',
      body: 'Correção registada.',
      tone: 'success',
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      {saveError && (
        <div role="alert">
          <Banner tone="warning">{saveError}</Banner>
        </div>
      )}
      <p>
        Confirma que todas as não conformidades de {failed.elevator} foram corrigidas? O resultado
        original da inspeção mantém-se no histórico.
      </p>
      <p>Não conformidades da inspeção de {formatDate(failed.performed)}:</p>
      <ul>
        {items.map((item) => (
          <li key={item.key}>{item.text}</li>
        ))}
      </ul>
      <div className="field wide">
        <label htmlFor="correction-notes">
          O que foi corrigido<span aria-hidden="true"> *</span>
        </label>
        <textarea
          id="correction-notes"
          name="correctionNotes"
          rows={4}
          required
          maxLength={MAX_NOTES}
          value={notes}
          aria-invalid={!!fieldError}
          aria-describedby={fieldError ? 'correction-notes-error' : undefined}
          onChange={(e) => {
            setNotes(e.target.value);
            if (fieldError) setFieldError('');
          }}
        />
        {fieldError && (
          <span id="correction-notes-error" className="field-error">
            {fieldError}
          </span>
        )}
      </div>
      {/* Como o backend avisa o proprietário: aviso e email se ainda não pediu a reinspeção;
          só o aviso se já a pediu. */}
      <p>
        {failed.reinspection
          ? 'O proprietário será avisado de que a correção foi feita.'
          : 'O proprietário será informado por email de que pode pedir a reinspeção.'}{' '}
        A correção fica registada no elevador, visível para o proprietário e para a Câmara Municipal
        de Aveiro.
      </p>
      <div className="form-actions">
        <Button type="button" onClick={() => s.setModal(null)}>
          Cancelar
        </Button>
        <Button type="submit" className="primary" disabled={saving}>
          {saving ? 'A guardar…' : 'Confirmar correção'}
        </Button>
      </div>
    </form>
  );
}
