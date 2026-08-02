# agmon — monitor local de agentes de código

Dashboard web local para acompanhar em tempo real os harnesses de código rodando
no Windows (Claude Code, Codex, OpenCode, KimiCLI), incluindo a relação
**pai → filho** quando um harness invoca outro, e o stream de logs dos processos
iniciados via wrapper.

## Como rodar

```powershell
npm install
npm run dev
```

Abra **http://localhost:5173**. O backend sobe em `:4600` (WebSocket em `/ws`)
e o Vite faz o proxy automaticamente.

Modo produção (frontend buildado, tudo numa porta):

```powershell
npm run build
npm start   # http://localhost:4600
```

## Como funciona

- O backend faz polling a cada 2s de `Get-CimInstance Win32_Process` via
  PowerShell, calcula CPU% por delta e reconstrói a árvore de processos.
- Um processo é considerado harness quando sua linha de comando bate com os
  padrões de `config/harnesses.json`. A aresta no grafo liga cada harness ao
  **ancestral harness mais próximo** — shells intermediários (cmd, bash,
  powershell) são colapsados, então "Claude invocou o OpenCode" aparece como
  uma aresta direta.
- Processos sem permissão de leitura (campos nulos no CIM) não quebram o
  polling; aparecem com CPU/RAM/cmdline indisponíveis.
- Processos finalizados ficam esmaecidos por 5 minutos (`retainEndedMs`).

## Wrappers de log (opcionais)

**Os wrappers não são necessários para o monitoramento.** Qualquer harness
iniciado normalmente aparece no dashboard com árvore, CPU/RAM e timeline; o
wrapper só adiciona a captura de logs para o painel lateral — o Windows não
permite ler o stdout de um processo já em execução, então essa captura é
opt-in no momento de iniciar. Instale as funções no seu perfil do
PowerShell (idempotente):

```powershell
.\wrappers\install-wrappers.ps1
```

Depois, num terminal novo:

```powershell
claude-mon -p "explique este repo"
codex-mon ...
opencode-mon run "fix tests"
kimi-mon ...
# ou a forma genérica:
agmon <comando> <args...>
```

As funções valem para **PowerShell** (sessão nova após instalar). No
**cmd.exe**, use o shim `wrappers\agmon.cmd` — chame pelo caminho completo ou
adicione a pasta `wrappers` ao PATH:

```cmd
E:\Repos\agmon\wrappers\agmon.cmd claude -p "..."
```

O wrapper redireciona stdout/stderr para `logs/<harness>-<timestamp>-<pid>.log`
(mantendo o output no console via `Tee-Object`) e grava um `.meta.json` com o
PID do wrapper. O backend faz tail do arquivo e associa o log ao nó do grafo
cujo ancestral é esse PID.

- Agentes iniciados **sem** wrapper aparecem normalmente no dashboard, com o
  indicador de log cinza e um aviso no painel lateral.
- Limitação: com stdout em pipe, o harness detecta "não-TTY" e cai para modo
  plain — ideal para execuções tipo `claude -p`; TUIs interativas completas
  podem renderizar degradadas no console.

## Adicionando um novo harness

Edite `config/harnesses.json` e adicione uma entrada:

```json
{
  "id": "aider",
  "label": "Aider",
  "color": "#2ECC71",
  "patterns": ["\\baider\\b"]
}
```

- `patterns` são regex (case-insensitive) aplicadas primeiro ao nome do
  executável e depois à linha de comando completa. Shells (powershell, pwsh,
  cmd, bash…) nunca são considerados harness — eles só invocam.
- `ignorePatterns` (global) exclui falsos positivos adicionais pela cmdline.
  Cuidado com padrões amplos: a cmdline de um agente contém o prompt dele, e
  um prompt que mencione o padrão faria o processo sumir do grafo.
- Reinicie o `npm run dev` e, se quiser logs, adicione uma função
  `aider-mon { agmon aider @args }` no seu `$PROFILE` (o `install-wrappers.ps1`
  mostra o formato).

## Estrutura

```
config/harnesses.json   padrões de detecção, cores, intervalos
server/src/poller.ts    polling CIM + CPU%
server/src/tree.ts      árvore de invocação + matching de harness/log
server/src/logs.ts      tail incremental dos logs dos wrappers
server/src/index.ts     WebSocket + estático (produção)
web/src/graph/          grafo React Flow (layout dagre)
web/src/panel/          painel lateral com logs, busca e auto-scroll
web/src/timeline/       timeline de início/fim dos processos
wrappers/               agmon.ps1 + wrappers por harness + instalador
logs/                   saída dos wrappers (git-ignorado)
```
