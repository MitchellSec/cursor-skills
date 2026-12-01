import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { invalidateLibrary, qk, useCompat, usePlatforms } from '@/lib/queries';
import type { Skill } from '@/lib/types';
import { Button, Dialog, ErrorNote, Spinner, useToast } from './ui';
import { PlatformPicker, SAVE_QUESTION } from './PlatformPicker';

/** "Salvar Skill": escolhe as IAs. Salvar não instala; instalar é uma ação separada. */
export function SaveDialog({ skill, open, onClose }: { skill: Skill; open: boolean; onClose: () => void }) {
  const platforms = usePlatforms();
  const compat = useCompat(skill.id, open);
  const qc = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) setSelected(new Set(skill.platforms.filter((p) => p.status !== 'incompatible').map((p) => p.platformId)));
  }, [open, skill.platforms]);

  const save = useMutation({
    mutationFn: async () => {
      const current = new Set(skill.platforms.map((p) => p.platformId));
      const add = [...selected];
      const remove = [...current].filter((id) => !selected.has(id));
      let result = skill;
      if (add.length) result = await api.post<Skill>(`/skills/${skill.id}/platforms`, { platformIds: add });
      for (const pid of remove) result = await api.del<Skill>(`/skills/${skill.id}/platforms/${pid}`);
      return result;
    },
    onSuccess: (s) => {
      qc.setQueryData(qk.skill(s.id), s);
      invalidateLibrary(qc);
      toast(`${s.name} salva para ${s.platforms.length} plataforma(s)`);
      onClose();
    },
  });

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={SAVE_QUESTION}
      description={<>Salvar associa <strong className="font-medium text-fg">{skill.name}</strong> à biblioteca de cada IA. A instalação é feita depois, separadamente.</>}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending} disabled={!platforms.data}>
            Salvar Skill
          </Button>
        </>
      }
    >
      {platforms.isLoading || compat.isLoading ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-3">
          <PlatformPicker
            platforms={platforms.data ?? []}
            compat={compat.data}
            selected={selected}
            onToggle={(id, on) =>
              setSelected((s) => {
                const n = new Set(s);
                if (on) n.add(id);
                else n.delete(id);
                return n;
              })
            }
          />
          <ErrorNote error={save.error ?? compat.error} />
        </div>
      )}
    </Dialog>
  );
}
