# pessoal-service — RH/DP · Folha para DRE

Backend NestJS do módulo **Pessoal** da intranet. Importa o PDF da folha
(Relatório de Líquidos), mantém o cadastro de colaboradores com rateio por canal
e expõe a despesa com pessoal rateada para a DRE.

Segue o mesmo padrão do `entregas-ac-backend` (NestJS 11, Prisma, ValidationPipe
global, AllExceptionsFilter, auth JWT + APP_TOKEN legado, Swagger).

## Banco de dados

Reaproveita o SQL Server **`BI`** (DW, 192.168.1.146) — as tabelas já existem.
Prisma com `provider = "sqlserver"`, **somente introspecção** (`npm run db:pull`).

> ⚠️ **Nunca rodar `prisma migrate`.** Mudanças de estrutura são entregues como
> SQL manual para o time aplicar no servidor.

Tabelas usadas: `ImportacaoFolhaBruta`, `FolhaValoresMensais`,
`CadastroColaboradores`, `LogImportacao`. O rateio já existe pronto no DW:
view `vw_dre_base_despesa_com_pessoal` (materializada por
`sp_refresh_f_dre_base_despesa_com_pessoal` na fato `f_dre_base_despesa_com_pessoal`).

## Como rodar

```bash
cp .env.example .env      # preencha DATABASE_URL, JWT_SECRET e APP_TOKEN
npm install               # roda prisma generate no postinstall
npm run db:pull           # introspecta o banco BI (gera os models)
npm run dev               # desenvolvimento (porta 8000)
# ou
npm run build && npm start
```

A porta padrão é **8000** (convenção: todos os serviços escutam na 8000
internamente; o proxy reverso roteia por hostname). Swagger em `/docs` quando
`SWAGGER_ENABLED=true`.

### Variáveis de ambiente

| Variável | Descrição |
|---|---|
| `DATABASE_URL` | `sqlserver://192.168.1.146:1433;database=BI;user=BI_AC;password={SENHA};encrypt=true;trustServerCertificate=true` — a senha vai entre `{}` por conter `@`. |
| `JWT_SECRET` | **Deve ser o mesmo segredo com que a intranet (sistema-service) assina o `auth_token`.** Senão o token do login não valida aqui. |
| `APP_TOKEN` | Token estático legado (fallback de autenticação, sem identidade). |
| `LEGACY_APP_TOKEN_ENABLED` | `true` mantém o APP_TOKEN funcionando. |
| `JWT_EXPIRES_IN` | Validade do token (padrão `12h`). |
| `PORT` | 8000 |
| `PUBLIC_URL` | URL pública do serviço. |
| `PASTA_UPLOAD` | Pasta temporária dos PDFs da folha (`arquivos/entrada`). |
| `CORS_ORIGIN` | Origens permitidas, separadas por vírgula. |
| `RUNNER_URL` | Escala: URL do runner do assistente WhatsApp (.146), sem barra no fim. Sem ela (ou sem o token) o envio responde 400 `RUNNER_NAO_CONFIGURADO` e a agenda pula. |
| `IA_RUNNER_TOKEN` | Escala: a mesma `IA_RUNNER_TOKEN` do runner, enviada no cabeçalho `x-ia-token`. |
| `ESCALA_RESUMO_USUARIO_ID` | Escala: `usuario_id` da intranet de quem recebe o resumo de cada passada. |
| `ESCALA_TESTE_TELEFONE` | Escala: telefone (só dígitos, com 55) que recebe tudo no modo teste; vazio = teste recusado (400 `TESTE_SEM_TELEFONE`). |
| `ESCALA_PAUSA_MIN_MS` / `ESCALA_PAUSA_MAX_MS` | Escala: pausa aleatória entre duas mensagens (padrão 5000 a 10000). |
| `ESCALA_AVISO_ATIVO` | Escala: `true` liga a agenda do sábado; qualquer outro valor = só envio manual. |
| `ESCALA_LIDER_ATIVO` | Escala: `true` liga a agenda do aviso diário ao líder (7h00 a 7h50, segunda a sábado); qualquer outro valor = só envio manual. |
| `AVISOS_SERVICE_URL` | avisos-service (avisos `pessoal.escala.envio_falhou` e `pessoal.escala.lider_falhou`); vazio = o serviço sobe e não emite. |
| `AVISOS_APP_TOKEN` | Token do avisos-service, se ele exigir. |
| `AVISOS_DRY_RUN` | `1` = os avisos só vão para o log. |

## Endpoints

