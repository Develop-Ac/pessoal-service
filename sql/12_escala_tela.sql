/* =============================================================================
   MÓDULO ESCALA — Tela da escala e aviso diário ao líder
   -----------------------------------------------------------------------------
   dbo.EscalaDia (existe) — codigo passa a aceitar A = atestado. A CHECK antiga
     é localizada pelo nome real em sys.check_constraints e recriada como
     CK_EscalaDia_codigo (F, FE, D, X, A). Se já aceita A, nada muda.
     pela_tela (nova): 1 = linha gravada pela tela (PUT /escala/dias); 0 = carga
     da escala. Semana sem nenhuma linha de carga conta como escala não
     carregada nos avisos, e carregado_ate da tela olha só a carga.

   dbo.EscalaEquipe — equipes da tela, na ordem de exibição.
     movel: 1 = equipe de folga móvel (o líder recebe o aviso diário).

   dbo.EscalaPessoa — quem aparece na escala e em qual equipe.
     Chave (matricula, nome) igual à de EscalaDia: nome em MAIÚSCULAS, sem
     espaço nas pontas. movel aqui vale mais que o de EscalaDia no aviso de
     sábado; ativo = 0 tira a pessoa da tela e dos avisos (os dias ficam).

   dbo.EscalaEquipeLider — líderes de cada equipe (um ou mais).

   dbo.EscalaLog — uma linha por dia alterado na tela: de/para (nulo =
     trabalho), motivo, quem alterou e o lote (uma gravação = um lote).

   dbo.EscalaAvisoLider — uma linha por equipe, dia e líder do aviso diário.
     O índice único (equipe_id, data, matricula, nome) impede aviso em dobro.
     status: pendente, enviado, sem_telefone, sem_whatsapp, erro (tenta de
             novo), erro_definitivo.

   ⚠️ Aplicar MANUALMENTE no SQL Server BI. Idempotente: pode rodar de novo.
   ORDEM: antes de publicar o pessoal-service desta entrega (o aviso de sábado
   passa a ler dbo.EscalaPessoa) e antes do sql/13 da carga de equipes.
   ============================================================================= */

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* CHECK de EscalaDia.codigo com A. O nome real pode não ser CK_EscalaDia_codigo
   se a tabela nasceu fora do sql/09. */
IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.EscalaDia')
      AND definition LIKE '%codigo%'
      AND definition LIKE '%''A''%'
)
BEGIN
    DECLARE @sql NVARCHAR(MAX) = N'';
    SELECT @sql = @sql + N'ALTER TABLE dbo.EscalaDia DROP CONSTRAINT ' + QUOTENAME(name) + N';'
    FROM sys.check_constraints
    WHERE parent_object_id = OBJECT_ID('dbo.EscalaDia')
      AND definition LIKE '%codigo%';
    EXEC sys.sp_executesql @sql;

    ALTER TABLE dbo.EscalaDia ADD CONSTRAINT CK_EscalaDia_codigo
        CHECK (codigo IN ('F', 'FE', 'D', 'X', 'A'));
END
GO

IF COL_LENGTH('dbo.EscalaDia', 'pela_tela') IS NULL
    ALTER TABLE dbo.EscalaDia ADD pela_tela BIT NOT NULL
        CONSTRAINT DF_EscalaDia_pela_tela DEFAULT (0);
GO

