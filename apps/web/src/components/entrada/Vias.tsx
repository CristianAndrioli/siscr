/**
 * Um documento e suas vias: a nota na frente, o que ela gerou nas folhas de trás.
 * Ilustração das telas de entrada; os dados são de exemplo.
 */
export default function Vias({ className = '' }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`vias select-none ${className}`}>
      <div className="via via-3 bg-slate-50">
        <FaixaVia titulo="Estoque" detalhe="Cimento CP II 50 kg" valor="− 20 sacos" />
      </div>
      <div className="via via-2 bg-amber-200">
        <FaixaVia titulo="Contas a receber" detalhe="Vence em 11/09" valor="R$ 1.128,00" />
      </div>
      <div className="via via-1 bg-white">
        <div className="grid grid-cols-[1fr_auto] border-b border-slate-300">
          <div className="px-4 py-3">
            <p className="text-[15px] font-semibold text-slate-900">NF-e 000.431</p>
            <p className="text-xs text-slate-600">Série 1, saída</p>
          </div>
          <div className="px-4 py-3 border-l border-slate-300 flex items-center">
            <span className="text-xs font-medium text-emerald-800 bg-emerald-100 rounded px-1.5 py-0.5">Autorizada</span>
          </div>
        </div>
        <div className="grid grid-cols-[1.7fr_1fr] border-b border-slate-300">
          <Campo rotulo="Destinatário" valor="Padaria Trigo Bom" />
          <Campo rotulo="Emissão" valor="12/08/2026" divisa />
        </div>
        <table className="w-full text-xs text-slate-700">
          <tbody>
            {[
              ['Cimento CP II 50 kg', '20', '858,00'],
              ['Argamassa AC-III 20 kg', '6', '166,80'],
              ['Rejunte cinza 5 kg', '4', '103,20'],
            ].map(([produto, qtd, total]) => (
              <tr key={produto} className="border-b border-slate-200">
                <td className="px-4 py-2">{produto}</td>
                <td className="px-2 py-2 text-right">{qtd}</td>
                <td className="px-4 py-2 text-right">{total}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-baseline justify-between px-4 py-3">
          <span className="text-xs text-slate-600">Valor total da nota</span>
          <span className="text-lg font-semibold text-slate-900 border-b-[3px] border-double border-slate-500">R$ 1.128,00</span>
        </div>
      </div>
    </div>
  );
}

function FaixaVia({ titulo, detalhe, valor }: { titulo: string; detalhe: string; valor: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-4 h-11 pt-3 text-slate-900">
      <span className="text-[13px] font-semibold whitespace-nowrap">{titulo}</span>
      <span className="text-xs text-slate-700 truncate hidden sm:inline">{detalhe}</span>
      <span className="text-[13px] font-semibold whitespace-nowrap">{valor}</span>
    </div>
  );
}

function Campo({ rotulo, valor, divisa }: { rotulo: string; valor: string; divisa?: boolean }) {
  return (
    <div className={`px-4 py-2 ${divisa ? 'border-l border-slate-300' : ''}`}>
      <p className="text-[11px] text-slate-600">{rotulo}</p>
      <p className="text-[13px] text-slate-900">{valor}</p>
    </div>
  );
}