| Método | Rota | Descrição |
|---|---|---|
| GET | `/health` | Saúde + conexão com o banco (público) |
| GET | `/colaboradores` | Lista (filtros: `ativo`, `vigentes`, `semAlocacao`, `busca`) |
| GET | `/colaboradores/:id` | Detalhe. Lista e detalhe trazem `origem_manual`: `true` = cadastrado pelo RH e ainda não confirmado pela folha |
| POST | `/colaboradores` | Cadastra antes da folha (`origem_manual = true`): `nome`, `matricula` e `cpf` obrigatórios; `whatsapp` e `nome_aviso` opcionais; com `equipe_id` (mais `funcao` e `movel`) inclui na escala na mesma transação. 400 `CPF_INVALIDO`; 409 `MATRICULA_JA_CADASTRADA`, `CPF_JA_CADASTRADO` ou `PESSOA_JA_NA_ESCALA`; 404 `EQUIPE_NAO_ENCONTRADA` |
| GET | `/colaboradores/pendencias/sem-alocacao` | Vigentes sem tipo de alocação |
| PATCH | `/colaboradores/:id` | Atualiza alocação e percentuais (valida soma=100% se `RATEIO_FIXO`); também `whatsapp` (só dígitos; 10/11 dígitos ganham o 55; inválido → 400 `WHATSAPP_INVALIDO`; vazio limpa) e `nome_aviso` (até 60; vazio → primeiro nome). `nome`, `matricula` e `cpf` só com `origem_manual = true` (senão 400 `CADASTRO_CONFIRMADO`); a mudança de nome ou matrícula vai junto para a escala (409 `CHAVE_ESCALA_EM_USO` se lá já existe outra pessoa com a mesma matrícula e nome). Se matrícula e CPF corrigidos são os de uma linha já criada pela folha, as duas viram uma: o cadastro manual recebe os dados da folha e perde o selo, e a outra linha fica inativa. `ativo = true` em cadastro inativo também confere matrícula e CPF repetidos (409) |
| GET | `/escala/avisos/previa?semana=AAAA-MM-DD` | O que cada pessoa receberia na semana (tipo, texto ou motivo, cadastro e WhatsApp); não envia nem grava |
| POST | `/escala/avisos/enviar` | `{semana, teste?}` → 202; dispara a passada completa em segundo plano (409 se já há uma em curso) |
| GET | `/escala/avisos?semana=AAAA-MM-DD` | Linhas gravadas em `EscalaAviso` na semana (status de cada pessoa) |
| GET | `/escala/lideres/previa?data=AAAA-MM-DD` | Por equipe móvel: se envia, motivo, líderes e o texto de cada um; não envia nem grava |
| POST | `/escala/lideres/enviar` | `{data, teste?}` → 202; dispara a passada completa do aviso ao líder em segundo plano (409 se já há uma passada da escala em curso) |
| GET | `/escala/grade?mes=AAAA-MM` | Grade do mês: equipes, líderes, pessoas ativas e o código de cada dia sem trabalho |
| PUT | `/escala/dias` | `{matricula, nome, de, ate, codigo, motivo?}` → altera o período, grava em `EscalaLog` e devolve as semanas já avisadas |
| GET | `/escala/log?de=&ate=&pessoa=&pagina=` | Histórico das alterações (50 por página, mais nova primeiro) |
| GET | `/escala/equipes` | Equipes com líderes e pessoas, inclusive inativas |
| PUT | `/escala/equipes/:id/lideres` | `{lideres: [{matricula, nome}]}` → troca os líderes da equipe |
| POST / PATCH | `/escala/pessoas` | Inclui / altera pessoa da escala (equipe, função, móvel, ativo) |
| GET | `/colaboradores/:id/aviso-escala?semana=` | Prévia do aviso de sábado de uma pessoa |
| POST | `/colaboradores/:id/aviso-escala` | `{semana}` → envia o aviso de uma pessoa e grava em `EscalaAviso` |
| POST | `/importacao/processar-arquivos` | Upload de PDF(s) → processa em background |
| GET | `/importacao/status/:jobId` | Progresso do job; `avisos` traz os casos da sincronização para o RH conferir (lista vazia = nenhum) |
| GET | `/importacao/logs` | Histórico (`LogImportacao`) |
| GET | `/rateio` | Despesa com pessoal por canal/competência (filtros `ano`, `mes`, `canal`) |
| POST | `/rateio/atualizar` | Recalcula o rateio (`EXEC sp_refresh_...`) |
| GET/POST | `/comissoes/periodos` | Lista / abre competências (datas 26 → 25) |
| POST | `/comissoes/periodos/:id/calcular` | Lê o Firebird (OPENQUERY) e calcula em background |
| GET | `/comissoes/jobs/:jobId` | Progresso do cálculo |
| GET | `/comissoes/periodos/:id/resultado` | Dinâmica (vendedores + técnicos) |
| GET | `/comissoes/periodos/:id/relatorio/{vendas\|servicos}/:rep` | Relatório sintético p/ assinatura |
| GET/PATCH | `/comissoes/periodos/:id/parametros[/:rep]` | Abatimento (+ motivo), férias, %bônus por rep |
| POST | `/comissoes/periodos/:id/ponto/processar` | Upload dos PDFs do CARTÃO PONTO (Sécullum) → preview dos dias de falta/dispensa |
| GET/PUT | `/comissoes/periodos/:id/ponto` | Lista / confirma os dias por vendedor (PUT grava e recalcula) |
| DELETE | `/comissoes/periodos/:id/ponto/:rep` | Remove as exclusões de um vendedor e recalcula |
| GET/PATCH | `/comissoes/representantes[/:rep]` | Cadastro (especial/local_venda/papel) |
| POST | `/comissoes/representantes/sincronizar` | Sincroniza nome/comissiona/inativo do Firebird |
| GET | `/comissoes/{faixas\|tipos-produto}` | Configuração (TABELA % e PRO→TIPO) |

