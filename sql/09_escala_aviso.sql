/* =============================================================================
   MÓDULO ESCALA — Aviso semanal da folga pelo WhatsApp
   -----------------------------------------------------------------------------
   dbo.CadastroColaboradores (colunas novas)
     - whatsapp   : só dígitos, com 55 na frente (o serviço normaliza ao gravar).
     - nome_aviso : como a pessoa é chamada no aviso; vazio = primeiro nome.

   dbo.EscalaDia — um dia de escala por pessoa. Dia de trabalho NÃO tem linha.
     codigo: F = folga, FE = férias, D = domingo, X = loja fechada (feriado ou
             sábado fechado).
     movel : 1 = folga móvel (recebe o aviso da semana); 0 = folga fixa.

   dbo.EscalaAviso — uma linha por pessoa e semana (semana = a segunda-feira).
     O índice único (matricula, nome, semana) impede aviso em dobro.
     tipo  : sabado_fechado, folga, folgas, retorno_ferias, inicio_ferias,
             ferias, sem_folga.
     status: pendente, enviado, sem_telefone, sem_whatsapp, erro (tenta de novo),
             erro_definitivo (400 do runner), ferias, sem_folga.

   Chave de ligação escala × cadastro: matricula + nome em MAIÚSCULAS, sem espaço
   nas pontas (UPPER(LTRIM(RTRIM(nome)))), contra a linha vigente do cadastro
   (vigencia_final IS NULL AND ativo = 1).

   ⚠️ Aplicar MANUALMENTE no SQL Server BI. Idempotente: pode rodar de novo.
   ORDEM: antes de publicar o pessoal-service desta entrega (o serviço passa a
   ler whatsapp e nome_aviso do cadastro) e antes da carga
   sql/10_escala_carga_dez_jan.sql.
   ============================================================================= */

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.CadastroColaboradores', 'whatsapp') IS NULL
    ALTER TABLE dbo.CadastroColaboradores ADD whatsapp VARCHAR(20) NULL;
GO

IF COL_LENGTH('dbo.CadastroColaboradores', 'nome_aviso') IS NULL
    ALTER TABLE dbo.CadastroColaboradores ADD nome_aviso VARCHAR(60) NULL;
GO

/* ponytail: EscalaDia é plana (uma linha por pessoa e dia, sem cabeçalho de
   escala nem versão); a tela de escala de janeiro redesenha o modelo. */
IF OBJECT_ID('dbo.EscalaDia', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaDia (
        matricula VARCHAR(20)  NOT NULL,
        nome      VARCHAR(200) NOT NULL,
        data      DATE         NOT NULL,
        codigo    VARCHAR(2)   NOT NULL
            CONSTRAINT CK_EscalaDia_codigo CHECK (codigo IN ('F', 'FE', 'D', 'X')),
        movel     BIT          NOT NULL,
        CONSTRAINT PK_EscalaDia PRIMARY KEY (matricula, nome, data)
    );
    CREATE INDEX IX_EscalaDia_data ON dbo.EscalaDia (data) INCLUDE (codigo, movel);
END
GO

IF OBJECT_ID('dbo.EscalaAviso', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaAviso (
        id         INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EscalaAviso PRIMARY KEY,
        matricula  VARCHAR(20)   NOT NULL,
        nome       VARCHAR(200)  NOT NULL,
        semana     DATE          NOT NULL,
        tipo       VARCHAR(20)   NOT NULL,
        status     VARCHAR(20)   NOT NULL,
        detalhe    VARCHAR(500)  NULL,
        texto      VARCHAR(1000) NULL,
        tentativas INT           NOT NULL CONSTRAINT DF_EscalaAviso_tentativas DEFAULT (0),
        criado_em  DATETIME      NOT NULL CONSTRAINT DF_EscalaAviso_criado_em DEFAULT (GETDATE()),
        enviado_em DATETIME      NULL
    );
    CREATE UNIQUE INDEX UX_EscalaAviso_pessoa_semana ON dbo.EscalaAviso (matricula, nome, semana);
END
GO

/* Conferência (rodar à parte depois de aplicar)
SELECT TOP 20 matricula, nome, whatsapp, nome_aviso
FROM dbo.CadastroColaboradores
WHERE vigencia_final IS NULL AND ativo = 1
ORDER BY nome;

SELECT (SELECT COUNT(*) FROM dbo.EscalaDia)   AS escala_dia,
       (SELECT COUNT(*) FROM dbo.EscalaAviso) AS escala_aviso;
*/
