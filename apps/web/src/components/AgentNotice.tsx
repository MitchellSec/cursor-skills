import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { useMode } from '@/lib/queries';

/** Mostrado só no modo navegador, onde instalar nas IAs e usar projetos exige o agente (opcional). */
export function AgentNotice({ children }: { children: React.ReactNode }) {
  if (useMode().data !== 'browser') return null;
  return (
    <p className="mb-4 flex items-start gap-2 rounded-md border border-border bg-surface px-3 py-2.5 text-[0.8125rem] text-muted">
      <Info className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {children} <Link to="/configuracoes#agente" className="text-accent-text underline">Conectar o agente local (opcional)</Link>
      </span>
    </p>
  );
}