## Módulo Comissões

Converte a planilha "COMISSÕES - MM-AAAA.xlsx". O movimento (vendas de varejo,
serviços de montagem e OS externas) é lido do **Firebird** (ERP Celta) através do
**linked server `CONSULTA`** do próprio SQL Server BI, via `OPENQUERY` — o backend
não conecta direto no Firebird. As fórmulas (rateio de desconto, líquido,
classificação por TIPO, faixas de %, média de férias do vendedor, 1,75% + bônus do
técnico, 0,65% do supervisor) estão em `src/comissoes/calculo-engine.ts` e foram
**validadas à vírgula** contra a planilha de 05/2026 (ver `validacao/`).

### Passos para colocar no ar (uma vez)

```sql
-- 1) No SQL Server BI, aplicar manualmente (nesta ordem):
--    sql/01_comissoes_schema.sql      (tabelas + seeds de faixas/PRO→TIPO)
--    sql/02_comissoes_seed_representantes.sql   (cadastro inicial da BASE)
```

```bash
# 2) Atualizar o cliente Prisma se for usar os models (opcional — o módulo usa SQL cru):
npm run db:pull && npm run db:generate
```

3. `POST /comissoes/representantes/sincronizar` — traz nome/comissiona/inativo do
   Firebird (preserva as colunas manuais `especial`/`local_venda`/`papel`).
4. Marcar o **supervisor** (BRUNO) com `papel = SUPERVISOR` no cadastro.
5. `POST /comissoes/periodos {ano, mes}` → `POST /comissoes/periodos/:id/calcular`.

> ⚠️ O login do backend (BI_AC) precisa de permissão para executar `OPENQUERY`
> no linked server `CONSULTA`. Se faltar, o cálculo falha ao ler o Firebird.

### Regras de inclusão (decididas com o usuário)

- **Quem entra:** representante com `papel` (VENDEDOR/TECNICO/SUPERVISOR), não
  inativo e com movimento no período. **Não** se filtra por `calcula_comissao`
  (montadores são `N` no ERP e mesmo assim recebem).
- **Escopo de vendedor = varejo (BALCÃO).** Atacado fica fora por padrão
  (`papel` nulo); habilite caso a caso no cadastro.
- Vendedores sem venda real (ou só devolução) aparecem para revisão; remova o
  `papel` de quem não é vendedor de fato para tirá-lo do cálculo.

### Cartão ponto (Sécullum) — vendas de dias de falta/dispensa fora da base

O RH importa o PDF "CARTÃO PONTO" do Secullum Ponto pela aba **Cartão ponto**
da tela de comissões. Regras (decididas com o usuário):

- Nos dias marcados **FALTA** ou **DISPENSA** o vendedor não estava na loja:
  as **VENDAS e a MÃO DE OBRA** desses dias saem da base de comissão.
- As **DEVOLUÇÕES continuam contando** (seguem abatendo a base), mesmo nos
  dias excluídos. Frete/impostos/pintura não mudam (já não comissionavam).
- O item excluído fica carimbado no `ComissaoMovimento`
  (`excluido_ponto`/`excluido_motivo`) e sai **discriminado no demonstrativo
  de assinatura**, com o motivo e a lista dos dias.
- Fluxo: upload → o backend lê o PDF (`extrator-ponto.ts`, que detecta a
  página rotacionada 90° do Sécullum e separa batidas de totalizadores pela
  coluna NORMAIS) → preview na tela com o vendedor sugerido por nome → o RH
  confere/ajusta e confirma → grava `ComissaoPontoDia` e **recalcula na hora**
  (reusa o movimento em cache).
- Dia com marcação E batida (abono parcial) volta como `parcial` e vem
  **desmarcado** no preview — a decisão é do RH.
