import type { ReactNode } from 'react';

export function badgeTone(label: string) {
  return [
    'Válida',
    'Aprovada',
    'Resolvida',
    'Corrigida',
    'Registado',
    'Reinspeção aprovada',
  ].includes(label)
    ? 'green'
    : [
          'Em atraso',
          'Reprovada',
          'Não corrigida',
          'Rejeitado',
          'Não registado',
          'Fora do prazo',
          'Correção em atraso',
          'Reinspeção por pedir, fora do prazo',
          'Reinspeção reprovada',
        ].includes(label)
      ? 'red'
      : [
            'A vencer',
            'Por validar',
            'Submetido',
            'Aberta',
            'Por agendar',
            'Correção por confirmar',
            'Aguarda correção',
            'Reinspeção por pedir',
          ].includes(label)
        ? 'yellow'
        : ['Agendado', 'Aviso', 'Reclamação', 'Reinspeção em curso'].includes(label)
          ? 'blue'
          : 'neutral';
}

export function Badge({ children }: { children: ReactNode }) {
  const tone = badgeTone(String(children));

  return (
    <span className={`badge ${tone}`}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}
