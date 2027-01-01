/** Linhas em branco enquanto os dados chegam, na altura das linhas de verdade. */
export default function Esqueleto({ linhas = 4 }: { linhas?: number }) {
  return (
    <div aria-hidden className="divide-y divide-slate-100 dark:divide-slate-800">
      {Array.from({ length: linhas }, (_, i) => (
        <div key={i} className="h-10 flex items-center">
          <span className="h-3 rounded-sm bg-slate-100 dark:bg-slate-800" style={{ width: `${82 - ((i * 17) % 45)}%` }} />
        </div>
      ))}
    </div>
  );
}
