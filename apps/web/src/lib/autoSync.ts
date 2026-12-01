import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, useAuth } from './auth';
import { runSync } from './cloudSync';
import { invalidateLibrary } from './queries';

const MIN_GAP_MS = 60_000; // no máximo uma sincronização automática por minuto
const INTERVAL_MS = 5 * 60_000;

/**
 * Sincroniza sozinho com a conta conectada: ao entrar, ao voltar para a aba e a cada 5 minutos.
 * Assim a biblioteca aparece nos outros dispositivos sem precisar apertar nenhum botão.
 * Falhas (sem internet, por exemplo) são silenciosas; o botão em Configurações mostra os detalhes.
 */
export function useAutoSync(): void {
  const auth = useAuth();
  const qc = useQueryClient();
  const userId = auth.user?.id;

  useEffect(() => {
    if (!supabase || !userId) return;
    const sb = supabase;
    let last = 0;
    let stopped = false;
    const tick = async (force = false) => {
      if (stopped || (!force && Date.now() - last < MIN_GAP_MS) || document.visibilityState === 'hidden') return;
      last = Date.now();
      try {
        const r = await runSync(sb, userId);
        if (r.pulled.added.length || r.pulled.updated.length || r.pulled.removed.length || r.pushed.skills) invalidateLibrary(qc);
      } catch {
        /* tenta de novo no próximo ciclo */
      }
    };
    void tick(true);
    const onVisible = () => void tick();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    const timer = window.setInterval(() => void tick(), INTERVAL_MS);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.clearInterval(timer);
    };
  }, [userId, qc]);
}
