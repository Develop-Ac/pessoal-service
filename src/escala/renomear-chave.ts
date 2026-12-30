import { Prisma } from '@prisma/client';
import { chave } from './passada';

/** Tabelas com chave primária ou índice único que inclui matrícula + nome. */
const COM_CHAVE_UNICA = ['EscalaPessoa', 'EscalaDia', 'EscalaAviso', 'EscalaEquipeLider', 'EscalaAvisoLider'];

type Pessoa = { matricula: string | null; nome: string };

const normalizar = (p: Pessoa) => ({ matricula: (p.matricula ?? '').trim(), nome: p.nome.trim().toUpperCase() });

/**
 * Troca a chave (matrícula + nome) da pessoa em todas as tabelas da escala, na
 * transação recebida; a pessoa pode estar só em parte delas. Se a chave nova já
 * é de outra pessoa em alguma tabela, não grava nada e devolve essa chave em
 * `conflito`. O NOT da busca descarta a própria pessoa quando as duas chaves
 * são iguais para a collation do banco.
 */
export async function renomearChaveEscala(
  tx: Prisma.TransactionClient,
  origem: Pessoa,
  destino: Pessoa,
): Promise<{ renomeou: boolean; conflito: string | null }> {
  const de = normalizar(origem);
  const para = normalizar(destino);
  if (chave(de.matricula, de.nome) === chave(para.matricula, para.nome)) return { renomeou: false, conflito: null };

  const buscas = COM_CHAVE_UNICA.map((t) => Prisma.sql`
    SELECT 1 AS achou FROM ${Prisma.raw(`dbo.${t}`)}
    WHERE matricula = ${para.matricula} AND nome = ${para.nome}
      AND NOT (matricula = ${de.matricula} AND nome = ${de.nome})`);
  const ocupada = await tx.$queryRaw<unknown[]>(
    Prisma.sql`SELECT TOP 1 achou FROM (${Prisma.join(buscas, ' UNION ALL ')}) x`,
  );
  if (ocupada.length) return { renomeou: false, conflito: `${para.matricula} - ${para.nome}` };

  for (const t of [...COM_CHAVE_UNICA, 'EscalaLog']) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE ${Prisma.raw(`dbo.${t}`)} SET matricula = ${para.matricula}, nome = ${para.nome}
      WHERE matricula = ${de.matricula} AND nome = ${de.nome}`);
  }
  return { renomeou: true, conflito: null };
}
