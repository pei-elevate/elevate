import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  getElevator,
  listElevatorInspections,
  listElevatorNotices,
  toElevator,
  toInspectionRow,
  toNotice,
} from '@/features/elevators/api';
import { ElevatorLoading } from '@/features/elevators/ElevatorLoading';
import { listLabel, listPage } from '@/features/elevators/links';
import type { Elevator } from '@/features/elevators/types';
import { noticeModal } from '@/features/notices/noticeModal';
import { sendManualNotice } from '@/features/notices/rules';
import { formatDate } from '@/shared/lib/dates';
import { Banner } from '@/shared/ui/Banner';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { DataTable } from '@/shared/ui/DataTable';
import { Empty } from '@/shared/ui/Empty';
import { Heading } from '@/shared/ui/Heading';
import { Icon } from '@/shared/ui/Icon';
import { Paged } from '@/shared/ui/Pagination';
import { Panel } from '@/shared/ui/Panel';
import { Summary } from '@/shared/ui/Summary';
import { Tabs } from '@/shared/ui/Tabs';
import { successResult, usePrototype } from '@/app/state';
import { useReportDownload } from '@/features/inspections/useReportDownload';
import { elevatorKey, useElevatorResource } from '@/features/elevators/useElevatorResource';
import type { LoadError } from '@/features/elevators/useElevatorResource';
import { SkeletonBadge, SkeletonLink, SkeletonTableRows, Txt } from '@/shared/ui/Skeleton';

// Linhas da tabela enquanto o histórico carrega, ou o aviso quando falhou.
function HistoryState({
  row,
  error,
  onRetry,
}: {
  /** Uma célula de exemplo por coluna, para o esqueleto. */
  row: ReactNode[];
  error: LoadError;
  onRetry: () => void;
}) {
  if (!error) return <SkeletonTableRows label="A carregar histórico…" row={row} />;

  return (
    <tr>
      <td colSpan={row.length}>
        <Banner tone="warning" action={<Button onClick={onRetry}>Tentar de novo</Button>}>
          Não foi possível carregar o histórico.
        </Banner>
      </td>
    </tr>
  );
}

