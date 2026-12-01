-- Row Level Security: o dono é sempre auth.uid(). Nenhuma tabela é legível por anônimos.

alter table public.skills enable row level security;
alter table public.skill_versions enable row level security;
alter table public.skill_platforms enable row level security;
alter table public.installations enable row level security;
alter table public.blobs enable row level security;
alter table public.preferences enable row level security;

alter table public.skills force row level security;
alter table public.skill_versions force row level security;
alter table public.skill_platforms force row level security;
alter table public.installations force row level security;
alter table public.blobs force row level security;
alter table public.preferences force row level security;

do $$
declare t text;
begin
  foreach t in array array['skills','skill_versions','skill_platforms','installations','blobs','preferences'] loop
    execute format('create policy "%1$s: dono lê" on public.%1$I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: dono insere" on public.%1$I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: dono altera" on public.%1$I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "%1$s: dono exclui" on public.%1$I for delete to authenticated using ((select auth.uid()) = user_id)', t);
  end loop;
end $$;

-- Versões são imutáveis: sem UPDATE (restaurar cria uma versão nova).
drop policy "skill_versions: dono altera" on public.skill_versions;

revoke all on all tables in schema public from anon;
