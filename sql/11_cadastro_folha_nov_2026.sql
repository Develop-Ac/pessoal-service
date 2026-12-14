-- Cadastro de colaboradores acertado pela folha de novembro/2026 (extratos mensais das empresas 535 e 351).
-- Aplicar à mão no banco BI (SQL Server). Pode ser aplicado de novo: não duplica nem reabre ninguém.
--
-- 1) Inclui os 7 admitidos em outubro e novembro que ainda não estão no cadastro (sem WhatsApp e sem
--    alocação: os dois se preenchem na tela).
-- 2) Fecha a vigência (vigencia_final = '2026-11') de quem não está na folha de novembro. A pessoa sai da
--    lista da tela e do aviso da escala, e o DRE continua enxergando o histórico dela.
--    NÃO usar ativo = 0 para isso: as visões do DRE só leem ativo = 1 e o custo passado dessas pessoas
--    deixaria de ser alocado.
--    Ficam abertos, além da folha, os três sócios (pró-labore não aparece no extrato mensal).

SET XACT_ABORT ON;
BEGIN TRAN;

DECLARE @fica TABLE (matricula varchar(20) NOT NULL, nome varchar(200) NOT NULL);
INSERT INTO @fica (matricula, nome) VALUES
  ('140', 'ALEXSANDER GOMES DE SOUZA'),
  ('18', 'ALISSON BRUNO SOUZA AMBROZIO'),
  ('243', 'ANDREI ALMEIDA LIMA'),
  ('218', 'BRUNO BRAMBILLA MARINS'),
  ('4', 'BRUNO FERREIRA ANDRADE'),
  ('245', 'CAIO ALEXANDRE SIQUEIRA RABELO'),
  ('178', 'CAMILA DE SOUZA OLIVEIRA'),
  ('199', 'CARLOS VINICIUS BARROSO DA SILVA'),
  ('233', 'CRISTIANO BIASOTTO SANTOS ALVES'),
  ('216', 'DARIO ALEXSANDRO OJEDA ACUNA'),
  ('248', 'DEYVID DOUGLAS DA SILVA'),
  ('222', 'EDUARDO CAMPOS KAPPEL'),
  ('246', 'ELIESIO DE OLIVEIRA SILVA SOUZA'),
  ('247', 'EMERSON FERREIRA DA SILVA'),
  ('190', 'GABRIEL MUSBAH CARDOSO SALEH'),
  ('202', 'ITALO YANN SANTOS SOUSA'),
  ('63', 'ITAMAR DOMINGUES FERNANDES'),
  ('94', 'JACKSON DE PELLE NUNES'),
  ('232', 'JAYME LUIZ DOS SANTOS VINCKER'),
  ('104', 'JHAYMES GUSTAVO OLIVEIRA ANDRADE'),
  ('242', 'JOAO VICTOR NUNES SILVA'),
  ('132', 'JOSE AUGUSTO PEREIRA DIAS'),
  ('161', 'JOSIEL COSTA DA SILVA'),
  ('208', 'KAMILLY SILVA DE SOUZA'),
  ('170', 'KAMILY DA SILVA ABREU'),
  ('155', 'KENEDY KAUA BIAZUS'),
  ('237', 'LAIANA LEITE ROCHA'),
  ('249', 'LEANDRO CESAR BRITES CAVALCANTI'),
  ('7', 'LEONE DA SILVA'),
  ('126', 'LUCAS BARRADA DE SOUZA'),
  ('147', 'LUCAS DOS SANTOS NEVES DA SILVA'),
  ('231', 'LUCAS GABRIEL SILVA FRAZAO'),
  ('225', 'LUCAS SILVERIO BELMONTE'),
  ('152', 'MAISA DA SILVA ALMEIDA'),
  ('9', 'MANOEL CARLOS NERIS DE SOUSA'),
  ('221', 'MARCO ANTONIO CORREA COELHO'),
  ('109', 'MARIA IZABEL FONTES RIBEIRO'),
  ('240', 'MARLON STRAPACAO RIBEIRO DOS SANTO'),
  ('209', 'MATHEUS LIMA DE SOUSA'),
  ('251', 'MATHEUS SILVA DE SIQUEIRA'),
  ('144', 'PATRICIA CHEROBIN'),
  ('239', 'PAULO GABRIEL DA SILVA MOURA'),
  ('24', 'PAULO VITOR BISPO SANTOS'),
  ('184', 'PEDRO AFONSO ALVES DA COSTA MANTOV'),
  ('250', 'PEDRO HENRIQUE GOMES LIMA'),
  ('219', 'RENAN FERREIRA MAFIOLETTI'),
  ('115', 'ROSICLEIA SILVA E SILVA'),
  ('186', 'SAMUEL SILVA MARQUES'),
  ('223', 'TAIS LORRANE TORQUATO DO CARMO'),
  ('159', 'VANESSA COSTA OLIVEIRA'),
  ('40', 'VINICIUS NUNES DA SILVA'),
  ('206', 'WENDER RUDIGHERO DA SILVA'),
  ('130', 'LIZANDRA SEGALIN PATROCINIO PEREIRA'),
  ('184', 'MARCIO FERNANDO DA SILVA'),
  ('152', 'RENATO CEZAR OLIVEIRA ALGAYER'),
  ('135', 'ROSENIR PACHECO RATAJCZYK'),
  ('2', 'CARLOS MACENO SIQUEIRA'),
  ('1', 'ROSANGELA DAL MORO'),
  ('15', 'ROSELI MACENO SIQUEIRA BASSAN');