IF OBJECT_ID('dbo.EscalaEquipe', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaEquipe (
        id    INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EscalaEquipe PRIMARY KEY,
        nome  VARCHAR(80) NOT NULL,
        ordem INT         NOT NULL CONSTRAINT DF_EscalaEquipe_ordem DEFAULT (0),
        movel BIT         NOT NULL CONSTRAINT DF_EscalaEquipe_movel DEFAULT (0)
    );
    CREATE UNIQUE INDEX UX_EscalaEquipe_nome ON dbo.EscalaEquipe (nome);
END
GO

IF OBJECT_ID('dbo.EscalaPessoa', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaPessoa (
        matricula VARCHAR(20)  NOT NULL,
        nome      VARCHAR(200) NOT NULL,
        equipe_id INT          NOT NULL
            CONSTRAINT FK_EscalaPessoa_equipe REFERENCES dbo.EscalaEquipe (id),
        funcao    VARCHAR(120) NULL,
        movel     BIT          NOT NULL,
        ordem     INT          NOT NULL CONSTRAINT DF_EscalaPessoa_ordem DEFAULT (0),
        ativo     BIT          NOT NULL CONSTRAINT DF_EscalaPessoa_ativo DEFAULT (1),
        CONSTRAINT PK_EscalaPessoa PRIMARY KEY (matricula, nome)
    );
    CREATE INDEX IX_EscalaPessoa_equipe ON dbo.EscalaPessoa (equipe_id);
END
GO

IF OBJECT_ID('dbo.EscalaEquipeLider', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaEquipeLider (
        equipe_id INT          NOT NULL
            CONSTRAINT FK_EscalaEquipeLider_equipe REFERENCES dbo.EscalaEquipe (id),
        matricula VARCHAR(20)  NOT NULL,
        nome      VARCHAR(200) NOT NULL,
        CONSTRAINT PK_EscalaEquipeLider PRIMARY KEY (equipe_id, matricula, nome)
    );
END
GO

IF OBJECT_ID('dbo.EscalaLog', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaLog (
        id           BIGINT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EscalaLog PRIMARY KEY,
        matricula    VARCHAR(20)  NOT NULL,
        nome         VARCHAR(200) NOT NULL,
        data         DATE         NOT NULL,
        de           VARCHAR(2)   NULL,
        para         VARCHAR(2)   NULL,
        motivo       VARCHAR(300) NOT NULL,
        usuario_id   VARCHAR(40)  NOT NULL,
        usuario_nome VARCHAR(120) NOT NULL,
        lote         VARCHAR(36)  NOT NULL,
        criado_em    DATETIME2    NOT NULL CONSTRAINT DF_EscalaLog_criado_em DEFAULT (SYSDATETIME())
    );
    CREATE INDEX IX_EscalaLog_criado_em ON dbo.EscalaLog (criado_em);
    CREATE INDEX IX_EscalaLog_pessoa_data ON dbo.EscalaLog (matricula, nome, data);
END
GO

IF OBJECT_ID('dbo.EscalaAvisoLider', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EscalaAvisoLider (
        id         INT IDENTITY(1,1) NOT NULL
            CONSTRAINT PK_EscalaAvisoLider PRIMARY KEY,
        equipe_id  INT           NOT NULL,
        data       DATE          NOT NULL,
        matricula  VARCHAR(20)   NOT NULL,
        nome       VARCHAR(200)  NOT NULL,
        status     VARCHAR(20)   NOT NULL,
        detalhe    VARCHAR(500)  NULL,
        texto      VARCHAR(1000) NULL,
        tentativas INT           NOT NULL CONSTRAINT DF_EscalaAvisoLider_tentativas DEFAULT (0),
        criado_em  DATETIME2     NOT NULL CONSTRAINT DF_EscalaAvisoLider_criado_em DEFAULT (SYSDATETIME()),
        enviado_em DATETIME2     NULL
    );
    CREATE UNIQUE INDEX UX_EscalaAvisoLider_equipe_data_lider
        ON dbo.EscalaAvisoLider (equipe_id, data, matricula, nome);
END
GO

/* A passada do líder lê os avisos do dia só pela data. */
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_EscalaAvisoLider_data'
               AND object_id = OBJECT_ID('dbo.EscalaAvisoLider'))
    CREATE INDEX IX_EscalaAvisoLider_data ON dbo.EscalaAvisoLider (data);
GO

/* Conferência (rodar à parte depois de aplicar)
SELECT name, definition FROM sys.check_constraints
WHERE parent_object_id = OBJECT_ID('dbo.EscalaDia');

SELECT (SELECT COUNT(*) FROM dbo.EscalaEquipe)      AS equipes,
       (SELECT COUNT(*) FROM dbo.EscalaPessoa)      AS pessoas,
       (SELECT COUNT(*) FROM dbo.EscalaEquipeLider) AS lideres,
       (SELECT COUNT(*) FROM dbo.EscalaLog)         AS log_linhas,
       (SELECT COUNT(*) FROM dbo.EscalaAvisoLider)  AS avisos_lider;

SELECT name, OBJECT_NAME(object_id) AS tabela FROM sys.indexes
WHERE name IN ('UX_EscalaEquipe_nome', 'IX_EscalaPessoa_equipe', 'IX_EscalaLog_criado_em',
               'IX_EscalaLog_pessoa_data', 'UX_EscalaAvisoLider_equipe_data_lider',
               'IX_EscalaAvisoLider_data');
*/
