import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { DataTable } from '@/shared/ui/DataTable';
import type { Header } from '@/shared/ui/DataTable';
import { pageNumbers } from '@/shared/ui/Pagination';

/**
 * Enquanto os dados carregam: o leitor de ecrã ouve o texto (`label`, como «A carregar pedidos…»)
 * e quem vê o ecrã vê o esqueleto com a forma do conteúdo, que o leitor de ecrã salta.
 */
export function Loading({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="loading-skeleton" role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" inert>
        {children}
      </div>
    </div>
  );
}

const lines = (count: number) => Array.from({ length: count }, (_, i) => i);

/**
 * As linhas do esqueleto de uma lista cujo total ainda não se sabe. Nem uma página cheia, que
 * encolhia muito quando a lista tem poucos itens, nem uma só linha, que crescia muito quando
 * tem muitos.
 */
export const UNKNOWN_ROWS = 5;

/**
 * Quantas linhas terá a página `page` de uma lista de `total` itens, `size` por página: as linhas
 * do esqueleto, para ocupar o mesmo que a lista. Sem lista vazia (tem a linha da mensagem). Sem
 * o total (ainda não se sabe, ou a lista está filtrada), `UNKNOWN_ROWS`.
 */
export function expectedRows(total: number | null | undefined, page: number, size: number): number {
  if (total === null || total === undefined) return Math.min(size, UNKNOWN_ROWS);
  return Math.max(1, Math.min(size, total - (page - 1) * size));
}

/**
 * A navegação entre páginas (`Pagination`) de uma lista de `total` itens, `size` por página, na
 * primeira página, com a marcação da verdadeira: o intervalo e os botões, cinzentos. Só se a lista
 * vai ter mais do que uma página; sem o total, não se sabe, e fica sem ela.
 */
export function SkeletonPagination({ total, size }: { total?: number | null; size: number }) {
  if (!total || total <= size) return null;
  const pages = Math.ceil(total / size);

  return (
    <nav className="pagination" aria-hidden="true" inert>
      <span className="pagination-range">
        <Txt>{`1–${size} de ${total}`}</Txt>
      </span>
      <button type="button" className="pagination-button bone-solid">
        <span className="bone-icon" />
      </button>
      {pageNumbers(1, pages).map((n, i) =>
        n === '…' ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: os saltos não têm identidade própria
          <span key={`gap-${i}`} className="pagination-gap">
            …
          </span>
        ) : (
          <button type="button" key={n} className="pagination-button page bone-solid">
            {n}
          </button>
        ),
      )}
      <button type="button" className="pagination-button bone-solid">
        <span className="bone-icon" />
      </button>
    </nav>
  );
}

/**
 * O total no rodapé de uma lista a carregar (ex.: «14 pedido(s)»): o número, se já se sabe, ou
 * uma página cheia, em texto de exemplo.
 */
export function SkeletonTotal({ text }: { text: string }) {
  return (
    <span aria-hidden="true">
      <Txt>{text}</Txt>
    </span>
  );
}

/**
 * Texto de exemplo, transparente e pintado de cinzento por baixo: quebra de linha como o texto
 * verdadeiro com o mesmo comprimento, por isso o esqueleto cresce como a página em qualquer
 * largura de ecrã.
 */
export function Txt({ children }: { children: string }) {
  return <span className="bone-text">{children}</span>;
}

/** Uma etiqueta de estado (`Badge`) com o texto de exemplo, toda cinzenta. */
export function SkeletonBadge({ children }: { children: string }) {
  return (
    <span className="badge bone-solid" aria-hidden="true">
      <i />
      {children}
    </span>
  );
}

/**
 * Um botão (`Button`) com o texto de exemplo, todo cinzento. É um <button> verdadeiro, para ter a
 * letra e a altura do verdadeiro; só aparece dentro de zonas `inert` (fora do teclado e do leitor
 * de ecrã). `className` como o do botão; `icon` reserva o lugar do ícone antes do texto.
 */
export function SkeletonButton({
  children,
  className = '',
  icon = false,
}: {
  children: string;
  className?: string;
  icon?: boolean;
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`button bone-solid${className ? ` ${className}` : ''}`}
    >
      {icon && <span className="bone-icon" />}
      {children}
    </button>
  );
}

/** Um botão de texto com ícone (ex.: «Detalhes», «Descarregar relatório»), como o SkeletonButton. */
export function SkeletonLink({ children }: { children: string }) {
  return (
    <button type="button" tabIndex={-1} className="text-button">
      <span className="bone-icon" />
      <span className="bone-text">{children}</span>
    </button>
  );
}

