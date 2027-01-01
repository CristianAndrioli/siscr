import { useEffect, useState } from 'react';
import api from '../../services/api';
import PageContainer from '../../components/common/PageContainer';
import Resumo from '../../components/common/Resumo';
import Alert from '../../components/common/Alert';
import PainelCaixa from '../../components/home/PainelCaixa';
import { Contas, Vencimentos, type Painel } from '../../components/home/PainelBlocos';
import { fmtBRL } from '../../utils/format';

/** Visão financeira: os mesmos blocos do Início, só com o que é do módulo. */
export default function FinanceiroDashboard() {
  const [painel, setPainel] = useState<Painel | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/tenant/financeiro/dashboard')
      .then(r => setPainel(r.data))
      .catch(() => setError('Não foi possível carregar a visão financeira. Atualize a página para tentar de novo.'))
      .finally(() => setCarregando(false));
  }, []);

  const { receber, pagar } = painel ?? { receber: null, pagar: null };

  return (
    <PageContainer variant="list" className="space-y-4">
      <h1 className="titulo-pagina">Visão financeira</h1>
      <Alert type="error" message={error} className="mb-0" />
      <Resumo
        itens={[
          { rotulo: 'A receber', valor: fmtBRL(receber?.pendente) },
          { rotulo: 'Recebimentos em atraso', valor: fmtBRL(receber?.vencido), tom: receber?.vencido ? 'saida' : undefined },
          { rotulo: 'A pagar', valor: fmtBRL(pagar?.pendente) },
          { rotulo: 'Pagamentos em atraso', valor: fmtBRL(pagar?.vencido), tom: pagar?.vencido ? 'saida' : undefined },
        ]}
      />
      <div className="folha xl:grid-cols-[2fr_1fr]">
        <div className="xl:col-span-2"><PainelCaixa atrasados={(receber?.qtd_vencido ?? 0) + (pagar?.qtd_vencido ?? 0)} /></div>
        <Vencimentos painel={painel} carregando={carregando} />
        <Contas painel={painel} carregando={carregando} />
      </div>
    </PageContainer>
  );
}