- Aplica-se só ao **varejo** (papel VENDEDOR); atacado e técnicos ficam fora.

Esquema: aplicar manualmente `sql/05_comissoes_ponto.sql` (cria
`ComissaoPontoDia` e adiciona as colunas de exclusão em `ComissaoMovimento` e
`ComissaoResultadoVendedor`).

### Escada do mix 1 (vendedores e supervisor do atacado)

Desde o mês comissional set/26 (plano de precificação do atacado; estendido ao
supervisor em 28/10/2026), a participação do mix 1 na venda do mês define um
multiplicador sobre o % **base** da faixa A/B/C/D do mix 1:
`< 22% ×1,00 · ≥ 22% ×1,25 · ≥ 26% ×1,50 · ≥ 30% ×2,00`. Parâmetros em
`dbo.ComissaoAtacadoEscadaMix1` (`sql/07_comissoes_escada_mix1.sql`, aplicar
manual; também adiciona `mult_mix1` nos snapshots). Vendedor: base = linhas
`atingiu_meta = 0` de `ComissaoAtacadoFaixaMix1`. Supervisor: base própria
(A 1,00 / B 0,86 / C 0,71 / D 0,57 %), participação do canal inteiro; mix 2/3
segue 0,55% fixo. Sem degrau vigente no fim do período (meses antigos, ou tabela
ainda não aplicada) a engine usa a regra anterior: `meta_mix1` (30%) troca para a
tabela "atingiu". A trava `venda_min_vs_media3m` é lida mas não aplicada (1,0)
até aprovação da diretoria. Testes: `npm test` (`src/comissoes/escada-mix1.spec.ts`
roda sobre o `dist/`, por isso o `pretest` faz o build).

### Férias (todos os papéis)

Férias são uma **janela de datas por representante** em `dbo.ComissaoFerias`
(`sql/08_comissoes_ferias.sql`), independente do período de comissões. Ao calcular
um mês comissional (26 a 25), o serviço lê as janelas que o cruzam e recorta aos
dias dele: vendedor (varejo e atacado) recebe `dias_ferias` para a **média de
férias**; supervisor recebe a janela recortada e o movimento desses dias sai da
base. Uma janela que atravessa a virada do mês vale nos dois meses sem redigitar.
Na tela, "Férias?" + Início + Fim em todos os blocos; a coluna "Dias no mês" é só
exibição. Salvar os parâmetros de um período troca as férias do rep que cruzam
aquele período pela janela informada (desmarcar apaga). Sem a tabela aplicada, o
serviço avisa no log e usa as férias da linha do período (`ComissaoParametroManual`),
que continua recebendo o que a tela manda; `dias_ferias` digitado só vale como
legado em período antigo sem janela na tabela.

### Abatimento

Todo bloco aceita abatimento manual por período (`ComissaoParametroManual`), com
**motivo** obrigatório na tela — o motivo é carimbado no snapshot e sai impresso
no demonstrativo de assinatura. Mecânica por papel:

- **Vendedor (varejo)** e **técnico**: reduz a base antes do %.
- **Gerente de serviços** (`papel = SUPERVISOR`): reduz a base do serviço antes
  dos 0,65%.
- **Vendedor** e **supervisor do atacado**: reduz a base do canal e escala a
  comissão proporcionalmente (`fator = base_real / total_vendido`); não altera a
  participação do mix 1 usada na meta.

## Escala: aviso semanal da folga

No sábado, cada colaborador de folga móvel recebe pelo WhatsApp o dia da folga da
semana seguinte. O envio passa pelo runner do assistente (`POST /colaborador/enviar`);
o resumo de cada passada vai pelo `POST /pessoal/enviar` do mesmo runner. Código em
`src/escala/` (regras puras em `aviso-regras.ts`, orquestração em `passada.ts`,
banco/runner/agenda em `escala-aviso.service.ts`). SQL cru, sem model no Prisma.
A mesma pasta tem a tela de escala da intranet (`escala-tela.controller.ts`,
`escala-tela.service.ts`, `alteracao.ts`) e o aviso diário ao líder
(`passada-lider.ts`, `escala-lider.service.ts`).

### Tabelas (`sql/09_escala_aviso.sql` e `sql/12_escala_tela.sql`)

