-- Exclusão de conta pelo próprio usuário.
-- A interface remove antes os arquivos do Storage (caminho <user_id>/...); esta função apaga o usuário,
-- e o ON DELETE CASCADE remove skills, versões, associações, instalações, blobs e preferências.

create or replace function public.delete_my_account() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'não autenticado';
  end if;
  delete from auth.users where id = uid;
end $$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
