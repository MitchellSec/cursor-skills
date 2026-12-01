# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Definido pelo briefing do usuário: monorepo npm workspaces. Interface React + TypeScript + Vite + Tailwind CSS + TanStack Query + Zod + Lucide. Agente local Node.js + Fastify + SQLite (módulo nativo `node:sqlite`). Nuvem Supabase (Auth, PostgreSQL, Storage, RLS) e Vercel opcional. IA local via Ollama (qwen2.5:3b) com classificador por regras como alternativa.

## Users

Desenvolvedores que usam várias ferramentas de IA para programar (Claude Code, OpenAI Codex, Gemini CLI, GitHub Copilot) e querem guardar, organizar e reutilizar suas Skills sem reconfigurar cada ferramenta a cada projeto. Usuário principal: desenvolvedor individual em um computador comum com Windows 11.

## Product Purpose

Cursor é o gerenciador universal de Skills (pastas com `SKILL.md`). Ele importa Skills de GitHub, Git, ZIP, pastas e arquivos, preserva os originais, gera versões adaptadas por plataforma quando necessário, organiza a biblioteca com uma IA local gratuita e instala as Skills nos diretórios oficiais de cada ferramenta. Sucesso: importar uma Skill real, escolher as IAs, instalar em um ambiente suportado e reencontrá-la em outro computador.

## Positioning

Exclusivamente Skills: não gerencia Plugins nem servidores MCP. A organização roda em uma IA local (Ollama) que não consome tokens de serviços pagos e funciona sem conta e sem nuvem.

## Operating Context

Usado ao lado do terminal e do editor, durante a configuração de projetos. As ações reais (detectar ferramentas, instalar, remover, fazer backup) acontecem através de um agente local autenticado em 127.0.0.1.

## Capabilities and Constraints

- Sem APIs pagas, sem assinatura, sem tokens do Claude para a mini IA.
- Conteúdo de Skills externas é dado não confiável; scripts nunca são executados na importação ou análise.
- Salvar uma Skill não a instala; instalar é uma ação separada.
- Organização por metadados e categorias virtuais; arquivos físicos não são movidos.
- Não apresentar dados fictícios como reais.

## Brand Commitments

Nome: Cursor (subtítulo "Gerenciador Universal de Skills"). Mini IA: Cursor Intelligence. Paleta e tipografia fixadas pelo usuário (ver briefing): tema escuro #101012/#18181B/#27272A/#F4F4F5/#A1A1AA, tema claro #F7F7F8/#FFFFFF/#E4E4E7/#18181B/#71717A, destaque #D97757, Geist ou Inter. Referências de nível de acabamento: Linear, Raycast, GitHub, VS Code (sem copiar). Interface em português do Brasil.

## Evidence on Hand

Skills públicas reais (ex.: Impeccable) podem ser usadas para testar importação e instalação. Não existem números de downloads, avaliações ou depoimentos; nada disso pode ser inventado.

## Product Principles

1. O original é sagrado: toda adaptação é uma cópia derivada, visível e reversível.
2. Local primeiro: tudo funciona sem conta, sem nuvem e sem IA.
3. Nada acontece em silêncio: alterações, riscos e limitações são mostrados antes de aplicar.
4. Recomendado não é comprovado: a interface diferencia sugestões de uso real.

## Accessibility & Inclusion

WCAG 2.1 AA: contraste, foco visível, navegação por teclado, respeito a `prefers-reduced-motion`.
