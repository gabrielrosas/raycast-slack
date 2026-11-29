# Plano: múltiplos workspaces + busca unificada

> Status: **implementado** na branch `feature/mult-account` (base `712b51f`), com as recomendações aprovadas: comando `Slack Workspaces` (opção A), limite de 25 global, duplicados entre workspaces aparecem duas vezes. Falta o QA manual com os 2 workspaces reais (passo 12).

## Objetivo

1. Permitir mais de um workspace do Slack na extensão.
2. Busca unificada: DMs, group DMs e canais de todos os workspaces numa única lista, cada item indicando de qual workspace vem.

---

## 1. Como funciona hoje

| Área | Como é | Onde |
|---|---|---|
| Autenticação | **Sem OAuth.** Um user token `xoxp-…` na preference `token` (`password`, `required: true`). | `package.json` → `preferences` |
| Cliente HTTP | `slackAxios` é criado **no carregamento do módulo**, lendo `getPreferenceValues().token` uma vez. Todas as chamadas da API usam essa instância global. | `src/common/api/client.ts:4-9` |
| API | `getConversations`/`getUsers` (paginação recursiva), `getCurrentUser` (`auth.test`), `conversations.info/history/replies`. Nenhuma função recebe token ou cliente: todas importam `slackAxios`. | `src/common/api/{conversations,users,messages}.ts` |
| Sync | Comando em background (10 min): `auth.test` → `getData()` → grava `conversations`, `users`, `currentUser`; atualiza `unreadCount` de até 25 conversas monitoradas. | `src/sync.ts`, `src/common/api/data.ts` |
| Cache (LocalStorage) | Chaves **globais**, sem workspace: `conversations` (`Record<convId, Conversation>`), `users`, `currentUser`, `followed_conversations`, `ignored_conversations`, `tags`, `conversation_tags` (`Record<convId, tagId[]>`). | `src/common/storage/*.ts`; acesso direto também em `conversations-list.tsx:99-114`, `unread.tsx:23-30,67,92,105,117`, `workspace.ts:21` |
| Busca | Tudo no cliente: carrega `conversations`, ordena por `lastUsed` e, se há texto na busca, ordena por `scoreMatch` (nome, tópico, id, tags). Dropdown filtra por tipo e por tag. | `src/components/conversations-list.tsx:28-97, 313-332` |
| Abrir conversa | `Conversation.url = slack://channel?team=${context_team_id}&id=${id}` (montado no sync), aberto com `runAppleScript('do shell script "open \'…\'"')`. O deep link **já leva o team**. | `src/common/api/data.ts:34`, `conversations-list.tsx:116-120`, `unread.tsx:33-35` |
| Show Messages | Lê URL do `launchContext` ou do clipboard. O subdomínio `{workspace}.slack.com` é extraído mas **não serve para escolher o token**; ID puro vira `slack://channel?id=…` sem team. Permalinks/quicklinks usam `currentUser.url`. | `src/messages.tsx`, `src/common/slack-url.ts`, `src/common/workspace.ts`, `src/common/flows.ts` |
| Comandos | `conversations`, `dms`, `group-dms`, `channels` (wrappers de `ConversationsList`), `unread` (Following), `tags`, `messages`, `sync`. | `src/*.tsx` |

Pontos que tornam a mudança não trivial:
- **Token global no módulo** (`client.ts`): é preciso passar um cliente por conta em toda a camada de API.
- **IDs de conversa como chave única global** em 4 lugares (conversations, follows, ignored, conversation_tags). Canais do Slack Connect têm **o mesmo ID nos dois workspaces**, então o ID sozinho não basta como chave.

---

## 2. Abordagem proposta

### 2.1 Modelo de conta

```ts
// src/common/accounts/types.ts
type Account = {
  teamId: string;        // T… (auth.test.team_id). Chave primária da conta.
  teamName: string;      // auth.test.team
  url: string;           // https://acme.slack.com/ (auth.test.url)
  domain: string;        // "acme", derivado de url. Usado pelo Show Messages.
  userId: string;        // auth.test.user_id
  userName: string;
  alias?: string;        // rótulo curto exibido na lista ("BWZ", "Pessoal")
  color?: Color;         // cor do accessory
  source: "preference" | "local"; // de onde vem o token
  status?: { ok: boolean; error?: string; lastSyncAt?: number };
};
```

