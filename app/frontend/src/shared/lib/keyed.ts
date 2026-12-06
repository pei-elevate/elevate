/**
 * Cada texto com uma key única para as listas do React, mesmo que se repita: o segundo «X»
 * fica «X#2». Evita usar a posição na lista como key.
 */
export function keyed(texts: string[]): { text: string; key: string }[] {
  const seen: Record<string, number> = {};

  return texts.map((text) => {
    seen[text] = (seen[text] ?? 0) + 1;
    return { text, key: `${text}#${seen[text]}` };
  });
}
