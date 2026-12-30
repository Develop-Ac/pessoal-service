/* =============================================================================
   MÓDULO COLABORADORES — Cadastro manual antes da folha
   -----------------------------------------------------------------------------
   dbo.CadastroColaboradores (coluna nova)
     - origem_manual : 1 = cadastro criado pelo RH e ainda não confirmado pela
                       folha; 0 = veio da folha ou já foi confirmado por ela.
                       A sincronização da folha zera ao confirmar. As linhas que
                       já existem ficam com 0.

   ⚠️ Aplicar MANUALMENTE no SQL Server BI. Idempotente: pode rodar de novo.
   ORDEM: antes de publicar o pessoal-service desta entrega (sem a coluna, toda
   leitura de CadastroColaboradores pelo Prisma falha).
   ============================================================================= */

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* O nome da constraint é o mesmo do map em prisma/schema.prisma. */
IF COL_LENGTH('dbo.CadastroColaboradores', 'origem_manual') IS NULL
    ALTER TABLE dbo.CadastroColaboradores ADD origem_manual BIT NOT NULL
        CONSTRAINT DF_CadastroColaboradores_origem_manual DEFAULT (0);
GO

/* Conferência (rodar à parte depois de aplicar)
SELECT origem_manual, COUNT(*) AS linhas
FROM dbo.CadastroColaboradores
GROUP BY origem_manual;
*/