- Tokens **não** entram no objeto `Account` que circula pela UI. Ficam em `account_token:${teamId}` (só para `source: "local"`) e são lidos somente pelo factory do cliente.
- `getAccounts()` junta duas fontes: a preference `token` (conta "primária", `source: "preference"`) e as contas adicionadas e guardadas no LocalStorage (`accounts`). O `auth.test` de cada token é feito uma vez e cacheado no registro.

### 2.2 Onde guardar os tokens / como adicionar e remover

**Recomendação: manter a preference `token` como conta primária e adicionar um comando novo, `Slack Workspaces`, que guarda tokens extras no LocalStorage.**

| Opção | Prós | Contras |
|---|---|---|
| **A. Comando `Slack Workspaces` + LocalStorage** (recomendada) | Número ilimitado de contas; valida o token com `auth.test` na hora de adicionar (resolve o item 10 do CLAUDE.md, já que token inválido passa a dar erro visível); alias e cor; remover limpa o cache daquele workspace. LocalStorage do Raycast é criptografado em disco e isolado por extensão. | Cerca de 2h a mais; o token não fica no Keychain como a preference `password`. |
| B. Slots fixos nas Preferences (`token2`, `token3`, `password`, opcionais) | Mínimo de código; o Raycast guarda e esconde o valor. | Número fixo de slots; sem validação nem feedback ao salvar; sem alias; "remover" = apagar o campo, e o cache órfão fica para trás. |
| C. OAuth PKCE do Raycast (`OAuth.PKCEClient`) | Fluxo de login "bonito". | Dá para ter vários tokens criando um `PKCEClient` por conta com `providerId` diferente, mas: (1) o `OAuthService.slack` do `@raycast/utils` usa o app Slack do próprio Raycast, que pode precisar de aprovação de admin em cada workspace e tem scopes fixos; (2) com um app próprio, a troca de código por token no Slack exige `client_secret`, que não pode ir dentro de uma extensão local sem um proxy. **Fora de escopo.** |

A arquitetura (registro de contas → cliente por conta) é a mesma em A e B. Só muda a fonte dos tokens, então dá para começar por B e migrar para A depois sem retrabalho.

Fluxo da opção A (`src/workspaces.tsx`):
- Lista as contas: nome, alias, domínio, usuário, último sync, status (✅ ou erro). A conta da preference aparece como "Primary (Preferences)" e tem a ação `Open Extension Preferences` em vez de `Remove`.
- **Add Workspace** (`Cmd+N`): form com token (`Form.PasswordField`) e alias opcional → `auth.test` → se `ok`, salva conta e token e dispara o sync só dessa conta; se o `teamId` já existe, mostra o erro "já adicionado"; se o token é inválido, mostra toast com a dica de `ERROR_HINTS` e não salva nada.
- **Edit** (alias, cor), **Re-validate**, **Remove** (`confirmAlert`) → apaga `account_token:T`, `conversations:T`, `users:T` e as entradas `T:*` de follows, ignored e conversation_tags. As definições de tags ficam, porque são globais.
- Pré-requisito do lado do Slack, que vai no README: o app Slack do Gabriel precisa estar instalado no segundo workspace. Para isso, ou ele ativa *Manage Distribution* no app atual (não precisa publicar no Marketplace) ou cria um segundo app nesse workspace com os mesmos scopes.

A preference `token` passa a `required: false`. Quem já preencheu continua com o valor (o Raycast não apaga). Quem não tem nenhuma conta vê um `EmptyView` "Add a workspace" que leva ao comando `Slack Workspaces`.

### 2.3 Cliente da API por conta

- `client.ts` passa a exportar `getSlackClient(teamId)`, que devolve uma instância axios memoizada por `teamId` com o bearer daquela conta. A leitura de `getPreferenceValues` sai do top-level do módulo.
- Toda função em `common/api/*` recebe `client: AxiosInstance` como primeiro parâmetro (`getConversations(client)`, `getThreadReplies(client, channelId, ts)` etc.). Isso mantém a regra do CLAUDE.md de não importar `axios` direto em código de feature.
- Aproveitando que a paginação de `getConversations`/`getUsers` vai ser mexida, ela vira `while` (item 3 do CLAUDE.md). O `catch` que engole erro em `getConversations` passa a relançar `SlackApiError`, para o sync conseguir marcar a conta com erro (item 10).

### 2.4 Cache por workspace e chaves compostas