| Tabela | O que guarda |
|---|---|
| `CadastroColaboradores` | Colunas novas `whatsapp varchar(20)` (só dígitos, com 55) e `nome_aviso varchar(60)`. A sincronização da folha copia as duas quando a linha muda de departamento. |
| `EscalaDia` | Uma linha por pessoa e dia **sem trabalho**: `matricula`, `nome`, `data`, `codigo` (`F` folga, `FE` férias, `A` atestado, `D` domingo, `X` empresa fechada), `movel` (folga muda de dia), `pela_tela` (`sql/12`: 1 = gravada pela tela, 0 = carga da escala). Dia de trabalho não tem linha. Chave matrícula + nome + data. O `sql/12` recria a CHECK como `CK_EscalaDia_codigo` aceitando `A`. |
| `EscalaAviso` | Uma linha por pessoa e semana (`semana` = segunda-feira): `tipo`, `status`, `detalhe`, `texto`, `tentativas`, `criado_em`, `enviado_em`. Índice único matrícula + nome + semana: a mesma semana não sai duas vezes. |
| `EscalaEquipe` (`sql/12`) | Equipes da escala: `id`, `nome` (único), `ordem`, `movel` (equipe de folga móvel; só essas recebem o aviso ao líder). |
| `EscalaPessoa` (`sql/12`) | Uma linha por pessoa da escala (chave matrícula + nome): `equipe_id`, `funcao`, `movel`, `ordem`, `ativo`. O aviso de sábado lê `movel` daqui (cai no `movel` de `EscalaDia` se a pessoa não estiver na tabela) e ignora quem tem `ativo = 0`. |
| `EscalaEquipeLider` (`sql/12`) | Líderes de cada equipe: `equipe_id`, `matricula`, `nome`. Equipe pode ter mais de um líder ou nenhum. |
| `EscalaLog` (`sql/12`) | Uma linha por dia alterado na tela: `matricula`, `nome`, `data`, `de`, `para` (nulo = trabalho), `motivo`, `usuario_id`, `usuario_nome`, `lote` (mesmo valor para os dias de uma alteração), `criado_em`. |
| `EscalaAvisoLider` (`sql/12`) | Uma linha por equipe, dia e líder: `status`, `detalhe`, `texto`, `tentativas`, `criado_em`, `enviado_em`. Índice único equipe + data + líder: o mesmo dia não sai duas vezes ao mesmo líder. |

Escala e cadastro se ligam por matrícula + nome (maiúsculas, sem espaço nas
pontas), com a linha vigente e ativa do cadastro.

**`tipo`:** `sabado_fechado` (sábado com `X`: todos recebem, móvel e fixa, folga no
sábado), `folga`, `folgas`, `retorno_ferias`, `inicio_ferias` (enviam); `ferias`
(segunda a sábado só com `FE`/`X`), `atestado` (segunda a sábado só com `A`/`FE`/`X`,
com algum `A`) e `sem_folga` (erro de escala) gravam sem enviar; `folga_fixa` não
envia nem grava. Semana com `A` só em parte dos dias segue as regras de folga.

**`status`:** `pendente` (gravado antes de enviar; também quando o runner responde 504, o WhatsApp
não confirmou e a mensagem pode ter saído: não reenvia), `enviado`, `sem_telefone` (sem
cadastro vigente ou sem `whatsapp`), `sem_whatsapp` (runner respondeu 422: número sem
conta), `erro` (conexão, tempo esgotado, 5xx: tenta de novo), `erro_definitivo`
(runner respondeu 400), `ferias`, `atestado`, `sem_folga`. O resumo conta à parte
"N de atestado".

### Passadas e horários (sábado, fuso America/Cuiaba)

| Horário | Passada | Trata |
|---|---|---|
| 08:00 | completa | Quem ainda não tem linha, e quem está em `erro`, `sem_telefone` ou `sem_whatsapp` |
| 08:10 a 11:50, de 10 em 10 min | repetição | `erro` e quem ainda não tem linha (e reenvia o resumo que não foi entregue) |
| 12:00 | repetição, última | Igual; se sobrou `erro`/`pendente` ou o resumo não saiu, emite o aviso de falha. Se outra passada ainda estiver rodando, a última roda assim que ela terminar |

A semana alvo é a segunda-feira seguinte. Só roda com `ESCALA_AVISO_ATIVO=true`; o
envio manual (`POST /escala/avisos/enviar`) roda sempre a passada completa. Uma
mensagem por vez, com pausa aleatória entre `ESCALA_PAUSA_MIN_MS` e
`ESCALA_PAUSA_MAX_MS`. Depois de 3 falhas seguidas do runner (erro ou 504), o resto da passada não
chama o runner e fica em `erro` para a repetição seguinte. As rotas `/escala/avisos*`
e `/escala/lideres*` não passam pelo proxy da intranet: só chamada direta ao serviço,
com o `APP_TOKEN`; as demais rotas `/escala/*` são as da tela e passam pelo proxy. O
aviso de sábado e o aviso ao líder dividem uma trava única no processo: enquanto uma
passada de qualquer das duas roda, o envio manual responde 409 `PASSADA_EM_ANDAMENTO` e
a passada agendada é pulada (a última de cada aviso, 12h no sábado e 7h50 no do líder,
fica adiada e roda quando a trava solta). Sem nenhuma linha da carga em `EscalaDia` na
semana (`pela_tela = 0`; o que foi lançado pela tela não conta), ninguém recebe e o
resumo avisa "Escala da semana de dd/mm/aaaa não está carregada".

