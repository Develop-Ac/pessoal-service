-- ============================================================================
-- Tela nova: /pessoal/escala (Escala 5x2 — grade da escala, equipes e líderes).
-- Aplicar MANUALMENTE no Postgres da intranet (banco `intranet`). Este script
-- NÃO é do SQL Server do BI (onde ficam os sql/01..12 deste serviço) e DDL/DML
-- nunca roda pelo app.
--
-- Quem vê /pessoal/colaboradores passa a ver a escala, com os mesmos
-- visualizar/editar/criar.
--
-- ORDEM: antes de publicar o front. Sem o script a tela não aparece no menu de
-- quem não é admin, e o proxy do front (/api/proxy/pessoal) responde 403 tanto
-- na leitura (pede Visualizar) quanto na gravação (pede Editar) da escala.
-- ============================================================================

-- Passo 1 — de onde partimos (só leitura).
SELECT tela, count(DISTINCT usuario_id) AS usuarios
FROM sis_permissoes
WHERE tela IN ('/pessoal/colaboradores', '/pessoal/escala') AND visualizar
GROUP BY tela;

-- Passo 2 — /pessoal/escala para quem vê /pessoal/colaboradores, copiando
-- visualizar/editar/criar. `sis_permissoes` não tem índice único em
-- (usuario_id, tela): a proteção contra duplicata é o NOT EXISTS; rodar de novo
-- insere 0 linhas.
INSERT INTO sis_permissoes (usuario_id, modulo, tela, visualizar, editar, criar, deletar)
SELECT p.usuario_id, 'Pessoal', '/pessoal/escala',
       bool_or(p.visualizar), bool_or(p.editar), bool_or(p.criar), FALSE
FROM sis_permissoes p
WHERE p.tela = '/pessoal/colaboradores'
  AND p.visualizar
GROUP BY p.usuario_id
HAVING NOT EXISTS (
    SELECT 1 FROM sis_permissoes n
    WHERE n.usuario_id = p.usuario_id AND n.tela = '/pessoal/escala'
);

-- Passo 3 — conferir: /pessoal/escala com o mesmo número de usuários de
-- /pessoal/colaboradores.
SELECT tela, count(DISTINCT usuario_id) AS usuarios
FROM sis_permissoes
WHERE tela IN ('/pessoal/colaboradores', '/pessoal/escala') AND visualizar
GROUP BY tela;
