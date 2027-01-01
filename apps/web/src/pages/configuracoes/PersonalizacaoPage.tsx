import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../../components/Layout';
import PageContainer from '../../components/common/PageContainer';
import { useUserPreferences, type UserPreferences } from '../../hooks/useUserPreferences';
import { useTheme } from '../../hooks/useTheme';

const TEMAS: { valor: UserPreferences['theme']; rotulo: string }[] = [
  { valor: 'light', rotulo: 'Claro' },
  { valor: 'dark', rotulo: 'Escuro' },
  { valor: 'system', rotulo: 'Igual ao computador' },
];

function Linha({ titulo, ajuda, children }: { titulo: string; ajuda: string; children: ReactNode }) {
  return (
    <section className="p-5 grid sm:grid-cols-[1fr_auto] gap-x-8 gap-y-3 items-start">
      <div>
        <h2 className="titulo-bloco">{titulo}</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5 max-w-[55ch]">{ajuda}</p>
      </div>
      {children}
    </section>
  );
}

export function PersonalizacaoPage() {
  const { prefs, updatePrefs } = useUserPreferences();
  const { setTheme } = useTheme();

  const trocarTema = (theme: UserPreferences['theme']) => {
    updatePrefs({ theme });
    const escuro = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    setTheme(escuro ? 'dark' : 'light');
  };

  return (
    <Layout>
      <PageContainer variant="form" className="space-y-5">
        <div>
          <h1 className="titulo-pagina">Personalização</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">Estas escolhas valem só para o seu usuário.</p>
        </div>

        <div className="folha">
          <Linha titulo="Tema" ajuda="Cores claras ou escuras em todas as telas.">
            <div className="alternador" role="group" aria-label="Tema">
              {TEMAS.map(t => (
                <button key={t.valor} type="button" aria-pressed={prefs.theme === t.valor} onClick={() => trocarTema(t.valor)}>{t.rotulo}</button>
              ))}
            </div>
          </Linha>

          <Linha titulo="Página início" ajuda="Escolha os blocos e a ordem na própria página, pelo botão “Personalizar”.">
            <Link to="/app" className="btn-secondary">Abrir o Início</Link>
          </Linha>

          <Linha titulo="Telas recentes" ajuda="Quantas telas guardar no bloco “Telas recentes” do Início.">
            <div className="flex items-center gap-2">
              <select
                aria-label="Quantidade de telas recentes"
                value={prefs.recentItemsCount}
                onChange={e => updatePrefs({ recentItemsCount: Number(e.target.value) })}
                className="input w-20"
              >
                {[3, 4, 5, 6, 7, 8, 9, 10].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
              {prefs.recentItems.length > 0 && (
                <button type="button" onClick={() => updatePrefs({ recentItems: [] })} className="btn-ghost">Limpar histórico</button>
              )}
            </div>
          </Linha>
        </div>
      </PageContainer>
    </Layout>
  );
}

export default PersonalizacaoPage;