| Chave hoje | Chave nova | Conteúdo |
|---|---|---|
| — | `storage_version` | `2` |
| — | `accounts` | `Account[]` (sem token) |
| — | `account_token:${teamId}` | token `xoxp-…` (só contas `local`) |
| `currentUser` | (vira campos de `Account`) | — |
| `conversations` | `conversations:${teamId}` | `Record<convId, Conversation>` |
| `users` | `users:${teamId}` | `Record<userId, UserInfo>` |
| `followed_conversations` | mesma chave | `string[]` de **`${teamId}:${convId}`** |
| `ignored_conversations` | mesma chave | idem |
| `conversation_tags` | mesma chave | `Record<"${teamId}:${convId}", tagId[]>` |
| `tags` | mesma chave | inalterado (tags são globais e servem a todos os workspaces) |

- `Conversation` ganha `teamId: string` e um helper `convKey(c) = \`${c.teamId}:${c.id}\``. Essa chave composta é a usada em React `key`, follows, ignored, tags e `setLastUsed`.
- Um módulo único `common/storage/conversations.ts` passa a ter `loadConversations(teamId)`, `loadAllConversations(accounts)` (merge em memória) e `updateConversation(key, patch)`. Os `LocalStorage.getItem("conversations")` espalhados em `conversations-list.tsx`, `unread.tsx` e `sync.ts` são trocados por ele.
- Atualizações viram imutáveis (item 2 do CLAUDE.md), já que essas funções vão ser reescritas de qualquer jeito.

### 2.5 Busca unificada

- `ConversationsList` carrega `loadAllConversations()`, que é a concatenação das conversas de todas as contas, cada uma com `teamId`.
- **Indicação do workspace:** accessory `tag` com `alias ?? teamName` na cor da conta. Só aparece quando há 2 ou mais contas, então com uma conta a UI fica idêntica à de hoje.
- **Ordenação:** sem busca, `lastUsed` desc. Como `lastUsed` é um timestamp absoluto, workspaces se intercalam naturalmente. O desempate muda para estável: conta primária primeiro, depois nome. Com busca, `scoreMatch` desc e, no empate, `lastUsed` desc.
- **Campos da busca:** `alias`/`teamName` entram como campo pesquisável, então digitar "bwz design" filtra pelo workspace. O peso fica igual ao de tag.
- **Dropdown:** nova seção "Workspace" (`ws:${teamId}`), além de Type e Tags. Os filtros são exclusivos como hoje (um valor no dropdown). Combinar workspace + tipo fica fora do escopo.
- **Duplicados:** canal Slack Connect compartilhado entre os dois workspaces, ou DM com a mesma pessoa nos dois, aparece duas vezes, cada uma com o seu rótulo, porque cada uma abre num workspace diferente. Ver pergunta 3.
- Group DM: `formatMembers` usa o diretório de usuários **da mesma conta**, que já é o que acontece se `getData` rodar por conta.

### 2.6 Deep links no workspace certo

- O `url` passa a ser montado como `slack://channel?team=${account.teamId}&id=${conv.id}`, usando o `teamId` da conta (o do `auth.test`) e não o `context_team_id`. Em Enterprise Grid e Slack Connect os dois podem divergir, e o desktop app precisa do workspace onde o usuário está logado.
- `openConversation` troca `runAppleScript("do shell script \"open '…'\"")` por `open(url)` do `@raycast/api`, nos dois lugares. Isso fecha a injeção de comando (item 1 do CLAUDE.md).
- `Open Unreads`: antes do atalho de teclado, abrir `slack://open?team=${teamId}` da conta do item selecionado. Sem item selecionado, usa a conta primária.
- O deep link só troca de workspace se o app desktop estiver logado nos dois. Isso é pré-requisito e vai no README.

### 2.7 Comportamento de cada comando

