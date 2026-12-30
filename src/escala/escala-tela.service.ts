/*
  Leitura da tela Pessoal › Escala: grade do mês, histórico de alterações e
  equipes com líderes e pessoas.

  - Banco: dbo.EscalaEquipe, dbo.EscalaPessoa, dbo.EscalaEquipeLider,
    dbo.EscalaLog (sql/12_escala_tela.sql) e dbo.EscalaDia em SQL cru (sem
    model no Prisma); a linha vigente e ativa de dbo.CadastroColaboradores vem
    de EscalaAvisoService.repo.cadastroVigente, a mesma da passada.
  - A grade lê tudo em poucas consultas em paralelo (EscalaDia pela faixa de
    datas do mês, índice IX_EscalaDia_data) e monta em memória em montarGrade;
    a ligação com o cadastro é a chave(matricula, nome) de passada.ts.
  - O histórico pagina de 50 em 50 lendo 51 linhas (tem_mais), sem COUNT(*).
  - PUT /escala/dias: numa transação, lê os códigos do período com UPDLOCK e
    HOLDLOCK (dois salvamentos da mesma pessoa e período ficam em fila, o
    segundo já vê o que o primeiro gravou), planeja com planejarAlteracao
    (alteracao.ts) e grava em até três comandos (DELETE dos dias que mudam,
    INSERT em EscalaDia com pela_tela = 1, INSERT em EscalaLog com um lote só).
  - carregado_ate da grade é o último dia da carga da escala (pela_tela = 0),
    não o último dia lançado pela tela.
  - Equipes e pessoas: PUT /escala/equipes/:id/lideres troca a lista de líderes
    (só gente do cadastro vigente e ativo); POST/PATCH /escala/pessoas incluem
    e alteram pessoas da escala.
*/
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { planejarAlteracao } from './alteracao';
import { EscalaAvisoService, ehDuplicada } from './escala-aviso.service';
import { somarDias } from './aviso-regras';
import { chave, type CadastroVigente } from './passada';

const POR_PAGINA = 50;

export interface EquipeLinha { id: number; nome: string; ordem: number; movel: boolean | number }
export interface PessoaLinha {
  matricula: string; nome: string; equipe_id: number; funcao: string | null;
  movel: boolean | number; ordem: number; ativo: boolean | number;
}
export interface LiderLinha { equipe_id: number; matricula: string; nome: string }
export interface DiaLinha { matricula: string; nome: string; data: string; codigo: string }

/** Todos os dias AAAA-MM-DD do mês AAAA-MM. */
export function diasDoMes(mes: string): string[] {
  const dias: string[] = [];
  for (let d = `${mes}-01`; d.startsWith(mes); d = somarDias(d, 1)) dias.push(d);
  return dias;
}

const temWhats = (c?: CadastroVigente) => !!c?.whatsapp;

function indexarCadastro(cadastro: CadastroVigente[]) {
  return new Map(cadastro.map((c) => [chave(c.matricula, c.nome), c]));
}

/** Equipes na ordem, cada uma com seus líderes (tem_whatsapp pelo cadastro vigente). */
function equipesComLideres(equipes: EquipeLinha[], lideres: LiderLinha[], cad: Map<string, CadastroVigente>) {
  return [...equipes]
    .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome))
    .map((e) => ({
      id: e.id,
      nome: e.nome,
      ordem: e.ordem,
      movel: !!e.movel,
      lideres: lideres
        .filter((l) => l.equipe_id === e.id)
        .map((l) => ({ matricula: l.matricula, nome: l.nome, tem_whatsapp: temWhats(cad.get(chave(l.matricula, l.nome))) })),
    }));
}

const pessoaSaida = (p: PessoaLinha) => ({
  matricula: p.matricula, nome: p.nome, equipe_id: p.equipe_id, funcao: p.funcao,
  movel: !!p.movel, ordem: p.ordem, ativo: !!p.ativo,
});

const porOrdemENome =(a: PessoaLinha, b: PessoaLinha) => a.ordem - b.ordem || a.nome.localeCompare(b.nome);

