/**
 * =============================================================================
 * MÓDULO: sincronizacao.ts
 * Porta src/sincronizar_cadastro.py: sincroniza colaboradores da importação
 * bruta para o cadastro mestre (CadastroColaboradores), com versionamento por
 * vigência. Chave lógica: (matricula, nome em maiúsculas).
 * Cadastro manual do RH (origem_manual) é confirmado pela linha da folha com a
 * mesma matrícula ou o mesmo CPF, no próprio registro, sem criar outro; a
 * vigência recua até a competência da folha quando o cadastro foi feito depois.
 * =============================================================================
 */

import { Prisma, PrismaClient } from '@prisma/client';
import { digitosCpf } from '../colaboradores/cpf';
import { renomearChaveEscala } from '../escala/renomear-chave';

export interface ResultadoSincronizacao {
  total_importados: number;
  total_novos: number;
  total_ja_existentes: number;
  total_mudanca_dept: number;
  /** Cadastros manuais confirmados pela folha. */
  total_confirmados: number;
  /** Casos que o RH precisa conferir. */
  avisos: string[];
  mensagem: string;
}

type Identificacao = { matricula: string | null; nome: string; cpf: string | null };

/** Mês anterior no formato YYYY-MM (fecha a vigência do registro antigo). */
export function calcularMesAnterior(competencia: string): string {
  const [anoStr, mesStr] = competencia.split('-');
  const ano = parseInt(anoStr, 10);
  const mes = parseInt(mesStr, 10);
  if (mes === 1) return `${ano - 1}-12`;
  return `${ano}-${String(mes - 1).padStart(2, '0')}`;
}

const up = (v: string | null | undefined) => (v ?? '').toString().trim().toUpperCase();
const matriculaDe = (p: Identificacao) => (p.matricula ?? '').trim();
const chaveDe = (p: Identificacao) => `${matriculaDe(p)}|${up(p.nome)}`;

/**
 * Liga cada cadastro manual à sua linha da folha: primeiro todos por matrícula,
 * depois os que sobraram por CPF. Linha de cadastro já confirmado não disputa;
 * cada manual e cada linha são usados uma vez. Mais de uma linha possível não
 * casa e gera um aviso só, para o resultado não depender da ordem das linhas.
 */
export function casarManuais<L extends Identificacao, M extends Identificacao>(
  importados: L[],
  manuais: M[],
  chavesConfirmadas: { has(chave: string): boolean },
): { casados: { manual: M; linha: L }[]; avisos: string[] } {
  const livres = new Set(importados.filter((l) => !chavesConfirmadas.has(chaveDe(l))));
  const restantes = new Set(manuais);
  const casados: { manual: M; linha: L }[] = [];
  const avisos: string[] = [];

  const mesmaMatricula = (m: M, l: L) => !!matriculaDe(m) && matriculaDe(m) === matriculaDe(l);
  const mesmoCpf = (m: M, l: L) => !!digitosCpf(m.cpf) && digitosCpf(m.cpf) === digitosCpf(l.cpf);
  const cpfDivergente = (m: M, l: L) => !!digitosCpf(m.cpf) && !!digitosCpf(l.cpf) && !mesmoCpf(m, l);
  const casar = (manual: M, linhas: L[], avisoRepetida: string) => {
    if (!linhas.length) return;
    restantes.delete(manual);
    if (linhas.length > 1) {
      avisos.push(avisoRepetida);
      return;
    }
    casados.push({ manual, linha: linhas[0] });
    livres.delete(linhas[0]);
  };

  for (const m of manuais) {
    const possiveis = [...livres].filter((l) => mesmaMatricula(m, l) && !cpfDivergente(m, l));
    const comCpf = possiveis.filter((l) => mesmoCpf(m, l));
    casar(
      m,
      comCpf.length ? comCpf : possiveis,
      `Matrícula ${matriculaDe(m)} aparece em mais de uma linha da folha, conferir.`,
    );
  }
  for (const m of [...restantes]) {
    casar(
      m,
      [...livres].filter((l) => mesmoCpf(m, l)),
      `CPF do cadastro manual ${m.nome} aparece em mais de uma linha da folha, conferir.`,
    );
  }
  for (const m of restantes) {
    for (const l of importados) {
      if (mesmaMatricula(m, l) && cpfDivergente(m, l)) {
        avisos.push(
          `Matrícula ${matriculaDe(m)} com CPF divergente, conferir: cadastro manual ${m.nome} e folha ${l.nome}.`,
        );
      }
    }
  }
  return { casados, avisos };
}

