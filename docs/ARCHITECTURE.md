# Arquitetura, segurança e limitações

## Componentes

1. **Interface web** (`apps/web`): só fala com o agente local por HTTP. Não acessa o disco.
2. **Agente local** (`apps/agent`): Fastify em `127.0.0.1:4317`. Dono do SQLite, do armazenamento de arquivos, da detecção das IAs, da instalação e dos backups.
3. **Motor de IA** (`packages/ai-engine`): Ollama local com fila de uma tarefa por vez; classificador por regras quando o Ollama não está disponível.
4. **Nuvem** (`supabase/`): esquema, RLS e bucket privado prontos; integração com a interface pronta, mas desativada por enquanto (ver “Nuvem”).

### Dados locais (`~/.cursor-skills`)

| Caminho | Conteúdo |
|---|---|
| `cursor.sqlite` | Skills, versões, associações por IA, instalações, projetos, histórico da IA, configurações |
| `blobs/ab/<sha256>` | Cada arquivo de Skill, gravado uma única vez (deduplicação por hash) |
| `backups/` | Cópias feitas antes de substituir, desinstalar ou excluir |
| `agent-token` | Token do agente (permissão 600) |

Uma Skill é um manifesto `[{path, hash, size}]` por versão. Versões nunca são alteradas: editar ou restaurar cria uma versão nova. Uma cópia adaptada para uma IA é outro manifesto; quando a adaptação não muda nada, a IA usa o manifesto original (`adaptedManifest = null`).

## Segurança

**Agente local**
- Escuta apenas em `127.0.0.1`; o cabeçalho `Host` precisa ser local (protege contra DNS rebinding).
- Autenticação por token (`Authorization: Bearer`) ou por cookie de sessão `HttpOnly; SameSite=Strict` emitido só quando o próprio agente serve a interface. No `npm run dev`, o proxy do Vite injeta o token; ele nunca chega ao navegador.
- CORS restrito a origens autorizadas (`CURSOR_ALLOWED_ORIGINS`). Com cookie, requisições que alteram estado exigem a origem do próprio agente (CSRF).
- Nenhuma rota executa comandos. Os únicos processos iniciados são `git clone` (argumentos fixos, URL https validada, hooks, submódulos e LFS desativados) e `<cli> --version` para detectar as IAs (comandos constantes).
- Leitura de pastas limitada à pasta do usuário e a diretórios autorizados explicitamente; a raiz de um disco não pode ser autorizada.
- Logs (com `CURSOR_LOG=1`) ocultam `authorization` e `cookie`.

**Conteúdo de Skills (não confiável)**
- Caminhos normalizados contra `..`, caminhos absolutos, letras de unidade, bytes nulos e nomes reservados do Windows (Path Traversal e Zip Slip).
- Limites: 2.000 arquivos, 10 MB por arquivo, 50 MB por Skill; tamanhos declarados no ZIP são checados antes de descompactar.
- Links simbólicos, `.git` e `node_modules` são ignorados.
- Scripts são preservados e **nunca executados**. Um analisador heurístico sinaliza execução remota (`curl | sh`), PowerShell codificado, remoção destrutiva, acesso a credenciais, exfiltração, persistência, instruções de injeção, pedidos para desativar proteções das IAs e Unicode invisível.
- A Cursor Intelligence recebe a Skill entre delimitadores como dado não confiável, com um prompt de sistema fixo, sem ferramentas e sem acesso ao terminal. A resposta só é usada depois de validada pelo esquema Zod; qualquer desvio cai no classificador por regras.
- Arquivos são servidos como `text/plain` com `Content-Security-Policy: default-src 'none'`; o Markdown é sanitizado com DOMPurify e imagens remotas são removidas.

**Instalação**
- Escrita atômica (pasta temporária e troca), marcador `.cursor-skill.json`, backup antes de substituir. Uma pasta existente que não foi instalada pelo Cursor só é substituída com confirmação explícita.
- Desinstalar remove apenas a pasta com o marcador do Cursor, depois de um backup. Pastas alteradas fora do Cursor não são removidas.

**Nuvem**
- RLS forçado em todas as tabelas (`auth.uid() = user_id`), versões imutáveis, bucket privado com caminho `<user_id>/<sha256>` e limite de 10 MB.

## Piloto automático da IA

Ao iniciar e a cada 15 minutos, o agente: inicia o Ollama se estiver instalado e parado (executável em local conhecido, argumento fixo `serve`), baixa o modelo configurado se faltar (`/api/pull`, com progresso na interface), organiza Skills pendentes e refaz com a IA as classificações feitas só por regras. Classificações manuais nunca são substituídas. O agente não instala programas; o `instalar.cmd` instala o Ollama via winget. Sem Ollama, tudo continua com o classificador por regras.

## Nuvem (desativada por enquanto)

- Projeto Supabase `cursor` (sa-east-1). Tabelas com RLS forçado, bucket privado `skill-blobs` (`<user_id>/<sha256>`), função `delete_my_account()` restrita a quem chama (o aviso do linter sobre SECURITY DEFINER é intencional).
- A interface usa apenas a chave publishable. A sincronização roda no navegador: lê o agente local, envia ao Supabase com a sessão do usuário e devolve ao agente (`/api/sync/merge`) o que veio de outros computadores. Blobs recebidos são conferidos pelo hash antes de gravar.
- Interface publicada na Vercel (`cursor-skills-tau.vercel.app`): build estático, sem servidor, com CSP que só permite falar com o próprio site, com `127.0.0.1:4317` e com o Supabase. O agente aceita essa origem e responde ao preflight de Local Network Access do Chrome; o usuário cola o token do agente uma vez (fica só naquele navegador).

## Limitações conhecidas

- **E-mails do Supabase**: o servidor gratuito envia poucas mensagens por hora. Para produção, configure um SMTP próprio no painel.
- **URLs de redirecionamento**: os links de confirmação e de recuperação de senha só funcionam com os endereços cadastrados em Authentication › URL Configuration no painel do Supabase.
- **Sincronização manual**: roda pelo botão em Configurações › Sincronização, com a interface aberta. Não há sincronização em segundo plano pelo agente.
- **Atualizações das Skills**: verificação manual por Skill (GitHub, Git e pasta).
- **Modo automático**: os hooks existem só no Claude Code. Nas outras IAs, o Router usa a pasta de Skills do projeto e o arquivo de instruções; o uso real não é registrado nelas.
- **Detecção do Copilot**: considera a pasta `~/.copilot` ou o comando `copilot`. A extensão do VS Code sozinha não é detectada.
- **Busca no Explorar**: busca pública do GitHub sem token (10 por minuto), por repositório.
- **Instalador**: `instalar.cmd` (Windows) instala dependências, gera a interface e opcionalmente ativa a inicialização automática; não é um executável empacotado e exige Node.js.
