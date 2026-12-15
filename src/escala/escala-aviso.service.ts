/*
  Aviso semanal da escala pelo WhatsApp: banco, runner e disparo da passada.

  - Banco: dbo.EscalaDia, dbo.EscalaPessoa, dbo.EscalaAviso e as colunas
    whatsapp/nome_aviso de dbo.CadastroColaboradores, lidas em SQL cru (sem
    model no Prisma; tabelas criadas à mão por sql/09_escala_aviso.sql e
    sql/12_escala_tela.sql). Leitura sempre limitada a uma semana (índice
    IX_EscalaDia_data e índice único de EscalaAviso). O movel vem de
    EscalaPessoa quando a pessoa tem linha lá (senão, o de EscalaDia) e pessoa
    inativa em EscalaPessoa fica fora dos avisos.
  - Runner do assistente (RUNNER_URL + IA_RUNNER_TOKEN no cabeçalho x-ia-token):
    POST /colaborador/enviar para cada pessoa e POST /pessoal/enviar para o
    resumo ao responsável (ESCALA_RESUMO_USUARIO_ID). Espera até 120 s por
    chamada: o runner pode levar 20 + 20 + 60 s com o WAHA, e desistir antes
    faria a passada repetir um envio que saiu.
  - Entre duas mensagens, pausa aleatória de ESCALA_PAUSA_MIN_MS a
    ESCALA_PAUSA_MAX_MS (padrão 5 a 10 s).
  - Uma passada por vez no processo (travaEscala de trava.ts, a mesma do aviso
    ao líder); a passada roda em segundo
    plano e o resultado fica em GET /escala/avisos e no resumo do WhatsApp.
  - Agendamento do sábado (horário de Cuiabá), só com ESCALA_AVISO_ATIVO=true,
    sempre para a segunda-feira seguinte: 8h passada completa; 8h10 a 11h50, de
    10 em 10 min, repetição; 12h última repetição, que emite o aviso
    pessoal.escala.envio_falhou (badge em /pessoal/colaboradores) com quem ficou
    sem receber; se outra passada (semanal ou do líder) ainda estiver rodando
    às 12h, a última roda logo que ela terminar (adiar de trava.ts). O envio manual por POST /escala/avisos/enviar não depende da
    variável.
*/
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AvisosService } from '../common/avisos/avisos.module';
import { adiar, comTrava, travaEscala } from './trava';
import { RESPOSTA_AUTOMATICA, decidirAviso, diasDaSemana, formatarData, hojeCuiaba, segundaSeguinte } from './aviso-regras';
import {
  AvisoLinha,
  CadastroVigente,
  DiaEscala,
  NovaLinha,
  OpcoesPassada,
  PassadaDeps,
  StatusAviso,
  agruparPessoas,
  chave,
  escolherPessoas,
  executarPassada,
  statusDoRunner,
} from './passada';

const TEMPO_RUNNER_MS = 120_000;
const FUSO = { timeZone: 'America/Cuiaba' };

/** Violação do índice único no SQL Server (2601/2627): outra passada já gravou a pessoa. */
export const ehDuplicada = (e: any) => /\b(2601|2627)\b/.test(`${e?.meta?.code ?? ''} ${e?.message ?? ''}`);

@Injectable()
export class EscalaAvisoService {
  private readonly logger = new Logger('EscalaAviso');
  /** Resumo que o runner não entregou; vai de novo na passada seguinte. */
  readonly estado: PassadaDeps['estado'] = { resumoPendente: null };

  constructor(
    private readonly prisma: PrismaService,
    private readonly avisos: AvisosService,
  ) {}

  /* ============================== BANCO ============================== */

