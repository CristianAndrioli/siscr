import { KeyboardEvent, PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { fmtBRL } from '../../utils/format';
import { diaCurto, diaLongo, type DiaCaixa } from '../../utils/caixa';

const ALTURA = 220;
const MARGEM = { topo: 12, direita: 12, base: 24, esquerda: 52 };

/** Passo "redondo" (1, 2 ou 5 × 10ⁿ) para ~4 linhas de grade. */
function passoRedondo(amplitude: number) {
  const bruto = Math.max(amplitude, 1) / 4;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  const f = bruto / pot;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pot;
}

const eixo = (v: number) =>
  Math.abs(v) >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : v.toLocaleString('pt-BR');

/** Coluna com cantos arredondados só na ponta do valor. */
function coluna(x: number, largura: number, y0: number, y1: number) {
  const r = Math.min(3, largura / 2, Math.abs(y1 - y0));
  const s = y1 < y0 ? 1 : -1;
  return `M${x},${y0} V${y1 + s * r} Q${x},${y1} ${x + r},${y1} H${x + largura - r} Q${x + largura},${y1} ${x + largura},${y1 + s * r} V${y0} Z`;
}

/**
 * Projeção de caixa dia a dia: entradas acima do zero, saídas abaixo e o saldo
 * previsto em linha. Uma escala só, em reais.
 */
export default function GraficoCaixa({ dias }: { dias: DiaCaixa[] }) {
  const caixaRef = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(720);
  const [ativo, setAtivo] = useState<number | null>(null);

  useEffect(() => {
    const el = caixaRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setLargura(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const g = useMemo(() => {
    const max = Math.max(0, ...dias.map(d => Math.max(d.saldo, d.entradas)));
    const min = Math.min(0, ...dias.map(d => Math.min(d.saldo, -d.saidas)));
    const passo = passoRedondo(max - min);
    const teto = Math.ceil(max / passo) * passo || passo;
    const piso = Math.floor(min / passo) * passo;
    const marcas: number[] = [];
    for (let v = piso; v <= teto + passo / 2; v += passo) marcas.push(Math.round(v));
    const w = largura - MARGEM.esquerda - MARGEM.direita;
    const h = ALTURA - MARGEM.topo - MARGEM.base;
    const faixa = w / Math.max(1, dias.length);
    const x = (i: number) => MARGEM.esquerda + faixa * (i + 0.5);
    const y = (v: number) => MARGEM.topo + (1 - (v - piso) / (teto - piso)) * h;
    return { marcas, faixa, x, y, bar: Math.max(2, Math.min(18, faixa * 0.55)), cadaRotulo: Math.max(1, Math.ceil(56 / faixa)) };
  }, [dias, largura]);

  if (dias.length === 0) return null;

  const linha = dias.map((d, i) => `${i ? 'L' : 'M'}${g.x(i).toFixed(1)},${g.y(d.saldo).toFixed(1)}`).join(' ');
  const mover = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left - MARGEM.esquerda;
    setAtivo(Math.min(dias.length - 1, Math.max(0, Math.floor(px / g.faixa))));
  };
  const tecla = (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    setAtivo(i => Math.min(dias.length - 1, Math.max(0, (i ?? -1) + delta)));
  };
  const d = ativo === null ? null : dias[ativo];
  const fim = dias[dias.length - 1];

  return (
    <div ref={caixaRef} className="relative">
      <svg
        width={largura}
        height={ALTURA}
        role="img"
        tabIndex={0}
        aria-label={`Saldo previsto de ${fmtBRL(dias[0].saldo)} em ${diaCurto(dias[0].dia)} a ${fmtBRL(fim.saldo)} em ${diaCurto(fim.dia)}. Use as setas para percorrer os dias.`}
        className="block max-w-full"
        onPointerMove={mover}
        onPointerLeave={() => setAtivo(null)}
        onKeyDown={tecla}
        onBlur={() => setAtivo(null)}
      >
        {g.marcas.map(v => (
          <g key={v}>
            <line x1={MARGEM.esquerda} x2={largura - MARGEM.direita} y1={g.y(v)} y2={g.y(v)} className={v === 0 ? 'stroke-slate-400 dark:stroke-slate-500' : 'stroke-slate-200 dark:stroke-slate-700'} shapeRendering="crispEdges" />
            <text x={MARGEM.esquerda - 8} y={g.y(v)} dy="0.32em" textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[11px]">{eixo(v)}</text>
          </g>
        ))}
        {ativo !== null && (
          <rect x={MARGEM.esquerda + g.faixa * ativo} y={MARGEM.topo} width={g.faixa} height={ALTURA - MARGEM.topo - MARGEM.base} className="fill-slate-100 dark:fill-slate-800" />
        )}
        {dias.map((dia, i) => (
          <g key={dia.dia}>
            {dia.entradas > 0 && <path d={coluna(g.x(i) - g.bar / 2, g.bar, g.y(0), g.y(dia.entradas))} className="fill-emerald-500 dark:fill-[#2f9e77]" />}
            {dia.saidas > 0 && <path d={coluna(g.x(i) - g.bar / 2, g.bar, g.y(0), g.y(-dia.saidas))} className="fill-[#c4532f] dark:fill-[#d9694f]" />}
            {(i % g.cadaRotulo === 0) && (
              <text x={g.x(i)} y={ALTURA - 6} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[11px]">{diaCurto(dia.dia)}</text>
            )}
          </g>
        ))}
        <path d={linha} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-brand-600 dark:stroke-[#7c92e0]" />
        <circle cx={g.x(ativo ?? dias.length - 1)} cy={g.y((d ?? fim).saldo)} r={4.5} strokeWidth={2} className="fill-brand-600 dark:fill-[#7c92e0] stroke-white dark:stroke-slate-900" />
      </svg>

      {d && ativo !== null && (
        <div
          role="status"
          className="absolute top-1 pointer-events-none z-10 w-52 rounded-card border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-pop px-3 py-2.5 text-[13px]"
          style={g.x(ativo) < largura / 2 ? { left: g.x(ativo) + g.faixa / 2 + 8 } : { right: largura - g.x(ativo) + g.faixa / 2 + 8 }}
        >
          <p className="text-slate-500 dark:text-slate-400 mb-1">{diaLongo(d.dia)}</p>
          <LinhaDica cor="bg-brand-600 dark:bg-[#7c92e0]" rotulo="Saldo" valor={d.saldo} />
          <LinhaDica cor="bg-emerald-500 dark:bg-[#2f9e77]" rotulo="Entradas" valor={d.entradas} />
          <LinhaDica cor="bg-[#c4532f] dark:bg-[#d9694f]" rotulo="Saídas" valor={d.saidas} />
        </div>
      )}
    </div>
  );
}

function LinhaDica({ cor, rotulo, valor }: { cor: string; rotulo: string; valor: number }) {
  return (
    <p className="flex items-center gap-2 leading-6">
      <span className={`w-3 h-0.5 flex-none ${cor}`} />
      <span className="text-slate-600 dark:text-slate-300">{rotulo}</span>
      <span className="ml-auto font-semibold text-slate-900 dark:text-slate-50">{fmtBRL(valor)}</span>
    </p>
  );
}

/** Legenda do gráfico; fica fora do SVG para quebrar linha no celular. */
export function LegendaCaixa() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-slate-600 dark:text-slate-300">
      <li className="flex items-center gap-1.5"><span className="w-4 h-0.5 bg-brand-600 dark:bg-[#7c92e0]" />Saldo previsto</li>
      <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 dark:bg-[#2f9e77]" />Entradas</li>
      <li className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-[#c4532f] dark:bg-[#d9694f]" />Saídas</li>
    </ul>
  );
}
