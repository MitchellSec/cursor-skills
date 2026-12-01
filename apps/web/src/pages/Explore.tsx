import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink, Search, Star } from 'lucide-react';
import { PageHeader } from '@/components/AppShell';
import { useImport } from '@/components/ImportDialog';
import { Badge, Button, EmptyState, ErrorNote, Input, Panel } from '@/components/ui';
import { api } from '@/lib/api';
import { useReferences } from '@/lib/queries';
import type { RepoResult } from '@/lib/types';
import { relativeTime } from '@/lib/format';

const nf = new Intl.NumberFormat('pt-BR', { notation: 'compact' });

export function Explore() {
  const refs = useReferences();
  const openImport = useImport();
  const [q, setQ] = useState('');
  const search = useMutation({ mutationFn: (term: string) => api.get<RepoResult[]>(`/explore/search?q=${encodeURIComponent(term)}`) });

  return (
    <>
      <PageHeader title="Explorar" description="Descubra Skills em repositórios públicos. Tudo passa pela análise de importação antes de entrar na biblioteca; nada é executado." />

      <Panel title="Referências iniciais" actions={<span className="text-2xs text-muted">Fontes oficiais verificadas</span>}>
        <ul className="divide-y divide-border">
          {(refs.data ?? []).map((r) => (
            <li key={r.name} className="flex flex-wrap items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2"><span className="font-medium">{r.name}</span><span className="text-[0.8125rem] text-muted">por {r.author}</span></div>
                <p className="text-[0.8125rem] text-muted">{r.description}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-2xs text-muted">
                  <a href={r.repository} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-fg">{r.repository.replace('https://', '')} <ExternalLink className="size-3" /></a>
                  <span>Licença: {r.license}</span>
                </p>
              </div>
              <Button size="sm" onClick={() => openImport({ source: 'github', url: r.importUrl })}>Analisar e salvar</Button>
            </li>
          ))}
        </ul>
      </Panel>

      <form
        className="mt-6 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim().length >= 2) search.mutate(q.trim());
        }}
      >
        <Input icon={<Search className="size-3.5" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pesquisar repositórios públicos de Skills no GitHub (ex.: testing, postgres, game design)" className="flex-1" aria-label="Pesquisar no GitHub" />
        <Button type="submit" variant="primary" loading={search.isPending} disabled={q.trim().length < 2}>Pesquisar</Button>
      </form>
      <p className="mt-1.5 text-2xs text-muted">Busca pública do GitHub, sem conta: até 10 pesquisas por minuto. Estrelas e licenças vêm direto da API do GitHub.</p>
      <ErrorNote error={search.error} className="mt-3" />

      {search.data && (
        <div className="mt-4">
          {search.data.length === 0 ? (
            <EmptyState title={`Nenhum repositório para “${q}”`}>Tente um termo em inglês ou mais geral.</EmptyState>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
              {search.data.map((r) => (
                <li key={r.fullName} className="flex flex-wrap items-center gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <a href={r.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-medium hover:underline">{r.fullName} <ExternalLink className="size-3 text-muted" /></a>
                    {r.description && <p className="line-clamp-2 text-[0.8125rem] text-muted">{r.description}</p>}
                    <p className="mt-1 flex flex-wrap items-center gap-3 text-2xs text-muted">
                      <span className="inline-flex items-center gap-1"><Star className="size-3" />{nf.format(r.stars)}</span>
                      {r.license ? <span>{r.license}</span> : <Badge tone="warn">Sem licença declarada</Badge>}
                      <span>atualizado {relativeTime(r.pushedAt)}</span>
                    </p>
                  </div>
                  <Button size="sm" onClick={() => openImport({ source: 'github', url: r.url })}>Analisar</Button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-2xs text-muted">Repositórios sem licença não concedem direito de redistribuição. Confira a licença antes de compartilhar uma Skill.</p>
        </div>
      )}
    </>
  );
}