| Comando | Comportamento com N contas |
|---|---|
| **Slack Conversations / DMs / Group DMs / Channels** | Lista unificada (2.5). Os wrappers continuam só pré-selecionando o tipo e mostram todos os workspaces. Ações usam a conta do item. `Show Messages` (`Opt+M`) passa `teamId` ao `RangePicker`. |
| **Slack Following** (`unread.tsx`) | Seções Following/Unread juntam todas as contas, com o mesmo accessory de workspace. `Refresh` chama um helper novo, `refreshUnreadCounts(accounts)` em `common/unread.ts`, compartilhado com o sync (item 6 do CLAUDE.md). `Follow from Clipboard` aceita URL (resolve a conta pelo domínio) ou ID puro: se o ID existe em só uma conta, segue; se existe em mais de uma, mostra o toast "ID ambíguo: cole a URL". `Mark All as Read` vale para todas as contas. |
| **Slack Conversation Tags** | Sem mudança. Tags são globais e a atribuição usa a chave composta. |
| **Slack Show Messages** | Resolução da conta, nesta ordem: (1) `launchContext.teamId`; (2) domínio da URL comparado com `account.domain`; (3) ID puro procurado nos caches de todas as contas (se der 1 match, usa essa conta; se der 0 ou mais de 1, mostra uma `List` "Escolha o workspace"); (4) se nada bater e houver só uma conta, usa essa conta. `flows.ts`, `range.ts` (`getChannelLastRead`), `user-resolver.ts` e `workspace.ts` passam a receber `Account`. O quicklink `showMessagesQuicklink` inclui `teamId` no `launchContext`. Quicklinks antigos, sem `teamId`, continuam funcionando pelo passo (2). |
| **Slack Sync** | Itera as contas com `Promise.allSettled`. A falha de uma conta (por exemplo `invalid_auth`) grava `status.error` nela e **não** impede as outras. Subtitle: `🕓 dd/mm HH:mm - BWZ 812 · Pessoal 140 conversations`. O HUD manual mostra o total e cita as contas com erro. |
| **Slack Workspaces** (novo) | Gerenciamento de contas (2.2). Também tem a ação "Sync now" para uma conta. |
| **AI (Summary/Translate/Ask)** | Funcionam sobre o markdown e não mudam. As chaves de cache que usam `channelId` passam a usar `${teamId}:${channelId}`. |

---

## 3. Migração (quem já tem uma conta não pode perder nada)

`src/common/migration.ts` → `ensureMigrated()`, chamado no início de **todos** os comandos (o hook `useAccounts` chama antes do primeiro load) e no `sync`.

1. Se `storage_version >= 2`, retorna.
2. Descobre o `teamId` da conta existente **sem rede**, nesta ordem: `currentUser.team_id`; senão, o parâmetro `team=` do primeiro `conversations[*].url`; senão, `auth.test` com a preference `token`. Se nada funcionar (sem token e sem cache), grava `storage_version = 2` e sai, porque não há dados a migrar.
3. Copia `conversations` → `conversations:T` (adicionando `teamId` em cada item e preservando `lastUsed` e `unreadCount`) e `users` → `users:T`. Monta a conta primária a partir de `currentUser`.
4. Reescreve `followed_conversations`, `ignored_conversations` e as chaves de `conversation_tags` com o prefixo `T:`. A operação é **idempotente**: só prefixa o que ainda não tem `:`.
5. Grava `storage_version = 2` **por último**.
6. **Não apaga** as chaves antigas (`conversations`, `users`, `currentUser`) nesta versão. Elas ficam como backup para rollback (voltar para a build anterior continua funcionando) e são removidas numa versão futura (`storage_version = 3`).

Corrida entre o sync em background e a UI: como todos os passos são idempotentes e a versão é gravada no fim, rodar a migração duas vezes produz o mesmo resultado.

A preference `token` continua sendo lida, então nenhuma ação manual é necessária depois do update.

---

## 4. Passos de implementação

Os passos 1–6 são um refactor **sem mudança visível** e podem ser mergeados sozinhos. A partir do 7 entra a UI multi-conta. A verificação padrão de cada passo é `npm run build` + `npm run lint` verdes, mais a checagem citada no passo.

