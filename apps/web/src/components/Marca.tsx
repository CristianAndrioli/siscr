/**
 * Marca do SISCR: duas vias de um documento, a de trás em amarelo (a "2ª via").
 * `sobreEscuro` inverte a via da frente para uso na barra azul-carbono.
 */
export default function Marca({ className = 'w-7 h-7', sobreEscuro = false }: { className?: string; sobreEscuro?: boolean }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true">
      <rect x="8" y="2" width="18" height="21" rx="2" fill="#edbe27" />
      <path
        d="M4 5h13l5 5v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"
        fill={sobreEscuro ? '#ffffff' : 'rgb(var(--brand-600))'}
      />
      <path
        d="M15.6 13.1c-.9-1-2.1-1.5-3.6-1.5-2 0-3.3.9-3.3 2.4 0 3.3 7 1.5 7 4.9 0 1.6-1.4 2.6-3.6 2.6-1.7 0-3-.6-3.9-1.7"
        fill="none"
        stroke={sobreEscuro ? '#1a2650' : '#ffffff'}
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
