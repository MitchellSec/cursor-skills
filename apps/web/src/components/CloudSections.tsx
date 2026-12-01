import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CloudUpload, LogOut, RefreshCw, Trash2 } from 'lucide-react';
import { cloudConfigured, supabase, useAuth } from '@/lib/auth';
import { FREE_STORAGE_BYTES, lastSync, runSync, type SyncReport } from '@/lib/cloudSync';
import { invalidateLibrary } from '@/lib/queries';
import { bytes, relativeTime } from '@/lib/format';
import { Button, Dialog, Dot, ErrorNote, Field, Input, useToast } from './ui';

export function AccountSection() {
  const auth = useAuth();
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState('');
  const remove = useMutation({
    mutationFn: () => auth.deleteAccount(),
    onSuccess: () => {
      setDeleting(false);
      toast('Conta excluída. Sua biblioteca local continua neste computador.');
    },
  });

  if (!cloudConfigured)
    return <p className="text-sm">Esta instalação roda só no <strong className="font-medium">modo local</strong>, sem nuvem configurada.</p>;
  if (!auth.user)
    return (
      <div className="space-y-2 text-sm">
        <p>Você está no <strong className="font-medium">modo local</strong>: a biblioteca fica só neste computador.</p>
        <p className="text-muted">Com uma conta, sua biblioteca é recuperada em outros computadores.</p>
        <div className="flex gap-2 pt-1">
          <Link to="/entrar?voltar=/configuracoes" className="inline-flex h-8 items-center rounded-md border border-[color-mix(in_oklab,var(--accent)_70%,black)] bg-accent px-3 text-sm font-semibold text-accent-ink hover:brightness-[1.06]">Entrar</Link>
          <Link to="/cadastro" className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm hover:bg-hover">Criar conta</Link>
        </div>
      </div>
    );
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid gap-3 text-[0.8125rem] sm:grid-cols-3">
        <div><dt className="text-muted">E-mail</dt><dd className="mt-0.5 break-all">{auth.user.email}</dd></div>
        <div><dt className="text-muted">Conta criada</dt><dd className="mt-0.5">{relativeTime(auth.user.created_at)}</dd></div>
        <div><dt className="text-muted">Acesso</dt><dd className="mt-0.5">Biblioteca privada (RLS)</dd></div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link to="/recuperar-senha" className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm hover:bg-hover">Trocar senha</Link>
        <Button icon={<LogOut className="size-3.5" />} onClick={() => void auth.signOut().then(() => toast('Sessão encerrada'))}>Sair</Button>
        <Button variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleting(true)} className="ml-auto">Excluir conta…</Button>
      </div>
      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Excluir conta?"
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => setDeleting(false)}>Cancelar</Button>
            <Button variant="danger" onClick={() => remove.mutate()} loading={remove.isPending} disabled={typed.trim() !== auth.user.email}>Excluir conta e dados na nuvem</Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-muted">Apaga para sempre a conta, as Skills, versões e arquivos guardados na nuvem. Não dá para desfazer. A biblioteca local deste computador não é tocada.</p>
          <Field label={`Digite ${auth.user.email} para confirmar`}>{(id) => <Input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />}</Field>
          <ErrorNote error={remove.error} />
        </div>
      </Dialog>
    </div>
  );
}

export function SyncSection() {
  const auth = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [progress, setProgress] = useState('');
  const [report, setReport] = useState<SyncReport | null>(null);
  const prev = lastSync();
  const sync = useMutation({
    mutationFn: () => runSync(supabase!, auth.user!.id, setProgress),
    onSuccess: (r) => {
      setReport(r);
      setProgress('');
      invalidateLibrary(qc);
      const n = r.pulled.added.length + r.pulled.updated.length + r.pulled.removed.length;
      toast(r.conflicts.length ? `Sincronizado com ${r.conflicts.length} aviso(s)` : n || r.pushed.skills ? 'Biblioteca sincronizada' : 'Tudo em dia', r.conflicts.length ? 'info' : 'ok');
    },
    onError: () => setProgress(''),
  });

  if (!cloudConfigured) return <p className="flex items-center gap-2 text-sm"><Dot tone="neutral" />Somente local. Nenhum dado sai deste computador.</p>;
  if (!auth.user)
    return (
      <p className="text-sm text-muted">
        <Link to="/entrar?voltar=/configuracoes" className="text-accent-text underline">Entre na sua conta</Link> para guardar a biblioteca na nuvem e recuperá-la em outros computadores. Sem conta, nada sai deste computador.
      </p>
    );
  const usage = report?.usageBytes ?? prev?.usageBytes ?? 0;
  const pct = Math.min(100, (usage / FREE_STORAGE_BYTES) * 100);
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2"><Dot tone={prev ? 'ok' : 'warn'} />{prev ? `Última sincronização ${relativeTime(prev.at)}` : 'Ainda não sincronizado'}</span>
        <Button variant="primary" icon={sync.isPending ? undefined : <RefreshCw className="size-3.5" />} loading={sync.isPending} onClick={() => sync.mutate()} className="ml-auto">Sincronizar agora</Button>
      </div>
      {progress && <p className="flex items-center gap-2 text-[0.8125rem] text-muted"><CloudUpload className="size-3.5" />{progress}</p>}
      <div>
        <div className="flex justify-between text-[0.8125rem] text-muted"><span>Armazenamento na nuvem</span><span className="tabular">{bytes(usage)} de 1 GB (plano gratuito)</span></div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sunken" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Uso da cota">
          <div className={pct > 80 ? 'h-full bg-warn' : 'h-full bg-accent'} style={{ width: `${Math.max(pct, 0.5)}%` }} />
        </div>
        {pct > 80 && <p className="mt-1.5 text-[0.8125rem] text-warn">A cota gratuita está perto do limite. O Cursor continua funcionando localmente; exclua versões antigas ou Skills grandes para liberar espaço.</p>}
      </div>
      {report && (
        <dl className="grid gap-3 rounded-md border border-border bg-sunken px-3 py-2.5 text-[0.8125rem] sm:grid-cols-3">
          <div><dt className="text-muted">Recebidas</dt><dd>{report.pulled.added.length} nova(s), {report.pulled.updated.length} atualizada(s), {report.pulled.removed.length} removida(s)</dd></div>
          <div><dt className="text-muted">Enviadas</dt><dd>{report.pushed.skills} Skill(s), {report.pushed.versions} versão(ões)</dd></div>
          <div><dt className="text-muted">Arquivos novos</dt><dd>{report.pushed.files} · {bytes(report.pushed.bytes)} (repetidos não sobem de novo)</dd></div>
        </dl>
      )}
      {report?.conflicts.length ? (
        <ul className="list-disc space-y-0.5 pl-5 text-[0.8125rem] text-warn">{report.conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
      ) : null}
      <ErrorNote error={sync.error} />
      <p className="text-[0.8125rem] text-muted">Versões nunca são sobrescritas: edições feitas em dois computadores viram versões separadas. Para os metadados, vale a edição mais recente.</p>
    </div>
  );
}