**Resumo:** ao fim de cada passada que tratou alguém, para
`ESCALA_RESUMO_USUARIO_ID`: `Escala da semana de 14/12: 29 enviados, 1 de férias. Não
receberam: Fulano (sem WhatsApp cadastrado), ...`. Se não for entregue, a próxima
passada reenvia.

**Aviso `pessoal.escala.envio_falhou`** (avisos-service, sino, alvo
`/pessoal/colaboradores`, com os nomes de quem não recebeu): emitido na passada das
12h. A regra **nasce desligada**; ligar em `/avisos/config` da intranet.

**Teste** (`teste: true`): tudo vai para `ESCALA_TESTE_TELEFONE`, cada mensagem com a
linha `[teste · para NOME]`; nada é gravado em `EscalaAviso` e a resposta automática
não é registrada. Quem ainda não tem WhatsApp no cadastro também sai no teste, com
`[teste · para NOME · sem WhatsApp cadastrado]`. O resumo do teste é cortado em 1.000
caracteres (limite da rota do runner).

**Só para alguns** (`nomes: ["MANOEL CARLOS", "JHAYMES"]`): a passada trata apenas essas
pessoas. Cada item é um pedaço do nome (sem diferenciar maiúscula nem acento) e precisa
bater em exatamente uma pessoa da escala da semana; se algum não bater, ou bater em mais
de uma, o pedido é recusado (400 `NOMES_INVALIDOS`, com a lista) e nada é enviado. Vale
com ou sem `teste`. Sem `teste` é envio de verdade: a mensagem vai ao WhatsApp da pessoa
e fica gravada, então ela não recebe de novo na passada do sábado da mesma semana.

**Envio atrasado:** quando a semana pedida já começou (envio manual de segunda em diante),
o texto troca "semana que vem" por "esta semana".

**Envio individual pela tela:** em Pessoal › Colaboradores, o botão **Escala** de cada linha
abre a mensagem que a pessoa vai receber (esta semana ou a que vem) e só envia no clique.
Rotas: `GET /colaboradores/:id/aviso-escala?semana=` (prévia, não grava) e
`POST /colaboradores/:id/aviso-escala` com `{ "semana": "AAAA-MM-DD" }` (envia e grava em
`EscalaAviso`). Pela intranet o POST exige Editar em `/pessoal/colaboradores`. Manda mesmo
para quem já recebeu na semana; gravado como enviado, a passada do sábado não repete.
Pela tela de escala (reaviso depois de alterar uma semana já avisada) o proxy aceita
também Editar em `/pessoal/escala`.

### Tela de escala (Pessoal › Escala)

Rotas `GET /escala/grade`, `PUT /escala/dias`, `GET /escala/log`, `GET /escala/equipes`,
`PUT /escala/equipes/:id/lideres`, `POST /escala/pessoas` e `PATCH /escala/pessoas`
(contrato na lista de Endpoints e no Swagger). Passam pelo proxy da intranet.

- **Identidade:** toda gravação (`PUT /escala/dias`, `PUT /escala/equipes/:id/lideres`,
  `POST`/`PATCH /escala/pessoas`) exige os cabeçalhos `x-usuario-id` (id da sessão) e
  `x-usuario-nome` (nome com `encodeURIComponent`, cortado em 120 caracteres), que o
  proxy manda. Faltando um, ou nome mal codificado: 400 `USUARIO_NAO_INFORMADO`.
- **Alterar dias** (`PUT /escala/dias`): código `""` (trabalho), `F`, `FE`, `A` ou `X`,
  período de até 62 dias, motivo opcional de até 300 caracteres (a tela só manda na troca de folga; sem motivo o histórico grava vazio). Trabalho no domingo vira `D`.
  Pessoa fora de `EscalaPessoa` ativa: 404 `PESSOA_FORA_DA_ESCALA`; período ou código
  inválido: 400 `ALTERACAO_INVALIDA`. Grava `EscalaDia` e `EscalaLog` na mesma transação
  e devolve `semanas_avisadas` (semanas do período com aviso de sábado já enviado), para
  a tela oferecer o reaviso. Nada mudou: `lote` nulo e nada gravado.
