# Cursor — Gerenciador Universal de Skills

Guarde, organize, adapte e instale **Skills** (pastas com `SKILL.md`) para Claude Code, OpenAI Codex, Gemini CLI e GitHub Copilot a partir de uma biblioteca única. A organização é feita pela **Cursor Intelligence**, uma IA local (Ollama) que não usa APIs pagas nem tokens do Claude.

Funciona 100% local, sem conta e sem nuvem. A Cursor Intelligence se configura sozinha: o agente inicia o Ollama, baixa o modelo que faltar e organiza as Skills pendentes em segundo plano (piloto automático, desligável).

Contas e sincronização na nuvem (Supabase) estão implementadas, mas **desativadas por enquanto** (uso individual). Para reativar, descomente as duas linhas de `apps/web/.env` e gere o build de novo.

- Interface publicada: https://cursor-skills-tau.vercel.app (conversa com o agente local do seu computador)
- No Windows, a instalação mais simples é extrair o projeto e dar dois cliques em `instalar.cmd`: ele instala o Ollama (se faltar), as dependências, gera a interface e ativa o início automático com o Windows.

## Capturas de tela

As imagens ficam em [`docs/images`](docs/images) (servidas pelo site publicado) e usam Skills de exemplo.

![Visão geral: Skills salvas, IAs detectadas e atividade recente](https://cursor-skills-tau.vercel.app/readme/visao-geral.png)

| Minhas Skills | Detalhe da Skill |
|---|---|
| ![Biblioteca com filtros, categorias e status por IA](https://cursor-skills-tau.vercel.app/readme/biblioteca.png) | ![Detalhe de uma Skill com classificação, origem e abas](https://cursor-skills-tau.vercel.app/readme/detalhe-da-skill.png) |

| Skill Map | Importar Skill |
|---|---|
| ![Mapa de Skills com pacote para download](https://cursor-skills-tau.vercel.app/readme/mapa-de-skills.png) | ![Janela de importação por GitHub, Git, ZIP, pasta, SKILL.md ou criação manual](https://cursor-skills-tau.vercel.app/readme/importar.png) |

## Requisitos

- Windows 11 (também roda em Linux e macOS), Node.js 22.13 ou mais recente (testado com 24.22)
- Git (só para importar repositórios Git que não são do GitHub)
- Opcional: [Ollama](https://ollama.com) com `qwen2.5:3b` (cerca de 2 GB). Sem ele, o classificador por regras assume.

## Como usar

```powershell
npm install
npm run build
npm start
```

No PowerShell com execução de scripts desativada (padrão do Windows), use `npm.cmd` no lugar de `npm` (ex.: `npm.cmd start`).

Abra http://127.0.0.1:4317. O agente local serve a interface e a API no mesmo endereço, só para este computador.

Desenvolvimento, com recarga automática do agente e da interface (http://localhost:5173):

```powershell
npm run dev
```

Outros comandos:

| Comando | O que faz |
|---|---|
| `npm test` | Testes do motor, dos adaptadores, da IA, da API, da sincronização e do roteador (Vitest) |
| `npm run test:e2e` | Testes de ponta a ponta no Chrome instalado (Playwright, pasta de dados temporária) |
| `npm run package:vercel` | Gera o build publicado (`apps/web/dist-vercel`) com o pacote de download |
| `npm run typecheck` | Verificação de tipos de todo o monorepo |
| `.\scripts\setup-ollama.ps1` | Verifica o Ollama e baixa o modelo (`-Install` instala via winget) |
| `.\scripts\install-autostart.ps1` | Inicia o agente com o Windows (`-Remove` desfaz) |

## Estrutura

```
apps/
  agent/               Agente local: Fastify + SQLite (node:sqlite), API REST, instalação, backups
  web/                 Interface: React, TypeScript, Vite, Tailwind CSS, TanStack Query
packages/
  shared/              Tipos e esquemas Zod compartilhados
  skill-engine/        Leitura de SKILL.md, ZIP/Git/GitHub, segurança de caminhos, análise de riscos
  platform-adapters/   Um adaptador por IA (diretórios, detecção, compatibilidade, adaptação)
  ai-engine/           Classificador por regras, cliente Ollama, fila, duplicatas, recomendações
supabase/migrations/   Esquema da nuvem com Row Level Security e bucket privado
tests/                 Testes de integração e de segurança
docs/                  Arquitetura, segurança e limitações
```

`packages/ui` do plano original não foi criado: a interface é o único consumidor dos componentes, que ficam em `apps/web/src/components`.

## O que funciona

- **Importação** por URL do GitHub (repositório, pasta ou arquivo), repositório Git (https), ZIP, pasta local, `SKILL.md` avulso, criação manual e Skills já instaladas nas IAs. Repositórios com várias Skills são separados automaticamente. Antes de salvar: validação da estrutura, metadados, dependências, riscos, duplicatas e visualização dos arquivos.
- **Salvar por IA**: a janela “Em quais inteligências artificiais deseja utilizar esta Skill?” mostra a compatibilidade de cada plataforma e as alterações que a adaptação faria. O original nunca é alterado; adaptações são cópias derivadas, e plataformas com o mesmo formato reutilizam os mesmos arquivos (armazenamento por hash). Salvar não instala.
- **Instalação** nos diretórios oficiais de cada IA, pessoal ou por projeto, com backup antes de substituir, marcador próprio e remoção que só toca a pasta instalada pelo Cursor.
- **Biblioteca**: pesquisa, filtros, ordenação, favoritos, lista e grade, seleção múltipla, edição de metadados, duplicação, exportação ZIP, exclusão com backup, verificação e aplicação de atualizações da origem.
- **Editor**: visualização do Markdown, edição de qualquer arquivo, nova versão a cada salvamento, histórico, comparação entre versões e restauração.
- **Cursor Intelligence**: classificação, resumo, tags e subcategorias com Ollama (respostas JSON validadas com Zod), classificador por regras como alternativa, fila com cancelamento e progresso, cache por hash, carregamento sob demanda e descarregamento ao fim da fila, modo econômico, duplicatas e recomendações por tarefa.
- **Projetos**: detecção de linguagens, frameworks, dependências, Git e IAs; associação de Skills; recomendações por projeto.
- **Explorar**: referências verificadas (Impeccable e Frontend Design) e busca pública no GitHub.
- **Contas**: cadastro com confirmação por e-mail, login, recuperação e troca de senha, encerramento de sessão e exclusão da conta (Supabase Auth). Cada usuário só acessa os próprios dados (RLS).
- **Sincronização**: incremental, com deduplicação por hash, versões preservadas em conflitos, exclusões propagadas, instalações por dispositivo e aviso de cota. Os tokens da nuvem ficam no navegador; o agente nunca os recebe.
- **Smart Skill Router**: modos manual, assistido e automático por projeto. Instala as Skills na pasta oficial do projeto, mantém um bloco gerenciado em `CLAUDE.md`/`AGENTS.md`/`GEMINI.md`/`.github/copilot-instructions.md` e, no automático, configura hooks do Claude Code que recomendam Skills a cada pedido e registram as Skills realmente usadas. Perfis reutilizáveis de Skills.

## Plataformas

| IA | Pasta pessoal | Pasta no projeto | Documentação |
|---|---|---|---|
| Claude Code | `~/.claude/skills` | `.claude/skills` | https://code.claude.com/docs/en/skills |
| OpenAI Codex | `~/.agents/skills` | `.agents/skills` | https://developers.openai.com/codex/skills |
| Gemini CLI | `~/.gemini/skills` | `.gemini/skills` | https://geminicli.com/docs/cli/skills/ |
| GitHub Copilot | `~/.copilot/skills` | `.github/skills` | https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills |

Todas seguem o padrão aberto [Agent Skills](https://agentskills.io/specification). Plataformas extras podem ser adicionadas pela interface.

Detalhes de segurança e limitações estão em [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