/**
 * Grade do mês: equipes na ordem, só pessoas ativas (ordem e nome), cada uma
 * com id/WhatsApp do cadastro vigente e os códigos gravados por data.
 */
export function montarGrade(
  mes: string,
  dados: { equipes: EquipeLinha[]; pessoas: PessoaLinha[]; lideres: LiderLinha[]; dias: DiaLinha[]; cadastro: CadastroVigente[]; carregado_ate: string | null },
) {
  const cad = indexarCadastro(dados.cadastro);
  const codigos = new Map<string, Record<string, string>>();
  for (const d of dados.dias) {
    const k = chave(d.matricula, d.nome);
    if (!codigos.has(k)) codigos.set(k, {});
    codigos.get(k)![d.data] = d.codigo;
  }
  const ativas = dados.pessoas.filter((p) => !!p.ativo).sort(porOrdemENome);
  return {
    mes,
    dias: diasDoMes(mes),
    carregado_ate: dados.carregado_ate,
    equipes: equipesComLideres(dados.equipes, dados.lideres, cad).map((e) => ({
      ...e,
      pessoas: ativas
        .filter((p) => p.equipe_id === e.id)
        .map((p) => {
          const k = chave(p.matricula, p.nome);
          const c = cad.get(k);
          return {
            matricula: p.matricula,
            nome: p.nome,
            funcao: p.funcao,
            movel: !!p.movel,
            colaborador_id: c?.id != null ? Number(c.id) : null,
            tem_whatsapp: temWhats(c),
            codigos: codigos.get(k) ?? {},
          };
        }),
    })),
  };
}

/** Equipes com líderes e todas as pessoas (inclusive inativas), para a aba Equipes e líderes. */
export function montarEquipes(equipes: EquipeLinha[], pessoas: PessoaLinha[], lideres: LiderLinha[], cadastro: CadastroVigente[]) {
  const ordenadas = [...pessoas].sort(porOrdemENome);
  return equipesComLideres(equipes, lideres, indexarCadastro(cadastro)).map((e) => ({
    ...e,
    pessoas: ordenadas
      .filter((p) => p.equipe_id === e.id)
      .map((p) => ({ matricula: p.matricula, nome: p.nome, funcao: p.funcao, movel: !!p.movel, ordem: p.ordem, ativo: !!p.ativo })),
  }));
}

type Db = PrismaClient | Prisma.TransactionClient;

