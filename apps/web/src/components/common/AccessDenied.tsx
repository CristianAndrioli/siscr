import { useNavigate } from 'react-router-dom';
import Button from './Button';

interface AccessDeniedProps {
  title?: string;
  message?: string;
  showBackButton?: boolean;
}

/**
 * Componente para exibir quando o usuário não tem acesso a uma funcionalidade
 */
export default function AccessDenied({
  title = 'Acesso negado',
  message = 'Você não tem permissão para acessar esta funcionalidade.',
  showBackButton = true,
}: AccessDeniedProps) {
  const navigate = useNavigate();

  return (
    <div className="flex items-center justify-center min-h-[60vh] px-4">
      <div className="max-w-md w-full">
        <h1 className="titulo-pagina mb-2">{title}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">{message}</p>

        {showBackButton && (
          <div className="flex gap-3">
            <Button
              variant="secondary"
              onClick={() => navigate(-1)}
            >
              Voltar
            </Button>
            <Button
              variant="primary"
              onClick={() => navigate('/app')}
            >
              Ir para início
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
