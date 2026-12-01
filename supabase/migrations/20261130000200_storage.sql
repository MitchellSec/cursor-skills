-- Bucket privado para os arquivos das Skills, endereçados por hash: <user_id>/<sha256>.
-- Limite de 10 MB por arquivo (o mesmo do agente local).

insert into storage.buckets (id, name, public, file_size_limit)
values ('skill-blobs', 'skill-blobs', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create policy "skill-blobs: dono lê"
  on storage.objects for select to authenticated
  using (bucket_id = 'skill-blobs' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "skill-blobs: dono envia"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'skill-blobs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.filename(name) ~ '^[a-f0-9]{64}$'
  );

create policy "skill-blobs: dono exclui"
  on storage.objects for delete to authenticated
  using (bucket_id = 'skill-blobs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Sem política de UPDATE: um blob endereçado por hash nunca muda de conteúdo.