export function ElevatorDetailsPage() {
  const s = usePrototype();
  const download = useReportDownload();
  const role = s.route.role;
  // O URL leva o id numérico da API; outro valor nem chega a ser pedido.
  const key = elevatorKey(s.route.id);
  const manager = role === 'gestor',
    owner = role === 'proprietario';
  const detail = useElevatorResource(getElevator, role, key);
  const inspections = useElevatorResource(listElevatorInspections, role, key);
  // A vista da EMA não tem o separador de avisos.
  const apiNotices = useElevatorResource(listElevatorNotices, role, manager || owner ? key : null);
  const [tab, setTab] = useState('Inspeções');
  const back = () => s.go(listPage(role));

  if (key === null || detail.error === 'not_found' || !detail.data)
    return (
      <ElevatorLoading
        notFound={key === null || detail.error === 'not_found'}
        error={detail.error}
        onRetry={detail.retry}
        list={s.origin?.label || listLabel(role)}
        onBack={back}
        tabs={manager || owner}
        notice={manager}
      />
    );

  const data = detail.data;
  const e = toElevator(data);
  const history = inspections.data?.map(toInspectionRow) ?? [];
  const notices = [
    ...s.simulatedNotices.filter((n) => n.elevator === e.id),
    ...(apiNotices.data?.map((n) => toNotice(n, e.id)) ?? []),
  ];

  function sendNotice(elevator: Elevator) {
    s.confirm(
      'Enviar aviso de inspeção',
      <>
        <p>
          {`Enviar um aviso de necessidade de inspeção do ${elevator.id} a ${elevator.owner} (proprietário)?`}
        </p>
        <p>Neste protótipo não será enviado correio eletrónico.</p>
      </>,
      () => {
        s.setSimulatedNotices((items) => sendManualNotice(items, elevator));
        setTab('Avisos');
        s.setModal(successResult('Aviso enviado', 'Aviso de necessidade de inspeção enviado.'));
      },
      'Enviar aviso',
    );
  }

  // Cada histórico mostra cinco linhas por página: cresce com os anos de vida do elevador.
  const inspectionTable = (
    <Paged items={history} size={5}>
      {(rows, navigation) => (
        <>
          <DataTable
            headers={[
              'N.º de processo',
              'Data do processo',
              'Âmbito',
              'Empresa de inspeção',
              'Data da inspeção',
              'Resultado',
              'Relatório',
            ]}
          >
            {rows.map((h) => (
              <tr key={h.entry}>
                <td>
                  <strong>{h.entry}</strong>
                </td>
                <td>{formatDate(h.date)}</td>
                <td>{h.scope}</td>
                <td>{h.inspector}</td>
                <td>{formatDate(h.performed)}</td>
                <td>
                  <Badge>{h.result}</Badge>
                </td>
                <td>
                  <button
                    className="text-button"
                    aria-label={`Descarregar relatório ${h.entry}`}
                    onClick={() => download({ id: h.entry, key: h.key, result: h.result })}
                  >
                    <Icon name="download" />
                    Descarregar relatório
                  </button>
                </td>
              </tr>
            ))}
            {!inspections.data ? (
              <HistoryState
                row={[
                  <strong key="entry">
                    <Txt>2024/0611</Txt>
                  </strong>,
                  <Txt key="date">02/10/2024</Txt>,
                  <Txt key="scope">Inspeção</Txt>,
                  <Txt key="company">Inspeave, Lda.</Txt>,
                  <Txt key="performed">14/12/2024</Txt>,
                  <SkeletonBadge key="result">Aprovada</SkeletonBadge>,
                  <SkeletonLink key="report">Descarregar relatório</SkeletonLink>,
                ]}
                error={inspections.error}
                onRetry={inspections.retry}
              />
            ) : (
              !history.length && (
                <tr>
                  <td colSpan={7}>
                    <Empty>Ainda não há inspeções concluídas para este elevador.</Empty>
                  </td>
                </tr>
              )
            )}
          </DataTable>
          {navigation}
        </>
      )}
    </Paged>
  );

  const noticeTable = (
    <Paged items={notices} size={5}>
      {(rows, navigation) => (
        <>
          <DataTable headers={['Data', 'Tipo', 'Assunto', 'Ofício']}>
            {rows.map((n) => (
              <tr key={n.id}>
                <td>{formatDate(n.date)}</td>
                <td>{n.type}</td>
                <td>{n.subject}</td>
                <td>
                  <button
                    className="text-button"
                    aria-label={`Ver ofício ${n.id}`}
                    onClick={() => s.setModal(noticeModal(e, n))}
                  >
                    Ver ofício <Icon name="arrow" />
                  </button>
                </td>
              </tr>
            ))}
            {!apiNotices.data ? (
              <HistoryState
                row={[
                  <Txt key="date">14/11/2026</Txt>,
                  <Txt key="type">Automático</Txt>,
                  <Txt key="subject">Inspeção periódica a realizar</Txt>,
                  <SkeletonLink key="letter">Ver ofício</SkeletonLink>,
                ]}
                error={apiNotices.error}
                onRetry={apiNotices.retry}
              />
            ) : (
              !notices.length && (
                <tr>
                  <td colSpan={4}>
                    <Empty>Sem avisos enviados.</Empty>
                  </td>
                </tr>
              )
            )}
          </DataTable>
          {navigation}
        </>
      )}
    </Paged>
  );

  const complaints = s.complaints.filter((c) => c.elevator === e.id);
  const complaintTable = (
    <Paged items={complaints} size={5}>
      {(rows, navigation) => (
        <>
          <DataTable headers={['Recebida em', 'Descrição', 'Respondida em', 'Estado']}>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>{formatDate(c.received)}</td>
                <td>{c.description}</td>
                <td>{formatDate(c.responded || '')}</td>
                <td>
                  <Badge>{c.status}</Badge>
                </td>
              </tr>
            ))}
            {!complaints.length && (
              <tr>
                <td colSpan={4}>
                  <Empty>Sem reclamações registadas.</Empty>
                </td>
              </tr>
            )}
          </DataTable>
          {navigation}
        </>
      )}
    </Paged>
  );

  return (
    <>
      <div className="breadcrumb">
        {s.origin ? (
          <button onClick={() => s.go(s.origin!.page)}>{s.origin.label}</button>
        ) : (
          <button onClick={back}>{listLabel(role)}</button>
        )}
        <span>/</span>
        <span>{e.id}</span>
      </div>
      <Heading
        title={`Elevador ${e.id}`}
        description={`${e.owner} · ${e.address}, Aveiro`}
        status={e.status}
        onBack={() => s.back(s.origin?.page || listPage(role))}
        action={
          manager && (
            <Button variant="primary" onClick={() => sendNotice(e)}>
              Enviar aviso de inspeção
            </Button>
          )
        }
      />
      <Panel
        title={manager || owner ? 'Elevador' : undefined}
        tools={
          // Página própria (ELEV-86); a origem segue, para o caminho do topo e para voltar.
          <Button onClick={() => s.go('dados', s.route.id, role, s.origin)}>
            Ver todos os dados
          </Button>
        }
      >
        <Summary
          items={[
            ['Referência interna', e.id],
            ['Morada', e.address],
            ['Válido até', formatDate(e.validUntil)],
          ]}
        />
      </Panel>
      {manager || owner ? (
        <Panel
          title="Histórico"
          tools={
            <Tabs
              items={['Inspeções', 'Avisos', 'Reclamações']}
              value={tab}
              onChange={setTab}
              label="Histórico a mostrar"
            />
          }
        >
          {tab === 'Avisos'
            ? noticeTable
            : tab === 'Reclamações'
              ? complaintTable
              : inspectionTable}
        </Panel>
      ) : (
        <>
          <Panel title="Histórico de inspeções">{inspectionTable}</Panel>
          <Panel title="Histórico de reclamações">{complaintTable}</Panel>
        </>
      )}
    </>
  );
}
