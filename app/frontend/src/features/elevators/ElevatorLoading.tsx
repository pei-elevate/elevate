import type { LoadError } from '@/features/elevators/useElevatorResource';
import { Banner } from '@/shared/ui/Banner';
import { Button } from '@/shared/ui/Button';
import { Heading } from '@/shared/ui/Heading';
import { Tabs } from '@/shared/ui/Tabs';
import {
  Loading,
  SkeletonDetail,
  SkeletonHeading,
  SkeletonBadge,
  SkeletonLink,
  SkeletonTable,
  Txt,
} from '@/shared/ui/Skeleton';

// As colunas do histórico de inspeções, o que a ficha mostra primeiro, e uma linha de exemplo.
const HISTORY_ROW = {
  'N.º de processo': (
    <strong>
      <Txt>2024/0611</Txt>
    </strong>
  ),
  Âmbito: <Txt>Inspeção</Txt>,
  'Empresa de inspeção': <Txt>Inspeave, Lda.</Txt>,
  Resultado: <SkeletonBadge>Aprovada</SkeletonBadge>,
  Relatório: <SkeletonLink>Descarregar relatório</SkeletonLink>,
};
// As secções de elevatorDataSections, com os rótulos verdadeiros e valores de exemplo.
const DATA_SECTIONS: [string, [string, string][]][] = [
  [
    'Elevador',
    [
      ['Tipo de equipamento', 'Elevador'],
      ['N.º DGE', 'DGE-10079'],
      ['Morada', 'Rua de Viseu 12'],
      ['Edifício / bloco', '—'],
      ['Código postal', '3810-000'],
      ['Freguesia', 'Glória e Vera Cruz'],
      ['Entrada em serviço', '01/01/2015'],
    ],
  ],
  [
    'Proprietário',
    [
      ['Nome', 'Condomínio Edifício Ria'],
      ['Tipo', 'Condomínio'],
      ['NIF', '900000001'],
      ['Email', 'administracao@exemplo.pt'],
      ['Telefone', '—'],
    ],
  ],
  [
    'Manutenção',
    [
      ['Nome', 'Elevar, Lda.'],
      ['Email', 'geral@elevar.exemplo.pt'],
      ['Telefone', '234000001'],
    ],
  ],
  [
    'Inspeção',
    [
      ['Empresa', 'Inspeave, Lda.'],
      ['Última inspeção', '14/12/2024'],
      ['Resultado', 'Aprovada'],
      ['Válido até', '12/12/2026'],
    ],
  ],
  ['Registo', [['Data de registo', '13/12/2026']]],
];

// As colunas das reclamações, o segundo painel de quem não tem separadores, e uma de exemplo.
const HISTORY_TABS = ['Inspeções', 'Avisos', 'Reclamações'];
const COMPLAINT_HEADERS = ['Recebida em', 'Descrição', 'Respondida em', 'Estado'];
const COMPLAINT_ROW = {
  Descrição: <Txt>Iluminação da cabina avariada.</Txt>,
  Estado: <SkeletonBadge>Resolvida</SkeletonBadge>,
};
const HISTORY_HEADERS = [
  'N.º de processo',
  'Data do processo',
  'Âmbito',
  'Empresa de inspeção',
  'Data da inspeção',
  'Resultado',
  'Relatório',
];

/**
 * O que as páginas de um elevador mostram enquanto ele não chega: «não encontrado» (id inválido
 * ou 404, com o regresso à lista), o esqueleto da página enquanto carrega, ou o aviso com
 * «Tentar de novo» se falhou.
 */
export function ElevatorLoading({
  notFound,
  error,
  onRetry,
  onBack,
  page = 'details',
  tabs = false,
  notice = false,
  list,
}: {
  /** O nome da lista de onde se veio, o início do caminho do topo (ex.: «Os meus elevadores»). */
  list: string;
  /** A ficha tem o botão «Enviar aviso de inspeção» (gestor). */
  notice?: boolean;
  /** A ficha mostra o histórico em separadores (gestor e proprietário). */
  tabs?: boolean;
  /** A página que vai aparecer: a ficha (com o histórico) ou todos os dados. */
  page?: 'details' | 'data';
  notFound: boolean;
  error: LoadError;
  onRetry: () => void;
  onBack: () => void;
}) {
  if (notFound)
    return (
      <>
        <Heading title="Elevador não encontrado" />
        <Button onClick={onBack}>Voltar aos elevadores</Button>
      </>
    );

  if (error)
    return (
      <>
        <Heading title="A carregar elevador…" />
        <Banner tone="warning" action={<Button onClick={onRetry}>Tentar de novo</Button>}>
          Não foi possível carregar o elevador.
        </Banner>
      </>
    );

  // O título da página é o do elevador, que ainda não chegou: o topo e os painéis em blocos,
  // com a forma da página que vai aparecer.
  return (
    <>
      <SkeletonHeading
        crumbs={page === 'data' ? [list, '01.05.0079', 'Dados'] : [list, '01.05.0079']}
        sample={page === 'data' ? 'Dados do elevador 01.05.0079' : 'Elevador 01.05.0079'}
        // O título principal, sem o número que ainda não chegou; o «a carregar» é o do estado.
        label={page === 'data' ? 'Dados do elevador' : 'Elevador'}
        status={page === 'data' ? undefined : 'Em atraso'}
        description="Condomínio Edifício Ria · Rua de Viseu 12, Aveiro"
        actions={[
          ...(notice ? [{ label: 'Enviar aviso de inspeção', primary: true }] : []),
          { label: '← Voltar' },
        ]}
      />
      <Loading label="A carregar elevador…">
        {page === 'data' ? (
          DATA_SECTIONS.map(([title, items]) => (
            <SkeletonDetail key={title} title={title} items={items} />
          ))
        ) : (
          <>
            <SkeletonDetail
              title="Elevador"
              items={[
                ['Referência interna', '01.05.0079'],
                ['Morada', 'Rua de Viseu 12'],
                ['Válido até', '12/12/2026'],
              ]}
              action
            />
            <section className="panel">
              <div className="panel-heading">
                <h2>
                  <Txt>{tabs ? 'Histórico' : 'Histórico de inspeções'}</Txt>
                </h2>
                {/* Os separadores do gestor e do proprietário, os mesmos da ficha (sem efeito). */}
                {tabs && <Tabs items={HISTORY_TABS} value={HISTORY_TABS[0]} onChange={() => {}} />}
              </div>
              <SkeletonTable headers={HISTORY_HEADERS} row={HISTORY_ROW} rows={1} />
            </section>
            {!tabs && (
              <section className="panel">
                <div className="panel-heading">
                  <h2>
                    <Txt>Histórico de reclamações</Txt>
                  </h2>
                </div>
                <SkeletonTable headers={COMPLAINT_HEADERS} row={COMPLAINT_ROW} rows={1} />
              </section>
            )}
          </>
        )}
      </Loading>
    </>
  );
}