// Cabeçalhos ordenáveis sem efeito: só para terem o mesmo tamanho que os verdadeiros.
const NO_SORT = { onSort: () => {} };

/**
 * Uma tabela a carregar: o mesmo DataTable, com o cabeçalho e as opções da verdadeira (as
 * larguras das colunas saem do mesmo cálculo), e `rows` linhas de exemplo com a marcação das
 * verdadeiras (`Txt`, `SkeletonBadge`…), indexadas pelo título de cada coluna. Com várias em
 * `row`, alternam: a variedade típica dos dados (moradas longas e curtas…) dá às colunas as
 * larguras que os verdadeiros lhes dão. Uma coluna sem exemplo leva uma data. É outra instância do DataTable, por isso as larguras
 * medidas no esqueleto não passam para a tabela dos dados.
 */
export function SkeletonTable({
  headers,
  row,
  rows = 5,
  sortable = false,
  stacked = false,
  even = false,
}: {
  headers: Header[];
  row: Record<string, ReactNode> | Record<string, ReactNode>[];
  rows?: number;
  /** A tabela verdadeira tem cabeçalhos ordenáveis (`sort` do DataTable). */
  sortable?: boolean;
  /** Como o `stacked` do DataTable: cartões em ecrãs estreitos, com o título em cada célula. */
  stacked?: boolean;
  /** Como o `even` do DataTable: colunas com o mesmo espaço. */
  even?: boolean;
}) {
  const labels = headers.map((h) => (typeof h === 'string' ? h : h.label));
  const samples = Array.isArray(row) ? row : [row];
  return (
    <DataTable
      headers={headers}
      sort={sortable ? NO_SORT : undefined}
      stacked={stacked}
      even={even}
    >
      {lines(rows).map((r) => (
        <tr key={`row-${r}`}>
          {labels.map((h) => (
            <td key={h}>{samples[r % samples.length][h] ?? <Txt>00/00/0000</Txt>}</td>
          ))}
        </tr>
      ))}
    </DataTable>
  );
}

/**
 * Linhas a carregar dentro de uma tabela que já existe (ex.: o histórico do elevador, por baixo
 * do cabeçalho verdadeiro): `rows` cópias de `row`, uma célula de exemplo por coluna. O texto
 * para o leitor de ecrã vai na primeira célula, porque uma tabela não pode ter outra coisa entre
 * as linhas.
 */
