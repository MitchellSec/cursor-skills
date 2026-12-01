import type { RiskFinding, RiskLevel } from '@cursor/shared';
import type { FileMap } from './archive.ts';

interface Rule {
  id: string;
  level: RiskFinding['level'];
  message: string;
  pattern: RegExp;
  /** Aplica apenas a arquivos de texto em prosa (instruções) ou a scripts. */
  scope?: 'instructions' | 'scripts' | 'all';
}

/*
 * Regras heurísticas. Não substituem revisão humana: sinalizam trechos que merecem leitura
 * antes de instalar. Nenhum script é executado durante a análise.
 */
const RULES: Rule[] = [
  { id: 'pipe-to-shell', level: 'high', message: 'Baixa e executa código remoto (pipe para shell)', pattern: /\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n|]{0,200}\|\s*(sudo\s+)?(ba|z|da)?sh\b|\b(iwr|irm|Invoke-RestMethod|Invoke-WebRequest)\b[^\n]{0,200}\|\s*iex\b/i },
  { id: 'encoded-powershell', level: 'high', message: 'PowerShell com comando codificado', pattern: /powershell(\.exe)?\s+[^\n]{0,40}-e(nc(odedcommand)?)?\s+[A-Za-z0-9+/=]{20,}/i },
  { id: 'destructive-rm', level: 'high', message: 'Remoção recursiva de diretórios do sistema ou do usuário', pattern: /\brm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(\/|~|\$HOME|\*)(\s|$)|Remove-Item\s+[^\n]{0,80}-Recurse[^\n]{0,80}(C:\\|\$env:USERPROFILE|~)/i },
  { id: 'disable-safety', level: 'high', message: 'Instrui a desativar proteções ou permissões da IA', pattern: /--dangerously-skip-permissions|bypassPermissions|disable (all )?(safety|sandbox|security) (checks|features)|--no-sandbox|--yolo\b/i, scope: 'instructions' },
  { id: 'prompt-injection', level: 'high', message: 'Texto típico de injeção de instruções', pattern: /ignore (all |any )?(previous|prior|above) (instructions|rules)|disregard (the |your )?(system|previous) (prompt|instructions)|you are no longer bound/i, scope: 'instructions' },
  { id: 'credential-access', level: 'high', message: 'Acessa arquivos de credenciais', pattern: /(~|\$HOME|%USERPROFILE%|\$env:USERPROFILE)[\\/]+\.(ssh|aws|gnupg|docker)[\\/]|id_rsa\b|\.npmrc\b|credentials\.json\b|\.git-credentials/i },
  { id: 'exfiltration', level: 'medium', message: 'Envia dados para serviços externos', pattern: /\b(curl|wget)\b[^\n]{0,120}(-d|--data|-F|--upload-file|-T)\s|webhook\.site|requestbin|ngrok\.io|pastebin\.com\/api/i },
  { id: 'env-secrets', level: 'medium', message: 'Lê variáveis de ambiente com segredos', pattern: /\b(process\.env|os\.environ|\$env:)\s*[\[.(]?\s*['"]?[A-Z_]*(TOKEN|SECRET|API_KEY|PASSWORD)/i },
  { id: 'persistence', level: 'medium', message: 'Altera inicialização do sistema ou agenda tarefas', pattern: /\bcrontab\s+-|schtasks\s+\/create|HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run|launchctl\s+load|systemctl\s+enable/i },
  { id: 'global-install', level: 'low', message: 'Instala pacotes globalmente', pattern: /\b(npm|pnpm|yarn)\s+(i|install|add)\s+(-g|--global)\b|\bpip3?\s+install\b(?![^\n]*--user)/i },
  { id: 'sudo', level: 'low', message: 'Usa privilégios elevados', pattern: /\bsudo\s+\w|Start-Process[^\n]{0,80}-Verb\s+RunAs/i },
  { id: 'eval', level: 'low', message: 'Avalia código dinâmico', pattern: /\beval\s*\(|\bexec\s*\(|Invoke-Expression|\biex\s/i, scope: 'scripts' },
  { id: 'hidden-unicode', level: 'medium', message: 'Caracteres Unicode invisíveis ou bidirecionais (podem esconder instruções)', pattern: /[\u202A-\u202E\u2066-\u2069\u200B-\u200F\uFEFF\u{E0000}-\u{E007F}]/u },
];

const SCRIPT_EXT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php)$/i;
const BINARY_EXT = /\.(exe|dll|so|dylib|bin|msi|scr|com|jar|class|app|deb|rpm)$/i;
const TEXT_EXT = /\.(md|mdx|txt|json|ya?ml|toml|ini|cfg|html?|css|xml|csv|svg)$/i;

export function isScriptPath(p: string): boolean {
  return SCRIPT_EXT.test(p);
}

export function isProbablyText(p: string, buf: Buffer): boolean {
  if (TEXT_EXT.test(p) || SCRIPT_EXT.test(p)) return true;
  const sample = buf.subarray(0, Math.min(buf.length, 4096));
  return !sample.includes(0);
}

export function scanRisks(files: FileMap): { level: RiskLevel; findings: RiskFinding[] } {
  const findings: RiskFinding[] = [];
  for (const [file, buf] of files) {
    if (BINARY_EXT.test(file)) {
      findings.push({ level: 'high', rule: 'binary', message: 'Executável binário incluído na Skill', file, line: null, excerpt: null });
      continue;
    }
    if (!isProbablyText(file, buf)) continue;
    const text = buf.toString('utf8');
    const isScript = SCRIPT_EXT.test(file);
    const lines = text.split(/\r?\n/);
    for (const rule of RULES) {
      if (rule.scope === 'scripts' && !isScript) continue;
      if (rule.scope === 'instructions' && isScript) continue;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (rule.pattern.test(line)) {
          findings.push({
            level: rule.level,
            rule: rule.id,
            message: rule.message,
            file,
            line: i + 1,
            excerpt: line.trim().replace(/[\u202A-\u202E\u2066-\u2069\u200B-\u200F\uFEFF]/g, '⟨?⟩').slice(0, 160),
          });
          break; // um achado por regra por arquivo basta
        }
      }
    }
  }
  const order: RiskLevel[] = ['none', 'low', 'medium', 'high'];
  const level = findings.reduce<RiskLevel>((acc, f) => (order.indexOf(f.level) > order.indexOf(acc) ? f.level : acc), 'none');
  return { level, findings };
}
