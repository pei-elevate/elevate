export interface Request {
  id: string;
  key?: number;
  elevator: string;
  date: string;
  scope: string;
  status: string;
  scheduled: string;
  result: string;
  performed?: string;
  // Última alteração do pedido (ELEV-87), com a hora, como `scheduled`.
  updated?: string;
  report?: string;
  nonconformities?: string;
  // Vindos da API; sem eles, a tabela procura o elevador nos dados de exemplo.
  dge?: string;
  address?: string;
  company?: string;
  inspectionCompany?: string;
  // Id do elevador na API, para abrir a ficha.
  elevatorKey?: number;
  // Reinspeção pedida antes de a manutenção confirmar a correção, e pedida depois do prazo
  // (ELEV-76). Só o proprietário e o gestor as recebem.
  correctionPending?: boolean;
  pastDeadline?: boolean;
}
