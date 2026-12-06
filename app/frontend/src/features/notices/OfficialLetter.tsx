import { Fragment } from 'react';
import type { ReactNode } from 'react';
import type { Elevator } from '@/features/elevators/types';
import { formatDate } from '@/shared/lib/dates';
import { keyed } from '@/shared/lib/keyed';
import { Summary } from '@/shared/ui/Summary';

/**
 * Ofício da Câmara, mostrado na janela de um aviso (o assunto é o título da janela).
 * details: mostrar o quadro do elevador. Os avisos da API já o identificam no texto; os
 * simulados do protótipo têm um texto genérico e precisam dele.
 */
export function OfficialLetter({
  date,
  body,
  elevator,
  details = false,
}: {
  date: string;
  body: string;
  elevator: Elevator;
  details?: boolean;
}) {
  return (
    <>
      <div className="letter-header">
        <strong>CÂMARA MUNICIPAL DE AVEIRO</strong>
        <p>{`Ofício · ${formatDate(date)}`}</p>
      </div>
      <p>
        <strong>Para:</strong> {elevator.owner}
      </p>
      <div className="letter-body">
        {keyed(paragraphs(body).map((lines) => lines.join('\n'))).map((paragraph) => {
          const lines = keyed(paragraph.text.split('\n'));
          // Depois de um título («Correções indicadas…:») vem texto escrito por outra pessoa
          // (a manutenção): fica tal como foi escrito, sem negritos.
          const quoted = isHeading(lines[0].text);

          return (
            <p key={paragraph.key}>
              {lines.map((line, i) => (
                <Fragment key={line.key}>
                  {i > 0 && <br />}
                  {quoted && i > 0 ? line.text : emphasize(line.text)}
                </Fragment>
              ))}
            </p>
          );
        })}
      </div>
      {details && (
        <Summary
          items={[
            ['Referência interna', elevator.id],
            ['N.º DGE', elevator.dge],
            ['Morada', elevator.address],
            ['Empresa de manutenção', elevator.company],
            ['Certificado válido até', formatDate(elevator.validUntil)],
          ]}
        />
      )}
    </>
  );
}

/**
 * O texto do aviso em parágrafos (separados por uma linha em branco), cada um com as suas
 * linhas: é assim que o backend escreve os avisos e os emails (ex.: «Elevador:» e «Morada:»).
 */
function paragraphs(text: string) {
  return text
    .split(/\n\s*\n/)
    .map((block) => block.split('\n').filter((line) => line.trim()))
    .filter((lines) => lines.length);
}

// Um rótulo no início da linha («Elevador:», «Correções indicadas…:»): curto e sem números,
// para não apanhar frases que têm dois pontos depois de uma data.
const LABEL = /^([^:\d]{1,60}):(.*)$/;
const DATE = /(\d{2}\/\d{2}\/\d{4})/;

/** Uma linha que é só um rótulo («Correções indicadas pela empresa de manutenção:»). */
function isHeading(line: string) {
  const label = LABEL.exec(line);
  return !!label && !label[2].trim();
}

/** A linha com as palavras-chave a negrito: o rótulo no início e as datas. */
function emphasize(line: string): ReactNode {
  const label = LABEL.exec(line);
  if (!label) return dates(line);

  return (
    <>
      <strong>{`${label[1]}:`}</strong>
      {dates(label[2])}
    </>
  );
}

function dates(text: string): ReactNode {
  return keyed(text.split(DATE)).map((part) =>
    DATE.test(part.text) ? (
      <strong key={part.key}>{part.text}</strong>
    ) : (
      <Fragment key={part.key}>{part.text}</Fragment>
    ),
  );
}