- **Equipes, líderes e pessoas:** líder e pessoa nova precisam estar no cadastro vigente
  e ativo (400 `FORA_DO_CADASTRO_VIGENTE`); equipe inexistente: 404
  `EQUIPE_NAO_ENCONTRADA`; pessoa já na escala: 409 `PESSOA_JA_NA_ESCALA`. Essas
  gravações não entram em `EscalaLog`; desativar a pessoa (`ativo = false`) tira ela da
  grade e dos avisos sem apagar `EscalaDia`.

### Aviso diário ao líder

De segunda a sábado, cada líder de equipe de folga móvel recebe pelo WhatsApp quem da
equipe está de folga (`F`), férias (`FE`) ou atestado (`A`) no dia. Uma mensagem por
líder; equipe com `X` no dia ou sem ninguém ausente não recebe. Envio, status (os mesmos
do aviso de sábado), pausa, 3 falhas seguidas e teste (`[teste · para NOME]`, nada
gravado) funcionam como no sábado; o resultado fica em `EscalaAvisoLider`.

| Horário (America/Cuiaba, segunda a sábado) | Passada | Trata |
|---|---|---|
| 07:00 | completa | Quem não tem linha no dia, e quem está em `erro`, `sem_telefone` ou `sem_whatsapp` |
| 07:10 a 07:40, de 10 em 10 min | repetição | `erro` e quem não tem linha |
| 07:50 | repetição, última | Igual; emite o aviso de falha |

Só roda com `ESCALA_LIDER_ATIVO=true`; o envio manual (`POST /escala/lideres/enviar`
com `{ "data": "AAAA-MM-DD" }`, `teste` opcional) roda a passada completa. Prévia em
`GET /escala/lideres/previa?data=`. Passada agendada que encontra a trava presa é pulada;
a última (7h50) fica adiada e roda quando a trava solta.

**Aviso `pessoal.escala.lider_falhou`** (avisos-service, sino, alvo `/pessoal/escala`):
emitido na passada das 7h50 com cada líder que ficou sem o aviso, cada equipe móvel com
ausência e sem líder, ou "escala não carregada" quando a semana do dia não tem
`EscalaDia`. A regra **nasce desligada**; ligar em `/avisos/config` da intranet.

### Roteiro do primeiro envio

1. **Antes de publicar o serviço**, aplicar à mão no SQL Server BI
   `sql/09_escala_aviso.sql`. O Prisma passa a ler `whatsapp` e `nome_aviso`; sem as
   colunas, a lista de colaboradores quebra.
2. Publicar o runner do assistente na .146 (rota `POST /colaborador/enviar`).
3. Publicar o pessoal-service com `RUNNER_URL`, `IA_RUNNER_TOKEN`,
   `ESCALA_RESUMO_USUARIO_ID`, `ESCALA_TESTE_TELEFONE`, `AVISOS_SERVICE_URL` (e
   `AVISOS_APP_TOKEN` se preciso), **sem** `ESCALA_AVISO_ATIVO`.
4. Aplicar a carga `sql/10_escala_carga_dez_jan.sql` (14/12/2026 a 31/01/2027) e
   preencher os WhatsApp em **Pessoal › Colaboradores**.
5. `GET /escala/avisos/previa?semana=2026-12-14`: conferir tipo e texto de cada pessoa
   e quem está sem WhatsApp. Medir o tempo da resposta (a consulta lê uma semana pelo
   índice `IX_EscalaDia_data`; deve ficar bem abaixo de 2 s).
6. `POST /escala/avisos/enviar` com `{ "semana": "2026-12-14", "teste": true }`:
   conferir as mensagens e o resumo no telefone de teste.
7. Ligar `ESCALA_AVISO_ATIVO=true` no serviço e a regra `pessoal.escala.envio_falhou`
   em `/avisos/config`.
8. **Reenviar à mão depois de corrigir um telefone:** corrigir o WhatsApp na tela e
   chamar `POST /escala/avisos/enviar` com `{ "semana": "AAAA-MM-DD" }` (sem `teste`).
   A passada completa só manda para quem está em `erro`, `sem_telefone` ou
   `sem_whatsapp`; quem já recebeu não recebe de novo. `erro_definitivo` e `pendente`
   não são reenviados: conferir o `detalhe` em `GET /escala/avisos?semana=` e, se for
   o caso, apagar a linha da pessoa em `EscalaAviso` (SQL manual) antes de disparar.

### Ordem de aplicação da tela e do aviso ao líder

1. Aplicar à mão no SQL Server BI `sql/12_escala_tela.sql` **antes** de publicar o
   serviço: o aviso de sábado passa a ler `EscalaPessoa`, e sem as tabelas a passada e a
   tela quebram.