/**
 * Sincroniza o cadastro mestre para uma competência.
 * Deve ser chamada após gravar a ImportacaoFolhaBruta da competência.
 */
export async function sincronizarCadastro(
  prisma: PrismaClient | Prisma.TransactionClient,
  competencia: string,
): Promise<ResultadoSincronizacao> {
  const resultado: ResultadoSincronizacao = {
    total_importados: 0,
    total_novos: 0,
    total_ja_existentes: 0,
    total_mudanca_dept: 0,
    total_confirmados: 0,
    avisos: [],
    mensagem: '',
  };

  // 1) Colaboradores distintos importados na competência (dedup nome+matrícula,
  //    priorizando registros com departamento preenchido).
  const brutos = await prisma.importacaoFolhaBruta.findMany({
    where: { competencia, nome: { not: '' } },
    select: { matricula: true, nome: true, departamento_folha: true, cpf: true },
  });

  const porChave = new Map<
    string,
    { matricula: string; nome: string; departamento_folha: string; cpf: string | null }
  >();
  for (const b of brutos) {
    const nome = (b.nome ?? '').trim();
    if (!nome) continue;
    const matricula = (b.matricula ?? '').trim();
    const depto = up(b.departamento_folha);
    const chave = `${up(nome)}_${matricula}`;
    const existente = porChave.get(chave);
    // Mantém o que tiver departamento preenchido (peso maior).
    if (!existente || (!existente.departamento_folha && depto)) {
      porChave.set(chave, { matricula, nome, departamento_folha: depto, cpf: b.cpf });
    }
  }
  const importados = Array.from(porChave.values());
  resultado.total_importados = importados.length;

  if (importados.length === 0) {
    resultado.mensagem = 'Nenhum colaborador importado para sincronizar.';
    return resultado;
  }

  // 2) Cadastros vigentes ativos: chave (matricula, nomeUpper) -> departamento.
  const ativos = await prisma.cadastroColaboradores.findMany({
    where: { ativo: true, vigencia_final: null },
    select: {
      id: true,
      matricula: true,
      nome: true,
      cpf: true,
      origem_manual: true,
      departamento_folha: true,
      whatsapp: true,
      nome_aviso: true,
      vigencia_inicial: true,
    },
  });
  // Os manuais ficam fora da regra de departamento: sem departamento, cairiam
  // em mudança e teriam a vigência fechada.
  const manuais = ativos.filter((a) => a.origem_manual);
  // WhatsApp e nome no aviso vêm junto para a nova versão (mudança de
  // departamento) herdar o contato da escala.
  const ativosMap = new Map<
    string,
    { departamento: string; whatsapp: string | null; nome_aviso: string | null }
  >();
  for (const a of ativos) {
    if (a.origem_manual) continue;
    ativosMap.set(chaveDe(a), {
      departamento: up(a.departamento_folha),
      whatsapp: a.whatsapp,
      nome_aviso: a.nome_aviso,
    });
  }

  // 3) Confirmação dos cadastros manuais, no mesmo registro. Se a escala já tem
  //    outra pessoa com a chave da folha, o manual fica como está e a linha
  //    segue a regra geral.
  const { casados, avisos } = casarManuais(importados, manuais, ativosMap);
  resultado.avisos = avisos;
  const confirmadas = new Set<(typeof importados)[number]>();
  for (const { manual, linha } of casados) {
    const { conflito } = await renomearChaveEscala(prisma, manual, linha);
    if (conflito) {
      avisos.push(
        `Matrícula ${linha.matricula}: a escala já tem outra pessoa como ${conflito}; o cadastro manual de ${manual.nome} não foi confirmado, conferir.`,
      );
      continue;
    }
    await prisma.cadastroColaboradores.update({
      where: { id: manual.id },
      data: {
        matricula: linha.matricula || null,
        nome: linha.nome.trim(),
        departamento_folha: linha.departamento_folha || null,
        cpf: linha.cpf || manual.cpf,
        origem_manual: false,
        // O DRE só aloca a folha em cadastro com vigência até a competência dela.
        vigencia_inicial:
          manual.vigencia_inicial && manual.vigencia_inicial < competencia
            ? manual.vigencia_inicial
            : competencia,
        data_atualizacao: new Date(),
      },
    });
    confirmadas.add(linha);
  }
  resultado.total_confirmados = confirmadas.size;

  const mesAnterior = calcularMesAnterior(competencia);
  const novos: ((typeof importados)[number] & {
    whatsapp?: string | null;
    nome_aviso?: string | null;
  })[] = [];
  const fecharVigencia: { matricula: string; nome: string }[] = [];

  for (const row of importados) {
    if (confirmadas.has(row)) continue;
    const nomeComp = up(row.nome);
    if (!nomeComp) continue;
    const chave = `${row.matricula}|${nomeComp}`;
    const banco = ativosMap.get(chave);

    if (banco) {
      if (banco.departamento !== row.departamento_folha) {
        // Mudança de departamento: fecha o antigo e cria nova versão.
        fecharVigencia.push({ matricula: row.matricula, nome: row.nome });
        novos.push({ ...row, whatsapp: banco.whatsapp, nome_aviso: banco.nome_aviso });
        resultado.total_mudanca_dept += 1;
      } else {
        resultado.total_ja_existentes += 1;
      }
    } else {
      novos.push(row);
    }
  }

  // 4) Gravação (fechamento de vigência + inserção dos novos).
  if (novos.length > 0 || fecharVigencia.length > 0) {
    for (const f of fecharVigencia) {
      await prisma.cadastroColaboradores.updateMany({
        where: {
          matricula: f.matricula || null,
          nome: f.nome.trim(),
          vigencia_final: null,
          origem_manual: false,
        },
        data: { vigencia_final: mesAnterior, data_atualizacao: new Date() },
      });
    }

    for (const c of novos) {
      await prisma.cadastroColaboradores.create({
        data: {
          matricula: c.matricula || null,
          nome: c.nome.trim(),
          departamento_folha: c.departamento_folha || null,
          cpf: c.cpf ?? null,
          centro_custo_padrao: null,
          tipo_alocacao: null,
          percentual_atacado: new Prisma.Decimal(0),
          percentual_varejo: new Prisma.Decimal(0),
          percentual_servico: new Prisma.Decimal(0),
          percentual_varejo_servico: new Prisma.Decimal(0),
          percentual_corporativo: new Prisma.Decimal(0),
          ativo: true,
          observacao: null,
          whatsapp: c.whatsapp ?? null,
          nome_aviso: c.nome_aviso ?? null,
          data_cadastro: new Date(),
          vigencia_inicial: competencia,
          vigencia_final: null,
        },
      });
    }
  }

  resultado.total_novos = novos.length - resultado.total_mudanca_dept;
  resultado.mensagem = `Sincronização: ${resultado.total_novos} novos, ${resultado.total_mudanca_dept} mudou departamento, ${resultado.total_ja_existentes} mantidos, ${resultado.total_confirmados} confirmados.`;
  if (avisos.length) resultado.mensagem += ` Avisos: ${avisos.join(' ')}`;
  return resultado;
}
