import { Link } from 'react-router-dom';
import TelaEntrada from '../components/entrada/TelaEntrada';

export default function CheckoutCancel() {
  return (
    <TelaEntrada
      titulo="Pagamento cancelado"
      descricao="Nada foi cobrado. Você pode escolher um plano quando quiser."
      rodape={<Link to="/" className="link">Voltar para o site</Link>}
    >
      <Link to="/plans" className="btn-primary w-full h-10">Ver planos</Link>
    </TelaEntrada>
  );
}
