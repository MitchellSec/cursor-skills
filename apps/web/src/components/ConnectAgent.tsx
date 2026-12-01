import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { agentToken, setAgentToken } from '@/lib/api';
import { useMode } from '@/lib/queries';
import { Button, Dot, ErrorNote, Field, Input } from './ui';

/**
 * Agente local opcional (site publicado). Sem ele, o Cursor funciona no navegador;
 * com ele, também instala Skills nas pastas das IAs e trabalha com projetos do computador.
 */
export function AgentConnect() {
  const mode = useMode();
  const qc = useQueryClient();
  const [token, setToken] = useState(agentToken() ?? '');
  const [tried, setTried] = useState(false);
  const connected = mode.data === 'agent';

  const connect = async () => {
    setAgentToken(token.trim() || null);
    setTried(true);
    await qc.resetQueries();
  };
  const disconnect = async () => {
    setAgentToken(null);
    setToken('');
    setTried(false);
    await qc.resetQueries();
  };

  return (
    <div className="space-y-4 text-sm">
      <p className="flex items-center gap-2">
        <Dot tone={connected ? 'ok' : 'neutral'} />
        {connected ? 'Agente local conectado: instalação nas IAs e projetos disponíveis.' : 'Usando só o navegador. A biblioteca fica guardada neste navegador.'}
      </p>
      <p className="text-[0.8125rem] text-muted">
        O agente é opcional. Ele roda só em 127.0.0.1 e permite instalar Skills nas pastas do Claude Code, Codex, Gemini CLI e Copilot, detectar Skills já instaladas e usar projetos do seu computador.
      </p>
      {!connected && (
        <>
          <div className="space-y-2">
            <p className="font-medium">1. Instale e inicie o agente</p>
            <p className="text-[0.8125rem] text-muted">Requer Node.js 22.13 ou mais recente. No Windows, extraia o ZIP e dê dois cliques em <code className="font-mono">instalar.cmd</code>.</p>
            <a href="/download/cursor.zip" download className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-sm hover:bg-hover">
              <Download className="size-3.5" /> Baixar o Cursor (ZIP)
            </a>
          </div>
          <div className="space-y-2">
            <p className="font-medium">2. Cole o token do agente</p>
            <pre className="overflow-x-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-2xs">Get-Content $env:USERPROFILE\.cursor-skills\agent-token | Set-Clipboard</pre>
            <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
              <div className="flex-1">
                <Field label="Token do agente">{(id) => <Input id={id} type="password" value={token} onChange={(e) => setToken(e.target.value)} className="font-mono" autoComplete="off" />}</Field>
              </div>
              <Button type="submit" variant="primary" disabled={!token.trim()} loading={mode.isFetching}>Conectar</Button>
            </form>
            {tried && mode.data === 'browser' && !mode.isFetching && (
              <ErrorNote error="Não foi possível conectar. Confira se o agente está rodando e se o token está completo. Se o Chrome pedir permissão para acessar a rede local, permita." />
            )}
          </div>
          <p className="text-2xs text-muted">Ao conectar, o Cursor passa a usar a biblioteca do agente. A biblioteca do navegador continua guardada aqui.</p>
        </>
      )}
      {connected && <Button onClick={() => void disconnect()}>Desconectar e usar só o navegador</Button>}
    </div>
  );
}
