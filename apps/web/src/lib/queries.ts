import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api, recheckMode } from './api';
import type {
  AgentSettings,
  AgentStatus,
  AiStatusResponse,
  DashboardSummary,
  DuplicateGroup,
  ExploreReference,
  HistoryEntry,
  InstalledScan,
  PlatformInfo,
  Project,
  Skill,
  SkillVersion,
  CompatResult,
  ActivityEntry,
} from './types';

export const qk = {
  status: ['status'] as const,
  dashboard: ['dashboard'] as const,
  skills: ['skills'] as const,
  skill: (id: string) => ['skills', id] as const,
  versions: (id: string) => ['skills', id, 'versions'] as const,
  compat: (id: string) => ['skills', id, 'compat'] as const,
  file: (id: string, path: string, v?: number) => ['skills', id, 'file', path, v ?? 'current'] as const,
  platforms: ['platforms'] as const,
  installed: (pid: string) => ['platforms', pid, 'installed'] as const,
  ai: ['ai'] as const,
  history: ['ai', 'history'] as const,
  duplicates: ['ai', 'duplicates'] as const,
  projects: ['projects'] as const,
  settings: ['settings'] as const,
  activity: ['activity'] as const,
  references: ['explore', 'references'] as const,
};

export function invalidateLibrary(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: qk.skills });
  void qc.invalidateQueries({ queryKey: qk.dashboard });
  void qc.invalidateQueries({ queryKey: qk.ai });
  void qc.invalidateQueries({ queryKey: ['platforms'] });
  void qc.invalidateQueries({ queryKey: qk.activity });
  void qc.invalidateQueries({ queryKey: ['map'] });
}

// Sem refetch ao montar: vários componentes observam o status, e cada montagem dispararia uma nova chamada.
/** 'agent' quando o agente local está conectado; 'browser' quando o Cursor roda só no navegador. */
export const useMode = () => {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ['mode'],
    queryFn: async () => {
      const before = qc.getQueryData<'agent' | 'browser'>(['mode']);
      const mode = await recheckMode();
      // O agente acabou de aparecer: recarrega os dados vindos dele.
      if (before === 'browser' && mode === 'agent') void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'mode' });
      return mode;
    },
    staleTime: Infinity,
    refetchInterval: (q) => (q.state.data === 'browser' ? 10_000 : false),
  });
};
export const useStatus = () => useQuery({ queryKey: qk.status, queryFn: () => api.get<AgentStatus>('/status'), refetchInterval: 15_000, retry: false, refetchOnMount: false });
export const useDashboard = () => useQuery({ queryKey: qk.dashboard, queryFn: () => api.get<DashboardSummary>('/dashboard') });
export const useSkills = () =>
  useQuery({ queryKey: qk.skills, queryFn: () => api.get<Skill[]>('/skills'), refetchInterval: (q) => (q.state.data?.some((s) => !s.classifiedBy) ? 3000 : false) });
// Enquanto a Cursor Intelligence não classificou a Skill, atualiza periodicamente.
export const useSkill = (id: string) =>
  useQuery({ queryKey: qk.skill(id), queryFn: () => api.get<Skill>(`/skills/${id}`), refetchInterval: (q) => (q.state.data && !q.state.data.classifiedBy ? 2500 : false) });
export const useVersions = (id: string) => useQuery({ queryKey: qk.versions(id), queryFn: () => api.get<SkillVersion[]>(`/skills/${id}/versions`) });
export const useCompat = (id: string, enabled = true) => useQuery({ queryKey: qk.compat(id), queryFn: () => api.get<Record<string, CompatResult>>(`/skills/${id}/compat`), enabled });
export const useSkillFile = (id: string, path: string | null, version?: number) =>
  useQuery({
    queryKey: qk.file(id, path ?? '', version),
    queryFn: () => api.get<string>(`/skills/${id}/file?path=${encodeURIComponent(path!)}${version ? `&version=${version}` : ''}`),
    enabled: Boolean(path),
  });
export const usePlatforms = () => useQuery({ queryKey: qk.platforms, queryFn: () => api.get<PlatformInfo[]>('/platforms'), staleTime: 60_000 });
export const useInstalled = (pid: string) => useQuery({ queryKey: qk.installed(pid), queryFn: () => api.get<InstalledScan[]>(`/platforms/${pid}/installed`) });
export const useHistory = () => useQuery({ queryKey: qk.history, queryFn: () => api.get<HistoryEntry[]>('/ai/history') });
export const useDuplicates = () => useQuery({ queryKey: qk.duplicates, queryFn: () => api.get<DuplicateGroup[]>('/ai/duplicates') });
export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: () => api.get<Project[]>('/projects') });
export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: () => api.get<AgentSettings>('/settings') });
export const useActivity = () => useQuery({ queryKey: qk.activity, queryFn: () => api.get<ActivityEntry[]>('/activity') });
export const useReferences = () => useQuery({ queryKey: qk.references, queryFn: () => api.get<ExploreReference[]>('/explore/references'), staleTime: Infinity });

export function usePatchSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Pick<Skill, 'name' | 'description' | 'author' | 'category' | 'subcategory' | 'tags' | 'favorite' | 'license' | 'version'>> }) =>
      api.patch<Skill>(`/skills/${id}`, patch),
    onSuccess: (s) => {
      qc.setQueryData(qk.skill(s.id), s);
      qc.setQueryData<Skill[]>(qk.skills, (old) => old?.map((x) => (x.id === s.id ? s : x)));
      void qc.invalidateQueries({ queryKey: qk.dashboard });
    },
  });
}