  readonly repo: PassadaDeps['repo'] = {
    /**
     * Dias da semana; vazio quando a escala da semana não foi carregada (nenhuma
     * linha com pela_tela = 0). Linha lançada pela tela numa semana sem carga
     * não conta como escala carregada, nem aqui nem no aviso ao líder.
     */
    diasDaSemana: (semana) => {
      const dias = diasDaSemana(semana);
      return this.prisma.$queryRaw<DiaEscala[]>(Prisma.sql`
        SELECT d.matricula, d.nome, CONVERT(char(10), d.data, 23) AS data, d.codigo, COALESCE(p.movel, d.movel) AS movel
        FROM dbo.EscalaDia d
        LEFT JOIN dbo.EscalaPessoa p ON p.matricula = d.matricula AND p.nome = d.nome
        WHERE d.data >= CAST(${dias[0]} AS date) AND d.data <= CAST(${dias[6]} AS date)
          AND (p.ativo IS NULL OR p.ativo = 1)
          AND EXISTS (
            SELECT 1 FROM dbo.EscalaDia c
            WHERE c.data >= CAST(${dias[0]} AS date) AND c.data <= CAST(${dias[6]} AS date) AND c.pela_tela = 0)`);
    },

    cadastroVigente: () =>
      this.prisma.$queryRaw<CadastroVigente[]>(Prisma.sql`
        SELECT id, matricula, UPPER(LTRIM(RTRIM(nome))) AS nome, NULLIF(LTRIM(RTRIM(whatsapp)), '') AS whatsapp, nome_aviso
        FROM dbo.CadastroColaboradores
        WHERE vigencia_final IS NULL AND ativo = 1`),

    avisosDaSemana: (semana) =>
      this.prisma.$queryRaw<AvisoLinha[]>(Prisma.sql`
        SELECT id, matricula, nome, status
        FROM dbo.EscalaAviso WHERE semana = CAST(${semana} AS date)`),

    inserirPendente: async (l) => {
      try {
        const rows = await this.prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
          INSERT INTO dbo.EscalaAviso (matricula, nome, semana, tipo, status, texto)
          OUTPUT INSERTED.id
          SELECT ${l.matricula}, ${l.nome}, CAST(${l.semana} AS date), ${l.tipo}, 'pendente', ${l.texto ?? null}
          WHERE NOT EXISTS (
            SELECT 1 FROM dbo.EscalaAviso
            WHERE matricula = ${l.matricula} AND nome = ${l.nome} AND semana = CAST(${l.semana} AS date))`);
        return rows.length ? Number(rows[0].id) : false;
      } catch (e) {
        if (ehDuplicada(e)) return false;
        throw e;
      }
    },

    reivindicar: async (id, anterior) =>
      (await this.prisma.$executeRaw(Prisma.sql`
        UPDATE dbo.EscalaAviso SET status = 'pendente', tentativas = tentativas + 1
        WHERE id = ${id} AND status = ${anterior}`)) > 0,

    atualizar: async (id, { status, detalhe, enviado }) => {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE dbo.EscalaAviso
        SET status = ${status}, detalhe = ${detalhe},
            enviado_em = CASE WHEN ${enviado ? 1 : 0} = 1 THEN GETDATE() ELSE enviado_em END
        WHERE id = ${id}`);
    },

    inserirSemEnvio: async (l: NovaLinha) => {
      try {
        return (await this.prisma.$executeRaw(Prisma.sql`
          INSERT INTO dbo.EscalaAviso (matricula, nome, semana, tipo, status)
          SELECT ${l.matricula}, ${l.nome}, CAST(${l.semana} AS date), ${l.tipo}, ${l.status as StatusAviso}
          WHERE NOT EXISTS (
            SELECT 1 FROM dbo.EscalaAviso
            WHERE matricula = ${l.matricula} AND nome = ${l.nome} AND semana = CAST(${l.semana} AS date))`)) > 0;
      } catch (e) {
        if (ehDuplicada(e)) return false;
        throw e;
      }
    },
  };

  /** Avisos gravados da semana, para a tela e a conferência. */
  listar(semana: string) {
    return this.prisma.$queryRaw<any[]>(Prisma.sql`
      SELECT id, matricula, nome, CONVERT(char(10), semana, 23) AS semana, tipo, status,
             detalhe, texto, tentativas, criado_em, enviado_em
      FROM dbo.EscalaAviso WHERE semana = CAST(${semana} AS date)
      ORDER BY nome`);
  }

  /* ============================== RUNNER ============================== */

  /** RUNNER_URL e IA_RUNNER_TOKEN preenchidos. */
  runnerConfigurado() {
    return !!process.env.RUNNER_URL && !!process.env.IA_RUNNER_TOKEN;
  }