export function SkeletonTableRows({
  label,
  row,
  rows = 1,
}: {
  label: string;
  row: ReactNode[];
  rows?: number;
}) {
  return (
    <>
      {lines(rows).map((r) => (
        <tr key={`row-${r}`} className="loading-skeleton">
          {row.map((cell, col) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: as colunas do esqueleto nunca mudam de ordem
            <td key={`cell-${col}`}>
              {r === 0 && col === 0 && (
                <span className="sr-only" role="status">
                  {label}
                </span>
              )}
              <span aria-hidden="true" inert>
                {cell}
              </span>
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/**
 * Um painel de dados a carregar, com a marcação do verdadeiro (`Panel` com `Summary`): o título
 * e os pares «rótulo / valor» de `items`, com texto de exemplo do comprimento típico, que quebra
 * de linha como o verdadeiro. `action` põe no cabeçalho do painel o botão «Ver todos os dados».
 */
export function SkeletonDetail({
  title,
  items,
  action = false,
}: {
  title: string;
  items: [string, string][];
  action?: boolean;
}) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>
          <Txt>{title}</Txt>
        </h2>
        {action && <SkeletonButton>Ver todos os dados</SkeletonButton>}
      </div>
      <dl className="summary">
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>
              <Txt>{label}</Txt>
            </dt>
            <dd>
              <Txt>{value}</Txt>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Um campo de formulário a carregar, com o rótulo e a nota verdadeiros: uma caixa (`input`), uma
 * caixa de texto (`textarea`) ou o seletor de ficheiros (`upload`). `wide` ocupa a linha toda.
 */
export type SkeletonField = {
  label?: string;
  hint?: string;
  control?: 'input' | 'textarea' | 'upload';
  wide?: boolean;
};

/**
 * Uma caixa de formulário de exemplo: o mesmo elemento (`input` ou `textarea`), só de leitura e
 * cinzento, para ter sempre a altura da verdadeira (depende da letra, que pode ainda não ter
 * carregado). Fica dentro de uma zona `inert`, fora do teclado.
 */
export function SkeletonControl({ rows }: { rows?: number }) {
  return rows ? (
    <textarea className="bone-solid" rows={rows} readOnly tabIndex={-1} aria-hidden="true" />
  ) : (
    <input className="bone-solid" readOnly tabIndex={-1} aria-hidden="true" />
  );
}

function FieldSkeleton({ label, hint, control = 'input', wide = false }: SkeletonField) {
  const note = hint && (
    <p className="field-hint">
      <Txt>{hint}</Txt>
    </p>
  );

  return (
    <div className={`field${wide || control === 'upload' ? ' wide' : ''}`}>
      {label && (
        <span className="field-label">
          <Txt>{label}</Txt>
        </span>
      )}
      {control === 'upload' ? (
        <>
          {note}
          <div className="file-picker">
            <button type="button" className="file-picker-button bone-solid" tabIndex={-1}>
              Escolher ficheiro
            </button>
            <span className="file-picker-name">
              <Txt>Nenhum ficheiro selecionado</Txt>
            </span>
          </div>
        </>
      ) : (
        <>
          <SkeletonControl rows={control === 'textarea' ? 4 : undefined} />
          {hint && (
            <small>
              <Txt>{hint}</Txt>
            </small>
          )}
        </>
      )}
    </div>
  );
}

/** Um painel de formulário a carregar: o título e os campos, com a marcação do verdadeiro. */
export function SkeletonFieldsPanel({ title, fields }: { title: string; fields: SkeletonField[] }) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>
          <Txt>{title}</Txt>
        </h2>
      </div>
      <div className="form-grid">
        {fields.map((field, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: os campos do esqueleto nunca mudam de ordem
          <FieldSkeleton key={`field-${i}`} {...field} />
        ))}
      </div>
    </section>
  );
}

/**
 * A moldura de um formulário a carregar, como a do FormShell: a nota dos campos obrigatórios
 * (`note`), os painéis e os botões do fim (`actions`, ex.: Cancelar e Submeter).
 */
export function SkeletonFormShell({
  note,
  actions,
  children,
}: {
  note: string;
  actions: string[];
  children: ReactNode;
}) {
  return (
    <div className="form-container">
      <p className="required-note">
        <Txt>{note}</Txt>
      </p>
      <div className="form-body">
        {children}
        <div className="form-actions">
          {actions.map((label) => (
            <SkeletonButton key={label}>{label}</SkeletonButton>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * O topo de uma página enquanto os dados chegam, com a marcação do Heading: o caminho (`crumbs`),
 * o título, o estado, a descrição e os botões (`actions`), em texto de exemplo com o comprimento
 * típico, que quebra de linha como o verdadeiro. Com `title`, o título já é o verdadeiro (ex.:
 * «Agendar inspeção»); com `sample` (ex.: «Elevador 01.05.0079», que vem dos dados), é texto de
 * exemplo, e o título principal fica com `label` para o leitor de ecrã, para a página nunca
 * ficar sem um.
 */
export function SkeletonHeading({
  crumbs,
  title,
  sample = '',
  label = '',
  status,
  description,
  actions = [],
}: {
  crumbs: string[];
  title?: string;
  sample?: string;
  label?: string;
  status?: string;
  description: string;
  actions?: { label: string; primary?: boolean }[];
}) {
  return (
    <>
      <div className="breadcrumb" aria-hidden="true" inert>
        {crumbs.map((crumb, i) =>
          i === 0 ? (
            <button type="button" key={crumb}>
              <Txt>{crumb}</Txt>
            </button>
          ) : (
            <Fragment key={crumb}>
              <span>/</span>
              <span>
                <Txt>{crumb}</Txt>
              </span>
            </Fragment>
          ),
        )}
      </div>
      <header className="page-heading">
        <div>
          <div className="heading-title">
            <h1 tabIndex={-1}>
              {title ?? (
                <>
                  <span className="sr-only">{label}</span>
                  <span aria-hidden="true">
                    <Txt>{sample}</Txt>
                  </span>
                </>
              )}
            </h1>
            {status && <SkeletonBadge>{status}</SkeletonBadge>}
          </div>
          <p aria-hidden="true">
            <Txt>{description}</Txt>
          </p>
        </div>
        {actions.length > 0 && (
          <div className="heading-actions" aria-hidden="true" inert>
            {actions.map(({ label: text, primary }) => (
              <SkeletonButton key={text} className={primary ? 'primary' : ''}>
                {text}
              </SkeletonButton>
            ))}
          </div>
        )}
      </header>
    </>
  );
}