| # | Passo | Verificação | Estim. |
|---|---|---|---|
| 1 | **Tipos:** `Account`, `teamId` em `Conversation`, helpers `convKey`/`parseConvKey` em `common/accounts/keys.ts`. | Build compila. | 0,5h |
| 2 | **Registro de contas:** `common/storage/accounts.ts` (`loadAccounts`, `saveAccount`, `removeAccount`, `getToken`) e `common/accounts/index.ts` (`getAccounts()` junta preference + local e cacheia o `auth.test`). | Log em dev mostra 1 conta com `teamId` correto. | 1h |
| 3 | **Cliente por conta:** `getSlackClient(teamId)`; `client` passa como parâmetro em `api/{users,conversations,messages,data}.ts`; paginação em `while`; `getConversations` relança erro. | Rodar `Slack Sync` manual: mesmos números de conversas e usuários de antes (anotar antes do passo). | 1,5h |
| 4 | **Storage por workspace:** `conversations:T`, `users:T`, chaves compostas em follows/ignored/tags; remover acessos diretos a `LocalStorage` de `conversations-list.tsx`, `unread.tsx` e `sync.ts`; usar `MAX_TRACKED` no `toggleFollow` (item 4). | `grep -rn 'getItem<string>("conversations")' src` não acha nada. | 1h |
| 5 | **Migração** (`ensureMigrated`) chamada em todos os entry points. | Rodar a build atual (`main`), anotar contagens (conversas, follows, ignored, conversas com tag, 3 `lastUsed`), trocar para a branch, abrir `Slack Conversations` e conferir os mesmos valores. Rodar de novo e ver que nada muda (idempotência). | 1h |
| 6 | **Sync multi-conta** com `allSettled`, `status` por conta e helper `refreshUnreadCounts` em `common/unread.ts`. | Com 1 conta: sync igual ao de hoje. Com token inválido: HUD/log mostra erro e o cache não é apagado. | 1h |
| 7 | **Comando `Slack Workspaces`** (`src/workspaces.tsx` + entrada em `package.json`): list/add/edit/remove/re-validate; `token` passa a `required: false`; `EmptyView` "Add a workspace" nas listas. | Adicionar o 2º workspace com token válido (aparece com nome); token inválido mostra erro e não salva; remover limpa as chaves `*:T`. | 2h |
| 8 | **Lista unificada:** merge, accessory de workspace (só com 2+ contas), seção Workspace no dropdown, alias na busca, desempate estável, `open()` no lugar do AppleScript, deep link com `account.teamId`, `Open Unreads` por workspace. | Critérios A3–A6. | 1,5h |
| 9 | **Following** multi-conta: accessory, refresh, `Follow from Clipboard` com URL/ID ambíguo, updates imutáveis. | Critério A8. | 1h |
| 10 | **Show Messages** multi-conta: resolução da conta, `Account` em `flows`/`range`/`user-resolver`/`workspace`, `teamId` no quicklink, picker para ID ambíguo, chaves de cache de AI com `teamId`. | Critério A7. | 1,5h |
| 11 | **Docs:** README (setup de 2º workspace, distribuição do app Slack), CLAUDE.md (arquitetura e convenções novas; marcar itens 1, 2, 3, 4, 6 e 10 como resolvidos), CHANGELOG. | Revisão de leitura. | 0,5h |
| 12 | **QA manual** com os 2 workspaces reais, passando por toda a lista de critérios. | Checklist da seção 5 marcado. | 1h |

**Total estimado: cerca de 13h**, ou seja, 1,5 a 2 dias de trabalho. Com a opção B (slots nas Preferences) no lugar do passo 7, cai cerca de 1,5h.

---

## 5. Critérios de aceite

Upgrade e uma conta:
- **A1.** Atualizando de `main` com dados existentes, sem tocar em nada: o número de conversas, os follows, os ignored, as tags atribuídas e o `lastUsed` (ordem da lista) ficam idênticos aos de antes. Isso é checado com as contagens anotadas no passo 5.
- **A2.** Com só uma conta, a UI de todos os comandos fica visualmente igual à de hoje (sem accessory de workspace e sem seção Workspace no dropdown).

Multi-conta:
- **A3.** Depois de adicionar o 2º workspace e rodar o sync, `Slack Conversations` mostra itens dos dois. Cada item tem o rótulo do workspace.
- **A4.** Uma busca por um termo presente nos dois workspaces devolve resultados de ambos na mesma lista, ordenados por relevância.
- **A5.** `Enter` num item do workspace B abre o app Slack **no workspace B**, na conversa certa. O mesmo vale para o workspace A logo em seguida.
- **A6.** O filtro "Workspace: B" no dropdown mostra só itens de B. `Slack DMs` pré-filtra DMs e mostra DMs dos dois workspaces.
- **A7.** `Show Messages` com a URL de uma thread de B busca com o token de B. O quicklink `💬 N respostas` dentro dela reabre em B. Um ID puro que existe só em B funciona sem perguntar.
- **A8.** `Slack Following`: é possível seguir conversas de A e de B, e `Refresh` atualiza o unread das duas.