  private async postRunner(rota: string, corpo: unknown) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TEMPO_RUNNER_MS);
    try {
      const resp = await fetch(`${process.env.RUNNER_URL!.replace(/\/+$/, '')}${rota}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ia-token': process.env.IA_RUNNER_TOKEN ?? '' },
        body: JSON.stringify(corpo),
        signal: ctrl.signal,
      });
      const json: any = await resp.json().catch(() => null);
      return { status: resp.status, erro: json?.erro ?? json?.error };
    } finally {
      clearTimeout(t);
    }
  }

  readonly runner: PassadaDeps['runner'] = {
    enviarColaborador: (corpo) => this.postRunner('/colaborador/enviar', corpo),
    enviarResumo: async (texto) =>
      (await this.postRunner('/pessoal/enviar', { usuario_id: process.env.ESCALA_RESUMO_USUARIO_ID, texto })).status === 200,
  };

  pausa() {
    const min = Number(process.env.ESCALA_PAUSA_MIN_MS ?? 5000);
    const max = Math.max(min, Number(process.env.ESCALA_PAUSA_MAX_MS ?? 10000));
    return new Promise<void>((r) => setTimeout(r, min + Math.random() * (max - min)));
  }

  /* ============================== PASSADA ============================== */

  /** O que cada pessoa receberia na semana, sem enviar nem gravar. */
  async previa(semana: string) {
    const [dias, cadastro] = await Promise.all([this.repo.diasDaSemana(semana), this.repo.cadastroVigente()]);
    const porChave = new Map(cadastro.map((c) => [chave(c.matricula, c.nome), c]));
    return [...agruparPessoas(dias)].map(([k, p]) => {
      const cad = porChave.get(k);
      const d = decidirAviso({ nome: p.nome, nome_aviso: cad?.nome_aviso, movel: p.movel }, semana, p.codigos, hojeCuiaba() >= semana);
      return {
        matricula: p.matricula,
        nome: p.nome,
        tipo: d.tipo,
        envia: d.envia,
        texto: d.envia ? d.texto : null,
        motivo: d.envia ? null : d.tipo,
        cadastro_vigente: !!cad,
        tem_whatsapp: !!cad?.whatsapp,
      };
    });
  }

  /** Resolve os nomes pedidos num envio só para alguns contra a escala da semana (ver escolherPessoas). */
  async escolher(semana: string, termos: string[]) {
    const pessoas = agruparPessoas(await this.repo.diasDaSemana(semana));
    const { chaves, problemas } = escolherPessoas(pessoas, termos);
    return { chaves, problemas, nomes: chaves.map((k) => pessoas.get(k)!.nome) };
  }

  /* ============================== ENVIO INDIVIDUAL ============================== */

  /** Uma pessoa do cadastro (id da tela de colaboradores) na semana: o aviso que caberia a ela e o último envio gravado. */
  private async individual(id: number, semana: string) {
    const [cad] = await this.prisma.$queryRaw<CadastroVigente[]>(Prisma.sql`
      SELECT id, matricula, UPPER(LTRIM(RTRIM(nome))) AS nome, NULLIF(LTRIM(RTRIM(whatsapp)), '') AS whatsapp, nome_aviso
      FROM dbo.CadastroColaboradores WHERE id = ${id}`);
    if (!cad) throw new NotFoundException({ error: 'COLABORADOR_NAO_ENCONTRADO', message: 'Colaborador não encontrado.' });
    const p = agruparPessoas(await this.repo.diasDaSemana(semana)).get(chave(cad.matricula, cad.nome));
    const decisao = p ? decidirAviso({ nome: p.nome, nome_aviso: cad.nome_aviso, movel: p.movel }, semana, p.codigos, hojeCuiaba() >= semana) : null;
    // O aviso é gravado com a matrícula e o nome da escala (os mesmos da passada do sábado).
    const [ultimo] = !p ? [] : await this.prisma.$queryRaw<{ id: number; status: StatusAviso; enviado_em: Date | null }[]>(Prisma.sql`
      SELECT id, status, enviado_em FROM dbo.EscalaAviso
      WHERE matricula = ${p.matricula} AND nome = ${p.nome} AND semana = CAST(${semana} AS date)`);
    return { cad, p, decisao, ultimo: ultimo ?? null };
  }

  /**
   * Prévia do aviso de uma pessoa, para a janela de confirmação da tela.
   * `motivo` quando não há o que enviar: sem_escala (pessoa fora da escala da
   * semana), ferias, sem_folga ou folga_fixa.
   */
  async previaIndividual(id: number, semana: string) {
    const { cad, decisao, ultimo } = await this.individual(id, semana);
    return {
      semana,
      nome: cad.nome,
      envia: !!decisao?.envia,
      texto: decisao?.envia ? decisao.texto : null,
      motivo: decisao?.envia ? null : decisao?.tipo ?? 'sem_escala',
      ultimo: ultimo ? { status: ultimo.status, enviado_em: ultimo.enviado_em } : null,
    };
  }

  /**
   * Envia agora o aviso da semana a uma pessoa (botão da tela de colaboradores)
   * e grava o resultado em EscalaAviso. É decisão de quem clicou: manda mesmo
   * que a pessoa já tenha recebido o aviso da semana. Gravado como enviado, a
   * passada do sábado da mesma semana não manda de novo.
   */
  async enviarIndividual(id: number, semana: string) {
    const { cad, p, decisao, ultimo } = await this.individual(id, semana);
    if (!p || !decisao?.envia) {
      throw new BadRequestException({ error: 'SEM_AVISO', message: 'Não há aviso de escala para este colaborador na semana.' });
    }
    if (!cad.whatsapp) throw new BadRequestException({ error: 'SEM_WHATSAPP', message: 'Colaborador sem WhatsApp no cadastro.' });
    if (!this.runnerConfigurado()) {
      throw new BadRequestException({ error: 'RUNNER_NAO_CONFIGURADO', message: 'RUNNER_URL e IA_RUNNER_TOKEN não configurados.' });
    }
    let resultado: ReturnType<typeof statusDoRunner>;
    try {
      resultado = statusDoRunner(
        await this.runner.enviarColaborador({ telefone: cad.whatsapp, texto: decisao.texto, resposta: RESPOSTA_AUTOMATICA, registrar_resposta: true }),
      );
    } catch (e: any) {
      resultado = { status: 'erro', detalhe: String(e?.message ?? e).slice(0, 500) };
    }
    const { status, detalhe } = resultado;
    const enviado = status === 'enviado' ? 1 : 0;
    if (ultimo) {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE dbo.EscalaAviso
        SET tipo = ${decisao.tipo}, texto = ${decisao.texto}, status = ${status}, detalhe = ${detalhe}, tentativas = tentativas + 1,
            enviado_em = CASE WHEN ${enviado} = 1 THEN GETDATE() ELSE enviado_em END
        WHERE id = ${ultimo.id}`);
    } else {
      try {
        await this.prisma.$executeRaw(Prisma.sql`
          INSERT INTO dbo.EscalaAviso (matricula, nome, semana, tipo, status, detalhe, texto, enviado_em)
          VALUES (${p.matricula}, ${p.nome}, CAST(${semana} AS date), ${decisao.tipo}, ${status}, ${detalhe}, ${decisao.texto},
                  CASE WHEN ${enviado} = 1 THEN GETDATE() END)`);
      } catch (e) {
        if (!ehDuplicada(e)) throw e; // a passada gravou a pessoa no meio do envio: a mensagem saiu, a linha é dela
      }
    }
    this.logger.log(`Envio individual da semana ${semana} para ${cad.nome}: ${status}`);
    return { status, detalhe };
  }

  /** Dispara a passada em segundo plano; outra em curso → 409. */
  iniciarPassada(opcoes: OpcoesPassada) {
    if (travaEscala.ocupada) {
      throw new ConflictException({ error: 'PASSADA_EM_ANDAMENTO', message: 'Já existe um envio da escala em andamento.' });
    }
    const deps: PassadaDeps = {
      repo: this.repo,
      runner: this.runner,
      pausa: () => this.pausa(),
      telefoneTeste: process.env.ESCALA_TESTE_TELEFONE || null,
      hoje: hojeCuiaba(),
      estado: this.estado,
      avisarFalha: (semana, nomes) =>
        this.avisos.emitir('escala.envio_falhou', {
          ref: semana,
          tela: '/pessoal/colaboradores',
          canais: ['badge'],
          vars: { semana: formatarData(semana), total: nomes.length, nomes: nomes.join(', ') },
        }),
    };
    void comTrava(() =>
      executarPassada(deps, opcoes)
        .then((r) => this.logger.log(`Passada ${opcoes.modo}${opcoes.teste ? ' (teste)' : ''} da semana ${r.semana}: ${r.tratados} tratados`))
        .catch((e) => this.logger.error(`Passada da semana ${opcoes.semana} falhou: ${e instanceof Error ? e.message : String(e)}`)),
    );
  }

  /* ============================== AGENDA DO SÁBADO ============================== */

  @Cron('0 8 * * 6', FUSO)
  sabadoCompleta() {
    this.estado.resumoPendente = null;
    this.agendada('completa');
  }

  @Cron('10-50/10 8 * * 6', FUSO)
  sabadoRepeticao8h() {
    this.agendada('repeticao');
  }

  @Cron('*/10 9-11 * * 6', FUSO)
  sabadoRepeticao() {
    this.agendada('repeticao');
  }

  @Cron('0 12 * * 6', FUSO)
  sabadoUltima() {
    this.agendada('repeticao', true);
  }

  /** Passada agendada para a segunda seguinte; desligada sem ESCALA_AVISO_ATIVO=true. */
  private agendada(modo: OpcoesPassada['modo'], ultima = false) {
    if (process.env.ESCALA_AVISO_ATIVO !== 'true') return;
    const semana = segundaSeguinte(hojeCuiaba());
    if (!this.runnerConfigurado()) {
      this.logger.warn(`Passada agendada da semana ${semana} pulada: RUNNER_URL/IA_RUNNER_TOKEN ausentes`);
      return;
    }
    if (travaEscala.ocupada) {
      if (ultima) adiar(() => this.iniciarPassada({ semana, modo, ultima }));
      this.logger.log(`Passada agendada (${modo}) da semana ${semana} ${ultima ? 'adiada' : 'pulada'}: outra em andamento`);
      return;
    }
    this.iniciarPassada({ semana, modo, ultima });
  }
}
