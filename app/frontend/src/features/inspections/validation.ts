import type { Upload, Values } from '@/shared/forms/types';
import { requiredIn, validateDateFields, validateDocument } from '@/shared/forms/validation';
import { isTime, localToday } from '@/shared/lib/dates';

export function validateSchedule(v: Values, file: Upload | null, today = localToday()) {
  const errors: Values = {};
  const required = requiredIn(errors, v);
  required('date', 'a data da inspeção');
  required('time', 'a hora');

  if (v.date && v.date < today) errors.date = 'Escolha a data de hoje ou uma data futura.';

  if (v.time && !isTime(v.time)) errors.time = 'Indique uma hora válida no formato HH:MM.';

  validateDocument(file, errors);
  validateDateFields(v, ['date'], errors);

  return errors;
}

/** `requested` é a data do pedido (AAAA-MM-DD): a inspeção não pode ser anterior. */
export function validateResult(
  v: Values,
  file: Upload | null,
  today = localToday(),
  requested = '',
) {
  const errors: Values = {};
  const required = requiredIn(errors, v);

  if (!['Aprovada', 'Reprovada'].includes(v.result))
    errors.result = 'Selecione o resultado da inspeção.';

  required('performed', 'a data de realização');

  if (v.performed > today) errors.performed = 'A data de realização não pode ser futura.';
  else if (v.performed && v.performed < requested)
    errors.performed = 'A data de realização não pode ser anterior à do pedido.';

  if (v.result === 'Reprovada') required('nonconformities', 'as não conformidades');

  if (v.result === 'Aprovada') {
    required('validUntil', 'a validade do certificado');

    if (v.validUntil && v.validUntil <= v.performed)
      errors.validUntil = 'A validade deve ser posterior à data da inspeção.';
  }

  if (!file) errors.document = 'Anexe o relatório ou certificado em PDF.';

  validateDocument(file, errors);
  validateDateFields(
    v,
    v.result === 'Aprovada' ? ['performed', 'validUntil'] : ['performed'],
    errors,
  );

  return errors;
}