async function exigirEquipe(db: Db, id: number) {
  const [e] = await db.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM dbo.EscalaEquipe WHERE id = ${id}`);
  if (!e) throw new NotFoundException({ error: 'EQUIPE_NAO_ENCONTRADA', message: `Equipe ${id} não existe.` });
}

/**
 * Põe a pessoa na escala usando a conexão recebida (serve dentro de transação).
 * Espera matrícula aparada e nome em maiúsculas; não confere o cadastro, isso é
 * de quem chama.
 */
export async function incluirNaEscala(
  db: Db,
  p: { matricula: string; nome: string; equipe_id: number; funcao?: string; movel: boolean },
) {
  await exigirEquipe(db, p.equipe_id);
  const conflito = () => new ConflictException({ error: 'PESSOA_JA_NA_ESCALA', message: `${p.nome} já está na escala.` });
  try {
    const [linha] = await db.$queryRaw<PessoaLinha[]>(Prisma.sql`
      INSERT INTO dbo.EscalaPessoa (matricula, nome, equipe_id, funcao, movel)
      OUTPUT INSERTED.matricula, INSERTED.nome, INSERTED.equipe_id, INSERTED.funcao, INSERTED.movel, INSERTED.ordem, INSERTED.ativo
      SELECT ${p.matricula}, ${p.nome}, ${p.equipe_id}, ${p.funcao || null}, ${p.movel ? 1 : 0}
      WHERE NOT EXISTS (SELECT 1 FROM dbo.EscalaPessoa WHERE matricula = ${p.matricula} AND nome = ${p.nome})`);
    if (!linha) throw conflito();
    return pessoaSaida(linha);
  } catch (e) {
    if (ehDuplicada(e)) throw conflito();
    throw e;
  }
}

@Injectable()
export class EscalaTelaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly aviso: EscalaAvisoService,
  ) {}

  private equipes() {
    return this.prisma.$queryRaw<EquipeLinha[]>(Prisma.sql`SELECT id, nome, ordem, movel FROM dbo.EscalaEquipe`);
  }

  private pessoas() {
    return this.prisma.$queryRaw<PessoaLinha[]>(Prisma.sql`
      SELECT matricula, nome, equipe_id, funcao, movel, ordem, ativo FROM dbo.EscalaPessoa`);
  }

  private lideres() {
    return this.prisma.$queryRaw<LiderLinha[]>(Prisma.sql`SELECT equipe_id, matricula, nome FROM dbo.EscalaEquipeLider`);
  }

  /** Mesmo cadastro vigente e ativo que a passada usa para enviar. */
  private cadastro() {
    return this.aviso.repo.cadastroVigente();
  }

  async grade(mes: string) {
    const dias = diasDoMes(mes);
    const [equipes, pessoas, lideres, linhas, cadastro, ultimo] = await Promise.all([
      this.equipes(),
      this.pessoas(),
      this.lideres(),
      this.prisma.$queryRaw<DiaLinha[]>(Prisma.sql`
        SELECT matricula, nome, CONVERT(char(10), data, 23) AS data, codigo
        FROM dbo.EscalaDia
        WHERE data >= CAST(${dias[0]} AS date) AND data <= CAST(${dias[dias.length - 1]} AS date)`),
      this.cadastro(),
      this.prisma.$queryRaw<{ ate: string | null }[]>(Prisma.sql`
        SELECT CONVERT(char(10), MAX(data), 23) AS ate FROM dbo.EscalaDia WHERE pela_tela = 0`),
    ]);
    return montarGrade(mes, { equipes, pessoas, lideres, dias: linhas, cadastro, carregado_ate: ultimo[0]?.ate ?? null });
  }

  async listarEquipes() {
    const [equipes, pessoas, lideres, cadastro] = await Promise.all([this.equipes(), this.pessoas(), this.lideres(), this.cadastro()]);
    return montarEquipes(equipes, pessoas, lideres, cadastro);
  }

  /** Histórico: mais novo primeiro; de/ate filtram o dia em que a alteração foi feita. */
  async log(f: { de?: string; ate?: string; pessoa?: string; pagina?: number }) {
    const pagina = f.pagina ?? 1;
    const filtros: Prisma.Sql[] = [];
    if (f.de) filtros.push(Prisma.sql`criado_em >= CAST(${f.de} AS date)`);
    if (f.ate) filtros.push(Prisma.sql`criado_em < DATEADD(day, 1, CAST(${f.ate} AS date))`);
    const termo = f.pessoa?.trim().toUpperCase();
    // [ % _ viram literais no LIKE do SQL Server.
    if (termo) filtros.push(Prisma.sql`nome LIKE ${`%${termo.replace(/[[%_]/g, '[$&]')}%`}`);
    const where = filtros.length ? Prisma.sql`WHERE ${Prisma.join(filtros, ' AND ')}` : Prisma.empty;
    const linhas = await this.prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT id, CONVERT(varchar(16), criado_em, 120) AS criado_em, usuario_nome, matricula, nome,
             CONVERT(char(10), data, 23) AS data, de, para, motivo, lote
      FROM dbo.EscalaLog
      ${where}
      ORDER BY criado_em DESC, id DESC
      OFFSET ${(pagina - 1) * POR_PAGINA} ROWS FETCH NEXT ${POR_PAGINA + 1} ROWS ONLY`);
    return {
      pagina,
      tem_mais: linhas.length > POR_PAGINA,
      itens: linhas.slice(0, POR_PAGINA).map((l) => ({ ...l, id: Number(l.id) })),
    };
  }

  /*
    ponytail: troca de equipe, de líder e inclusão de pessoa não geram linha em
    EscalaLog (o log é só dos dias). Se fizer falta, entra depois na mesma tabela.
  */

  /** Linha vigente e ativa do cadastro para cada pessoa pedida; 400 com os nomes que não bateram. */
  private async exigirCadastro(pessoas: { matricula: string; nome: string }[]) {
    const cad = indexarCadastro(await this.cadastro());
    const faltam = pessoas.filter((p) => !cad.has(chave(p.matricula, p.nome)));
    if (faltam.length) {
      throw new BadRequestException({
        error: 'FORA_DO_CADASTRO_VIGENTE',
        message: `Não está no cadastro vigente e ativo: ${faltam.map((p) => `${p.matricula} - ${p.nome}`).join(', ')}.`,
      });
    }
    return cad;
  }

  /** Troca a lista de líderes da equipe (apaga e insere numa transação). */
  async trocarLideres(equipeId: number, pedidos: { matricula: string; nome: string }[]) {
    await exigirEquipe(this.prisma, equipeId);
    const cad = await this.exigirCadastro(pedidos);
    const lideres = [...new Map(pedidos.map((p) => {
      const l = { matricula: p.matricula.trim(), nome: p.nome.trim().toUpperCase() };
      return [chave(l.matricula, l.nome), l] as const;
    })).values()];
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`DELETE FROM dbo.EscalaEquipeLider WHERE equipe_id = ${equipeId}`);
      if (lideres.length) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO dbo.EscalaEquipeLider (equipe_id, matricula, nome) VALUES
          ${Prisma.join(lideres.map((l) => Prisma.sql`(${equipeId}, ${l.matricula}, ${l.nome})`))}`);
      }
    });
    return lideres.map((l) => ({ ...l, tem_whatsapp: temWhats(cad.get(chave(l.matricula, l.nome))) }));
  }

  /** Inclui na escala uma pessoa do cadastro vigente. */
  async incluirPessoa(dto: { matricula: string; nome: string; equipe_id: number; funcao?: string; movel: boolean }) {
    const matricula = dto.matricula.trim();
    const nome = dto.nome.trim().toUpperCase();
    await this.exigirCadastro([{ matricula, nome }]);
    return incluirNaEscala(this.prisma, { ...dto, matricula, nome });
  }

  /** Muda equipe, função, móvel ou ativo de uma pessoa da escala; os dias gravados em EscalaDia ficam. */
  async atualizarPessoa(dto: { matricula: string; nome: string; equipe_id?: number; funcao?: string; movel?: boolean; ativo?: boolean }) {
    const matricula = dto.matricula.trim();
    const nome = dto.nome.trim().toUpperCase();
    if (dto.equipe_id !== undefined) await exigirEquipe(this.prisma, dto.equipe_id);
    const sets: Prisma.Sql[] = [];
    if (dto.equipe_id !== undefined) sets.push(Prisma.sql`equipe_id = ${dto.equipe_id}`);
    if (dto.funcao !== undefined) sets.push(Prisma.sql`funcao = ${dto.funcao || null}`);
    if (dto.movel !== undefined) sets.push(Prisma.sql`movel = ${dto.movel ? 1 : 0}`);
    if (dto.ativo !== undefined) sets.push(Prisma.sql`ativo = ${dto.ativo ? 1 : 0}`);
    // Sem campo para mudar: o UPDATE regrava a matrícula só para devolver a linha (ou 404).
    if (!sets.length) sets.push(Prisma.sql`matricula = matricula`);
    const [p] = await this.prisma.$queryRaw<PessoaLinha[]>(Prisma.sql`
      UPDATE dbo.EscalaPessoa SET ${Prisma.join(sets, ', ')}
      OUTPUT INSERTED.matricula, INSERTED.nome, INSERTED.equipe_id, INSERTED.funcao, INSERTED.movel, INSERTED.ordem, INSERTED.ativo
      WHERE matricula = ${matricula} AND nome = ${nome}`);
    if (!p) throw new NotFoundException({ error: 'PESSOA_FORA_DA_ESCALA', message: `${nome} não está na escala.` });
    return pessoaSaida(p);
  }

  /** Muda o código de um período de uma pessoa ativa da escala; devolve o que mudou e as semanas já avisadas. */
  async alterarDias(
    dto: { matricula: string; nome: string; de: string; ate: string; codigo: string; motivo?: string },
    usuario: { id: string; nome: string },
  ) {
    const [pessoa] = await this.prisma.$queryRaw<{ matricula: string; nome: string; movel: boolean | number }[]>(Prisma.sql`
      SELECT matricula, nome, movel FROM dbo.EscalaPessoa
      WHERE matricula = ${dto.matricula} AND nome = ${dto.nome.toUpperCase()} AND ativo = 1`);
    if (!pessoa) throw new NotFoundException({ error: 'PESSOA_FORA_DA_ESCALA', message: 'Pessoa não está ativa na escala.' });
    const { matricula, nome } = pessoa;
    const movel = pessoa.movel ? 1 : 0;

    const plano = await this.prisma.$transaction(async (tx) => {
      const linhas = await tx.$queryRaw<{ data: string; codigo: string }[]>(Prisma.sql`
        SELECT CONVERT(char(10), data, 23) AS data, codigo FROM dbo.EscalaDia WITH (UPDLOCK, HOLDLOCK)
        WHERE matricula = ${matricula} AND nome = ${nome}
          AND data >= CAST(${dto.de} AS date) AND data <= CAST(${dto.ate} AS date)`);
      const p = planejarAlteracao(dto, Object.fromEntries(linhas.map((l) => [l.data, l.codigo])));
      if ('erro' in p) throw new BadRequestException({ error: 'ALTERACAO_INVALIDA', message: p.erro });
      if (!p.mudancas.length) return null;

      const lote = randomUUID();
      const sai = p.mudancas.filter((m) => m.de !== null);
      const entra = p.mudancas.filter((m) => m.para !== null);
      if (sai.length) {
        await tx.$executeRaw(Prisma.sql`
          DELETE FROM dbo.EscalaDia WHERE matricula = ${matricula} AND nome = ${nome}
            AND data IN (${Prisma.join(sai.map((m) => Prisma.sql`CAST(${m.data} AS date)`))})`);
      }
      if (entra.length) {
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO dbo.EscalaDia (matricula, nome, data, codigo, movel, pela_tela) VALUES
          ${Prisma.join(entra.map((m) => Prisma.sql`(${matricula}, ${nome}, CAST(${m.data} AS date), ${m.para}, ${movel}, 1)`))}`);
      }
      // CAST em de/para: o nulo (dia de trabalho) chega ao SQL Server como int, e num
      // VALUES de várias linhas a coluna inteira vira int. Período que mistura dia de
      // trabalho com domingo, folga ou feriado (toda férias, atestado longo) caía em
      // erro 245 "falha ao converter 'D' para int" e nada era gravado.
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO dbo.EscalaLog (matricula, nome, data, de, para, motivo, usuario_id, usuario_nome, lote) VALUES
        ${Prisma.join(p.mudancas.map((m) => Prisma.sql`(${matricula}, ${nome}, CAST(${m.data} AS date), CAST(${m.de} AS varchar(2)), CAST(${m.para} AS varchar(2)), ${dto.motivo ?? ''}, ${usuario.id}, ${usuario.nome}, ${lote})`))}`);
      return { lote, ...p };
    });
    if (!plano) return { lote: null, alterados: [], semanas_avisadas: [] };

    const avisadas = await this.prisma.$queryRaw<{ semana: string }[]>(Prisma.sql`
      SELECT DISTINCT CONVERT(char(10), semana, 23) AS semana FROM dbo.EscalaAviso
      WHERE matricula = ${matricula} AND nome = ${nome} AND status = 'enviado'
        AND semana IN (${Prisma.join(plano.semanas.map((s) => Prisma.sql`CAST(${s} AS date)`))})
      ORDER BY semana`);
    return { lote: plano.lote, alterados: plano.mudancas, semanas_avisadas: avisadas.map((a) => a.semana) };
  }
}
