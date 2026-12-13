import type { ButtonHTMLAttributes } from 'react';

// Os botões de ação usam todos este componente. Os <button> escritos diretamente nas páginas
// não são de ação: ligações com aspeto de texto (text-button), separadores, paginação, dias do
// calendário, menu, pesquisa e lista de seleção.
// TODO: muitos desses não têm `type`, que por omissão é "submit" (dentro de um <form>,
// submetia-o). Hoje nenhum está dentro de um formulário. Dar-lhes um `type` explícito e depois
// ligar a regra useButtonType no biome.jsonc. `npm run lint` com a regra ligada lista-os todos.

/**
 * Tipo de ação do botão. Todos têm o mesmo tamanho; só o fundo muda.
 * - `primary`: a ação principal do ecrã ou da janela (guardar, confirmar, agendar, validar,
 *   registar um elevador ou um alvará).
 * - `secondary` (por omissão): as ações de apoio (cancelar, fechar, tentar de novo).
 * - `danger`: as ações que recusam ou apagam (rejeitar um registo).
 */
export type ButtonVariant = 'primary' | 'secondary' | 'danger';

export function Button({
  children,
  className = '',
  type = 'button',
  variant = 'secondary',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const classes = ['button', variant === 'secondary' ? '' : variant, className].filter(Boolean);

  return (
    <button type={type} className={classes.join(' ')} {...props}>
      {children}
    </button>
  );
}