Gerenciamento e erros:
- **A9.** Um token inválido em `Add Workspace` mostra erro e nada é salvo. Um token de workspace já adicionado mostra o aviso "já adicionado".
- **A10.** Remover B tira os itens de B de todas as listas e apaga as chaves `conversations:B`, `users:B`, `account_token:B` e `B:*`. A fica intacto.
- **A11.** Com o token de B revogado, o sync continua atualizando A. `Slack Workspaces` mostra B com erro, e a lista mostra um toast de falha uma vez por sessão.
- **A12.** `npm run build` e `npm run lint` passam. Não há `getPreferenceValues` em top-level de módulo da camada de API.

---

## 6. Riscos

| Risco | Mitigação |
|---|---|
| O refactor do cliente toca em toda chamada de API e pode causar regressão silenciosa. | Fazer como passo isolado (3), sem mudança de UX, e comparar os números do sync antes e depois. |
| A migração pode corromper ou perder dados do usuário atual. | Idempotente, versão gravada no fim e chaves antigas preservadas como backup. Testar com dados reais (passo 5) antes de seguir. |
| Corrida entre o sync em background e a UI gravando a mesma chave. Esse problema já existe hoje e piora com N chaves. | Chaves separadas por workspace reduzem a superfície. Updates por chave composta em vez de regravar o objeto inteiro vindo do estado da UI. |
| Slack Connect e Enterprise Grid: mesmo ID de canal em duas contas; `context_team_id` diferente do workspace logado; em Grid um token pode listar conversas de vários workspaces da org. | Chave composta e deep link com `account.teamId`. A deduplicação entre contas fica fora do escopo. |
| Instalar o app Slack no 2º workspace pode exigir distribuição pública do app ou aprovação de admin. | Documentar as duas rotas (ativar distribution ou criar um app novo). É bloqueio externo, não de código. |
| O deep link não troca de workspace se o app desktop não estiver logado nele. | Documentar no README. Não tem como resolver pela extensão. |
| Token no LocalStorage, que não é Keychain. | O LocalStorage do Raycast é criptografado e isolado por extensão. Nunca logar token. A opção B continua disponível se isso for inaceitável. |
| Tamanho e performance do LocalStorage com dois workspaces grandes. | Uma chave por workspace. Merge em memória é barato para alguns milhares de itens. |

## 7. Fora do escopo

- Login via OAuth (PKCE do Raycast ou app próprio).
- Buscar **pessoas sem DM existente** (diretório completo de usuários). A lista hoje só mostra DMs que já existem em `conversations.list`. Dá para fazer depois com `slack://user?team=T&id=U`.
- Deduplicar a mesma pessoa ou o mesmo canal Slack Connect entre workspaces.
- Combinar filtros (workspace + tipo + tag ao mesmo tempo) no dropdown.
- Preferências por workspace (por exemplo, idioma diferente por conta).
- Os outros itens pendentes do CLAUDE.md que não são tocados aqui: 5 (PT/EN misturado), 7 (assimetria de `lastUsed` no Mark as Read), 8 (plugin UTC do dayjs) e 9 (`refreshKey` em `tags.tsx`).

---

## 8. Perguntas em aberto para o Gabriel

1. **Como adicionar o 2º workspace?**
   - (A) Comando `Slack Workspaces` com tokens no LocalStorage, que valida, aceita alias e remove limpando o cache. *(recomendado)*
   - (B) Slot extra `token2` nas Preferences, cerca de 1,5h a menos, sem UI nova, mas fixo e sem validação.

   *Recomendação: A. B só se você quiser o mínimo agora; a arquitetura deixa migrar depois.*

2. **Limite de conversas monitoradas para unread (hoje 25): global ou por workspace?**

   *Recomendação: global (25 no total), para manter o número de chamadas do sync de 10 min igual ao de hoje e porque a lista de "seguindo" é uma prioridade pessoal, não por workspace. Se o workspace secundário ficar sem cobertura, subimos para 25 + 10.*

3. **Itens duplicados entre workspaces** (canal Slack Connect compartilhado, DM com a mesma pessoa nos dois): mostrar os dois ou só um?

   *Recomendação: mostrar os dois, cada um com o rótulo do workspace, porque cada um abre num workspace diferente e esconder um deles perde informação. Deduplicar fica para depois, se incomodar.*
