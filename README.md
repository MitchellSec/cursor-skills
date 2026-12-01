<div align="center">

<img src="https://cursor-skills-tau.vercel.app/favicon.svg" width="96" alt="Logo do Cursor" />

# Cursor

**Gerenciador Universal de Skills**

Guarde, organize, adapte e instale Skills para Claude Code, OpenAI Codex, Gemini CLI e GitHub Copilot<br/>
a partir de uma biblioteca única, com uma IA local que não gasta tokens.

<br/>

![Node.js](https://img.shields.io/badge/Node.js-22.13+-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
<br/>
![Fastify](https://img.shields.io/badge/Fastify-000000?style=for-the-badge&logo=fastify&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=for-the-badge&logo=sqlite&logoColor=white)
![Ollama](https://img.shields.io/badge/Ollama-qwen2.5:3b-D97757?style=for-the-badge&logo=ollama&logoColor=white)
![Windows 11](https://img.shields.io/badge/Windows_11-0078D4?style=for-the-badge&logo=windows11&logoColor=white)

<br/>

[**🌐 Abrir interface**](https://cursor-skills-tau.vercel.app) &nbsp;·&nbsp;
[**⚡ Instalar**](#-instalação-rápida) &nbsp;·&nbsp;
[**🏗️ Arquitetura**](docs/ARCHITECTURE.md)

<br/>

<img src="https://cursor-skills-tau.vercel.app/readme/visao-geral.png" alt="Visão geral: Skills salvas, IAs detectadas e atividade recente" width="100%" />

</div>

<br/>

## 🤖 Uma biblioteca, quatro IAs

<div align="center">

| <img src="https://cdn.simpleicons.org/claude/D97757" width="36"/><br/>**Claude Code** | <img src="https://github.com/openai.png?size=72" width="36"/><br/>**OpenAI Codex** | <img src="https://cdn.simpleicons.org/googlegemini/8E75B2" width="36"/><br/>**Gemini CLI** | <img src="https://cdn.simpleicons.org/githubcopilot/A1A1AA" width="36"/><br/>**GitHub Copilot** |
|:---:|:---:|:---:|:---:|
| `~/.claude/skills` | `~/.agents/skills` | `~/.gemini/skills` | `~/.copilot/skills` |

Todas seguem o padrão aberto [Agent Skills](https://agentskills.io/specification). Outras plataformas podem ser adicionadas pela interface.

</div>

## ✨ Destaques

<table>
<tr>
<td width="50%" valign="top">

### 📥 Importação de qualquer lugar
GitHub (repositório, pasta ou arquivo), Git, ZIP, pasta local, `SKILL.md` avulso ou criação manual. Antes de salvar, valida a estrutura e mostra riscos, dependências e duplicatas.

</td>
<td width="50%" valign="top">

### 🎯 Salvar por IA
Escolha em quais IAs usar cada Skill e veja a compatibilidade e as alterações antes de aplicar. O original nunca é alterado: as adaptações são cópias derivadas.

</td>
</tr>
<tr>
<td valign="top">

### 🧠 Cursor Intelligence
Classificação, resumo, tags e recomendações com o Ollama rodando no seu computador. Sem APIs pagas e sem tokens. Sem o Ollama, um classificador por regras assume.

</td>
<td valign="top">

### 🧭 Smart Skill Router
Modos manual, assistido e automático por projeto. Mantém `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` e as instruções do Copilot atualizados e registra quais Skills foram realmente usadas.

</td>
</tr>
<tr>
<td valign="top">

### 📦 Instalação segura
Instala nas pastas oficiais de cada IA, pessoais ou do projeto. Faz backup antes de substituir, e a remoção só toca no que o Cursor instalou.

</td>
<td valign="top">

### 📝 Editor com histórico
Visualização do Markdown, edição de qualquer arquivo, uma versão nova a cada salvamento, comparação entre versões e restauração.

</td>
</tr>
</table>

## 🖼️ Capturas de tela

| Minhas Skills | Detalhe da Skill |
|:---:|:---:|
| <img src="https://cursor-skills-tau.vercel.app/readme/biblioteca.png" alt="Biblioteca com filtros, categorias e status por IA" /> | <img src="https://cursor-skills-tau.vercel.app/readme/detalhe-da-skill.png" alt="Detalhe de uma Skill com classificação, origem e abas" /> |
| **Skill Map** | **Importar Skill** |
| <img src="https://cursor-skills-tau.vercel.app/readme/mapa-de-skills.png" alt="Mapa de Skills com pacote para download" /> | <img src="https://cursor-skills-tau.vercel.app/readme/importar.png" alt="Janela de importação por GitHub, Git, ZIP, pasta, SKILL.md ou criação manual" /> |

<sub>As capturas usam Skills de exemplo. Os arquivos originais ficam em <a href="docs/images"><code>docs/images</code></a>.</sub>

## 🧩 Princípios

> **1. O original é sagrado.** Toda adaptação é uma cópia derivada, visível e reversível.<br/>
> **2. Local primeiro.** Tudo funciona sem conta, sem nuvem e sem IA.<br/>
> **3. Nada acontece em silêncio.** Alterações, riscos e limitações aparecem antes de serem aplicados.<br/>
> **4. Recomendado não é comprovado.** A interface diferencia sugestões de uso real.

## ⚡ Instalação rápida

**No Windows, com dois cliques:** extraia o projeto e abra o `instalar.cmd`. Ele instala o Ollama (se faltar) e as dependências, gera a interface e ativa o início automático com o Windows.

**Pelo terminal:**

```powershell
npm install
npm run build
npm start
```

Depois abra **http://127.0.0.1:4317**. O agente local serve a interface e a API, acessíveis só deste computador.

> [!TIP]
> Se o PowerShell estiver com a execução de scripts desativada (o padrão do Windows), use `npm.cmd` no lugar de `npm`. Exemplo: `npm.cmd start`.

**Requisitos:** Windows 11 (também roda em Linux e macOS), Node.js 22.13 ou mais recente e Git, que só é necessário para importar repositórios Git fora do GitHub. O [Ollama](https://ollama.com) com `qwen2.5:3b` (cerca de 2 GB) é opcional.

<details>
<summary><b>🛠️ Todos os comandos</b></summary>
<br/>

| Comando | O que faz |
|---|---|
| `npm run dev` | Desenvolvimento com recarga automática (http://localhost:5173) |
| `npm test` | Testes do motor, dos adaptadores, da IA, da API, da sincronização e do roteador (Vitest) |
| `npm run test:e2e` | Testes de ponta a ponta no Chrome instalado (Playwright, com pasta de dados temporária) |
| `npm run package:vercel` | Gera o build publicado (`apps/web/dist-vercel`) com o pacote de download |
| `npm run typecheck` | Verificação de tipos de todo o monorepo |
| `.\scripts\setup-ollama.ps1` | Verifica o Ollama e baixa o modelo (`-Install` instala pelo winget) |
| `.\scripts\install-autostart.ps1` | Inicia o agente com o Windows (`-Remove` desfaz) |

</details>

<details>
<summary><b>📁 Estrutura do projeto</b></summary>
<br/>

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

</details>

<details>
<summary><b>📋 Tudo o que funciona</b></summary>
<br/>

- **Importação** por URL do GitHub (repositório, pasta ou arquivo), repositório Git (https), ZIP, pasta local, `SKILL.md` avulso, criação manual e Skills já instaladas nas IAs. Repositórios com várias Skills são separados automaticamente.
- **Salvar por IA**: plataformas com o mesmo formato reutilizam os mesmos arquivos (armazenamento por hash). Salvar não instala.
- **Biblioteca**: pesquisa, filtros, ordenação, favoritos, lista e grade, seleção múltipla, edição de metadados, duplicação, exportação em ZIP, exclusão com backup e atualizações a partir da origem.
- **Cursor Intelligence**: respostas JSON validadas com Zod, fila com cancelamento e progresso, cache por hash, modo econômico e piloto automático (desligável).
- **Projetos**: detecção de linguagens, frameworks, dependências, Git e IAs; associação de Skills e recomendações por projeto.
- **Explorar**: referências verificadas (Impeccable e Frontend Design) e busca pública no GitHub.
- **Smart Skill Router**: hooks do Claude Code que recomendam Skills a cada pedido; perfis reutilizáveis de Skills.

</details>

<details>
<summary><b>☁️ Contas e nuvem (desativadas por enquanto)</b></summary>
<br/>

Contas (Supabase Auth com RLS) e sincronização incremental na nuvem já estão implementadas, mas ficam **desativadas** no uso individual. Para reativar, descomente as duas linhas de `apps/web/.env` e gere o build de novo. Os tokens da nuvem ficam no navegador; o agente nunca os recebe.

</details>

<details>
<summary><b>📚 Documentação de cada plataforma</b></summary>
<br/>

| IA | Pasta pessoal | Pasta no projeto | Documentação |
|---|---|---|---|
| Claude Code | `~/.claude/skills` | `.claude/skills` | https://code.claude.com/docs/en/skills |
| OpenAI Codex | `~/.agents/skills` | `.agents/skills` | https://developers.openai.com/codex/skills |
| Gemini CLI | `~/.gemini/skills` | `.gemini/skills` | https://geminicli.com/docs/cli/skills/ |
| GitHub Copilot | `~/.copilot/skills` | `.github/skills` | https://docs.github.com/en/copilot/how-tos/copilot-cli/customize-copilot/add-skills |

</details>

<br/>

<div align="center">

**[Arquitetura, segurança e limitações →](docs/ARCHITECTURE.md)**

<sub>Feito para quem programa com várias IAs ao mesmo tempo.</sub>

</div>
