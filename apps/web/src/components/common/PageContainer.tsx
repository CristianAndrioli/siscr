import { ReactNode } from 'react';

type PageContainerVariant = 'list' | 'form' | 'detail' | 'wide';

const VARIANT_MAX: Record<PageContainerVariant, string> = {
  list: 'max-w-[1400px]',
  wide: 'max-w-[1400px]',
  detail: 'max-w-5xl',
  form: 'max-w-3xl',
};

type Props = {
  variant?: PageContainerVariant;
  className?: string;
  children: ReactNode;
};

/**
 * Limita a largura do conteúdo (listas, formulários, detalhes) e o mantém à
 * esquerda, alinhado com a barra do módulo.
 */
export default function PageContainer({
  variant = 'list',
  className = '',
  children,
}: Props) {
  return (
    <div className={`w-full ${VARIANT_MAX[variant]} ${className}`.trim()}>
      {children}
    </div>
  );
}
