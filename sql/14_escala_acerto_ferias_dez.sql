-- Acerto da escala: férias do Renan (Varejo) de 21/12/2026 a 03/01/2027, lançadas na planilha
-- em 14/12/2026, depois da carga do sql/10. Na volta, a folga da semana sai de 04/01 e vai para 08/01.
-- Aplicar à mão no banco BI, UMA vez. Não depende do sql/12: pode ser aplicado antes do deploy,
-- e precisa entrar antes do aviso de sábado 19/12, senão ele recebe o aviso de uma semana normal.
-- Regrava só os dias de 21/12/2026 a 08/01/2027 dessa pessoa; não mexe em mais ninguém.

SET XACT_ABORT ON;
BEGIN TRAN;

DELETE FROM dbo.EscalaDia
WHERE matricula = '219' AND nome = 'RENAN FERREIRA MAFIOLETTI'
  AND data BETWEEN '2026-12-21' AND '2027-01-08';

INSERT INTO dbo.EscalaDia (matricula, nome, data, codigo, movel) VALUES
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-21', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-22', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-23', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-24', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-25', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-26', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-27', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-28', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-29', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-30', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2026-12-31', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2027-01-01', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2027-01-02', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2027-01-03', 'FE', 1),
  ('219', 'RENAN FERREIRA MAFIOLETTI', '2027-01-08', 'F', 1);

COMMIT;

-- Conferência: 14 linhas FE (21/12 a 03/01) e 1 linha F (08/01).
-- SELECT data, codigo FROM dbo.EscalaDia
-- WHERE matricula = '219' AND nome = 'RENAN FERREIRA MAFIOLETTI' AND data BETWEEN '2026-12-21' AND '2027-01-10' ORDER BY data;
