import { ReactNode, useEffect, useId, useRef, useState } from 'react';

interface MenuProps {
  /** Conteúdo do botão que abre o menu. */
  label: ReactNode;
  ariaLabel?: string;
  buttonClassName: string;
  align?: 'left' | 'right';
  /** Lado em que o painel abre; 'top' para botões no rodapé. */
  side?: 'top' | 'bottom';
  panelClassName?: string;
  children: ReactNode;
}

/**
 * Menu suspenso: fecha ao escolher um item, clicar fora ou apertar Esc
 * (o foco volta para o botão).
 */
export default function Menu({ label, ariaLabel, buttonClassName, align = 'left', side = 'bottom', panelClassName = 'w-60', children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex-none">
      <button
        ref={buttonRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(v => !v)}
        className={buttonClassName}
      >
        {label}
      </button>
      {open && (
        <div
          id={panelId}
          onClick={() => setOpen(false)}
          className={`absolute z-50 ${side === 'top' ? 'bottom-full mb-1' : 'top-full mt-1'} py-1.5 rounded-card border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-pop ${
            align === 'right' ? 'right-0' : 'left-0'
          } ${panelClassName}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

/** Classe dos itens (Link ou button) dentro de um `Menu`. */
export const MENU_ITEM =
  'flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:bg-slate-100 dark:focus-visible:bg-slate-800 transition-colors';