2. Publicar o pessoal-service, **sem** `ESCALA_LIDER_ATIVO`.
3. Aplicar a carga de equipes e pessoas `sql/13_escala_equipes_carga.sql` no SQL Server
   BI (sem ela a tela abre vazia) e `sql/2026-12-14_escala_permissao.sql` no Postgres da
   intranet (sem ele o proxy responde 403 até na leitura). Só então publicar o front.
   As cargas de dias (`sql/10` e as dos meses seguintes) só gravam em período vazio:
   depois de carregada, a escala muda pela tela. `sql/14_escala_acerto_ferias_dez.sql` é um
   acerto avulso (férias lançadas na planilha depois da carga); não depende do `sql/12` e
   entra antes do aviso de sábado 19/12/2026.
4. Preencher os líderes na tela; conferir `GET /escala/lideres/previa?data=` e um
   `POST /escala/lideres/enviar` com `"teste": true`.
5. Ligar `ESCALA_LIDER_ATIVO=true` e a regra `pessoal.escala.lider_falhou` em
   `/avisos/config`.

## Comportamento da importação (igual ao sistema Python anterior)

- Idempotente por **(competência + arquivo)**: reimportar um PDF remove e
  regrava as linhas daquele arquivo, sem duplicar.
- A sincronização do cadastro roda por **competência inteira** — reimportar um
  arquivo re-sincroniza todos os colaboradores daquela competência (cria os que
  faltam e versiona por mudança de departamento via `vigencia_final`).
- Cadastro manual (`origem_manual = 1`) é confirmado pela linha da folha com a
  mesma matrícula ou, sem ela, o mesmo CPF: o mesmo registro recebe os dados da
  folha e `origem_manual` volta a 0, sem criar outro; `vigencia_inicial` recua até
  a competência da folha quando o cadastro foi feito depois. CPF divergente, linha
  repetida ou chave já usada na escala não confirmam: viram aviso no job e em
  `LogImportacao.mensagem` (cortada em 2.000 caracteres).

**Antes de publicar o serviço**, aplicar à mão no SQL Server BI
`sql/2026-12-30_colaborador_origem_manual.sql`. O Prisma lê `origem_manual`; sem a
coluna, a lista de colaboradores e a importação da folha quebram.

## Integração com o frontend (cotacao-frontend)

O módulo **Pessoal** foi adicionado ao `cotacao-frontend`:

- Menu lateral em `app/(private)/layout.tsx` (seção **Pessoal**, submenus
  Folha para DRE / Colaboradores / Rateio / Escala).
- Telas em `app/(private)/pessoal/{folha-dre,colaboradores,rateio,escala}`.
- Cliente de API em `lib/pessoal/` e proxy server-side em
  `app/api/proxy/pessoal/[...path]` (lê o cookie `auth_token` e repassa ao
  backend com `Authorization: Bearer`). O proxy responde 404 para
  `/escala/avisos*` e `/escala/lideres*`; nas demais `/escala/*` a leitura
  exige Visualizar e a gravação exige Editar em `/pessoal/escala`, e a gravação leva
  `x-usuario-id` e `x-usuario-nome`.
- Acesso à tela `/pessoal/escala`: `sql/2026-12-14_escala_permissao.sql`
  (Postgres da intranet) dá a tela a quem já tem `/pessoal/colaboradores`,
  com as mesmas marcações de Visualizar/Editar/Criar.
- `NEXT_PUBLIC_PESSOAL_SERVICE_BASE` no `.env` do frontend aponta para o host
  do serviço (ex: `http://pessoal-service.acacessorios.local`).

### Liberação de acesso (já incluída na tela de Usuários)

O módulo **Pessoal** foi adicionado ao catálogo de permissões em
`app/(private)/usuario/page.tsx` (`PERMISSOES_SETORES`): aparece no modal de
permissões com as telas `/pessoal`, `/pessoal/folha-dre`,
`/pessoal/colaboradores`, `/pessoal/rateio`, `/pessoal/escala`. Foram criados os perfis **RH** e
**DP** (e a Pessoal também consta no perfil **Admin**). O sistema de permissões
é data-driven — o admin marca Visualizar/Editar nas telas e o sistema-service
grava via `POST/PUT /permissoes/:userId?modulo=Pessoal&tela=...`. Ao logar, o
`/api/auth/me` devolve essas permissões e o menu Pessoal aparece. **Nenhuma
mudança no backend sistema-service é necessária.**

### ⚠️ Ponto que ainda depende do ambiente

1. **`JWT_SECRET` compartilhado.** O proxy repassa o `auth_token` da intranet;
   o rhdp-service o valida com `JWT_SECRET`. Esse segredo precisa ser o mesmo
   usado pelo login da intranet para assinar o token. (No `.env` atual foi
   copiado do `entregas-ac-backend`; confirme que bate com o sistema-service.)