-- 1) admitidos que faltam (vigência a partir do mês da admissão)
INSERT INTO dbo.CadastroColaboradores (matricula, nome, departamento_folha, cpf, ativo, data_cadastro, vigencia_inicial, nome_aviso)
SELECT n.matricula, n.nome, n.departamento, n.cpf, 1, GETDATE(), n.vigencia, n.nome_aviso
FROM (VALUES
  ('245', 'CAIO ALEXANDRE SIQUEIRA RABELO', 'ADMINISTRATIVO', '162.845.366-40', '2026-10', 'Caio'),
  ('246', 'ELIESIO DE OLIVEIRA SILVA SOUZA', 'ESTOQUE', '039.752.781-02', '2026-10', 'Eliesio'),
  ('247', 'EMERSON FERREIRA DA SILVA', 'ADMINISTRATIVO', '127.966.901-21', '2026-10', 'Emerson'),
  ('248', 'DEYVID DOUGLAS DA SILVA', 'ADMINISTRATIVO', '058.018.441-20', '2026-10', 'Deyvid'),
  ('249', 'LEANDRO CESAR BRITES CAVALCANTI', 'ADMINISTRATIVO', '051.157.701-05', '2026-10', 'Leandro'),
  ('250', 'PEDRO HENRIQUE GOMES LIMA', 'ADMINISTRATIVO', '064.784.061-80', '2026-11', 'Pedro Henrique'),
  ('251', 'MATHEUS SILVA DE SIQUEIRA', 'ADMINISTRATIVO', '054.378.121-67', '2026-11', 'Matheus')
) n (matricula, nome, departamento, cpf, vigencia, nome_aviso)
WHERE NOT EXISTS (SELECT 1 FROM dbo.CadastroColaboradores c
                  WHERE c.matricula = n.matricula AND c.nome = n.nome AND c.vigencia_final IS NULL);
PRINT CONCAT('Incluídos: ', @@ROWCOUNT, ' (esperado 7 na primeira vez)');

-- 2) quem não está na folha de novembro. O extrato corta o nome em 34 letras, daí o LIKE.
UPDATE c SET vigencia_final = '2026-11', data_atualizacao = GETDATE()
FROM dbo.CadastroColaboradores c
WHERE c.vigencia_final IS NULL
  AND NOT EXISTS (SELECT 1 FROM @fica f WHERE f.matricula = c.matricula AND c.nome LIKE f.nome + '%');
PRINT CONCAT('Vigência fechada: ', @@ROWCOUNT, ' (esperado 133 na primeira vez)');

-- conferência: tem de dar 59 (56 da folha + 3 sócios)
SELECT COUNT(*) AS vigentes FROM dbo.CadastroColaboradores WHERE vigencia_final IS NULL AND ativo = 1;

COMMIT;
