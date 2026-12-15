/*
  Aviso diário ao líder pelo WhatsApp: banco, agenda e disparo da passada
  (regras e envio em passada-lider.ts).

  - Banco: dbo.EscalaEquipe (só movel = 1), dbo.EscalaPessoa (só ativas),
    dbo.EscalaEquipeLider e dbo.EscalaAvisoLider (uma linha por equipe, dia e
    líder; índice único UX_EscalaAvisoLider_equipe_data_lider), em SQL cru
    (tabelas criadas à mão por sql/12_escala_tela.sql). Escala do dia, cadastro
    vigente, runner e pausa são os do aviso semanal (EscalaAvisoService).
  - Uma passada por vez no processo: a trava (travaEscala de trava.ts) é a mesma
    do aviso semanal.
  - Agenda (horário de Cuiabá), só com ESCALA_LIDER_ATIVO=true, de segunda a
    sábado, para o dia corrente: 7h passada completa; 7h10 a 7h40, de 10 em 10
    min, repetição; 7h50 última repetição, que emite o aviso
    pessoal.escala.lider_falhou (badge em /pessoal/escala) com o que não foi
    enviado. Passada agendada que encontra outra em curso não roda (fica no log),
    exceto a última, que roda logo que a outra terminar (adiar de trava.ts).
    O envio manual por POST /escala/lideres/enviar não depende da variável.
*/
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AvisosService } from '../common/avisos/avisos.module';
import { adiar, comTrava, travaEscala } from './trava';
import { formatarData, hojeCuiaba, segundaDaSemana } from './aviso-regras';
import { chave } from './passada';
import { decidirAvisoLider, executarPassadaLider, textoLider, type AvisoLiderLinha, type EquipeMovel, type OpcoesPassadaLider, type PassadaLiderDeps } from './passada-lider';
import { EscalaAvisoService, ehDuplicada } from './escala-aviso.service';

const FUSO = { timeZone: 'America/Cuiaba' };

@Injectable()
export class EscalaLiderService {
  private readonly logger = new Logger('EscalaLider');

  constructor(
    private readonly prisma: PrismaService,
    private readonly avisos: AvisosService,
    private readonly aviso: EscalaAvisoService,
  ) {}

  /* ============================== BANCO ============================== */

  readonly repo: PassadaLiderDeps['repo'] = {
    diasDaSemana: (semana) => this.aviso.repo.diasDaSemana(semana),
    cadastroVigente: () => this.aviso.repo.cadastroVigente(),

    equipesMoveis: async () => {
      const [pessoas, lideres] = await Promise.all([
        this.prisma.$queryRaw<{ id: number; equipe: string; matricula: string | null; nome: string | null }[]>(Prisma.sql`
          SELECT e.id, e.nome AS equipe, p.matricula, p.nome
          FROM dbo.EscalaEquipe e
          LEFT JOIN dbo.EscalaPessoa p ON p.equipe_id = e.id AND p.ativo = 1
          WHERE e.movel = 1
          ORDER BY e.ordem, e.nome`),
        this.prisma.$queryRaw<{ equipe_id: number; matricula: string; nome: string }[]>(Prisma.sql`
          SELECT l.equipe_id, l.matricula, l.nome
          FROM dbo.EscalaEquipeLider l
          JOIN dbo.EscalaEquipe e ON e.id = l.equipe_id
          WHERE e.movel = 1`),
      ]);
      const equipes = new Map<number, EquipeMovel>();
      for (const r of pessoas) {
        const e = equipes.get(r.id) ?? { id: r.id, nome: r.equipe, pessoas: [], lideres: [] };
        equipes.set(r.id, e);
        if (r.matricula && r.nome) e.pessoas.push({ matricula: r.matricula, nome: r.nome });
      }
      for (const l of lideres) equipes.get(l.equipe_id)?.lideres.push({ matricula: l.matricula, nome: l.nome });
      return [...equipes.values()];
    },

    avisosDoDia: (data) =>
      this.prisma.$queryRaw<AvisoLiderLinha[]>(Prisma.sql`
        SELECT id, equipe_id, matricula, nome, status
        FROM dbo.EscalaAvisoLider WHERE data = CAST(${data} AS date)`),

    inserirPendente: async (l) => {
      try {
        const rows = await this.prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
          INSERT INTO dbo.EscalaAvisoLider (equipe_id, data, matricula, nome, status, texto)
          OUTPUT INSERTED.id
          SELECT ${l.equipe_id}, CAST(${l.data} AS date), ${l.matricula}, ${l.nome}, 'pendente', ${l.texto}
          WHERE NOT EXISTS (
            SELECT 1 FROM dbo.EscalaAvisoLider
            WHERE equipe_id = ${l.equipe_id} AND data = CAST(${l.data} AS date)
              AND matricula = ${l.matricula} AND nome = ${l.nome})`);
        return rows.length ? Number(rows[0].id) : false;
      } catch (e) {
        if (ehDuplicada(e)) return false;
        throw e;
      }
    },

    reivindicar: async (id, anterior) =>
      (await this.prisma.$executeRaw(Prisma.sql`
        UPDATE dbo.EscalaAvisoLider SET status = 'pendente', tentativas = tentativas + 1
        WHERE id = ${id} AND status = ${anterior}`)) > 0,

    atualizar: async (id, { status, detalhe, enviado }) => {
      await this.prisma.$executeRaw(Prisma.sql`
        UPDATE dbo.EscalaAvisoLider
        SET status = ${status}, detalhe = ${detalhe},
            enviado_em = CASE WHEN ${enviado ? 1 : 0} = 1 THEN SYSDATETIME() ELSE enviado_em END
        WHERE id = ${id}`);
    },
  };

  /* ============================== PASSADA ============================== */

  /** O que cada líder de equipe móvel receberia no dia, sem enviar nem gravar. */
  async previa(data: string) {
    const [dias, equipes, cadastro] = await Promise.all([
      this.repo.diasDaSemana(segundaDaSemana(data)),
      this.repo.equipesMoveis(),
      this.repo.cadastroVigente(),
    ]);
    const codigos = new Map(dias.filter((d) => d.data === data).map((d) => [chave(d.matricula, d.nome), d.codigo]));
    const porChave = new Map(cadastro.map((c) => [chave(c.matricula, c.nome), c]));
    return {
      data,
      escala_carregada: dias.length > 0,
      equipes: equipes.map((e) => {
        const d = decidirAvisoLider(e.nome, e.pessoas.map((p) => ({ nome: p.nome, codigo: codigos.get(chave(p.matricula, p.nome)) ?? '' })), data);
        return {
          id: e.id,
          equipe: e.nome,
          envia: d.envia && dias.length > 0,
          motivo: !dias.length ? 'escala_nao_carregada' : d.envia ? null : d.motivo,
          lideres: e.lideres.map((l) => {
            const cad = porChave.get(chave(l.matricula, l.nome));
            return {
              matricula: l.matricula,
              nome: l.nome,
              tem_whatsapp: !!cad?.whatsapp,
              texto: d.envia ? textoLider({ nome: l.nome, nome_aviso: cad?.nome_aviso }, d.corpo) : null,
            };
          }),
        };
      }),
    };
  }

  /** Dispara a passada em segundo plano; outra em curso → 409. */
  iniciarPassada(opcoes: OpcoesPassadaLider) {
    if (travaEscala.ocupada) {
      throw new ConflictException({ error: 'PASSADA_EM_ANDAMENTO', message: 'Já existe um envio da escala em andamento.' });
    }
    void this.rodar(opcoes);
  }

  /** Roda com a trava; false quando outra passada está em curso. */
  private rodar(opcoes: OpcoesPassadaLider) {
    const deps: PassadaLiderDeps = {
      repo: this.repo,
      runner: this.aviso.runner,
      pausa: () => this.aviso.pausa(),
      telefoneTeste: process.env.ESCALA_TESTE_TELEFONE || null,
      avisarFalha: (data, falhas) =>
        this.avisos.emitir('escala.lider_falhou', {
          ref: data,
          tela: '/pessoal/escala',
          canais: ['badge'],
          vars: {
            data: formatarData(data),
            total: falhas.length,
            detalhes: falhas.map((f) => [f.equipe, f.lider, f.motivo].filter(Boolean).join(' · ')).join('; '),
          },
        }),
    };
    const rotulo = `Aviso ao líder ${opcoes.modo}${opcoes.ultima ? ' (última)' : ''}${opcoes.teste ? ' (teste)' : ''} de ${opcoes.data}`;
    return comTrava(() =>
      executarPassadaLider(deps, opcoes)
        .then((r) => this.logger.log(`${rotulo}: ${r.tratados} tratados${r.escalaCarregada ? '' : ', escala não carregada'}`))
        .catch((e) => this.logger.error(`${rotulo} falhou: ${e instanceof Error ? e.message : String(e)}`)),
    );
  }

  /* ============================== AGENDA (segunda a sábado) ============================== */

  @Cron('0 7 * * 1-6', FUSO)
  completa() {
    return this.agendada('completa');
  }

  @Cron('10-40/10 7 * * 1-6', FUSO)
  repeticao() {
    return this.agendada('repeticao');
  }

  @Cron('50 7 * * 1-6', FUSO)
  ultima() {
    return this.agendada('repeticao', true);
  }

  /** Passada agendada para hoje; desligada sem ESCALA_LIDER_ATIVO=true. */
  private async agendada(modo: OpcoesPassadaLider['modo'], ultima = false) {
    if (process.env.ESCALA_LIDER_ATIVO !== 'true') return;
    const data = hojeCuiaba();
    if (!this.aviso.runnerConfigurado()) {
      this.logger.warn(`Aviso ao líder de ${data} pulado: RUNNER_URL/IA_RUNNER_TOKEN ausentes`);
      return;
    }
    if (travaEscala.ocupada) {
      if (ultima) adiar(() => this.rodar({ data, modo, ultima }));
      this.logger.log(`Aviso ao líder (${modo}${ultima ? ', última' : ''}) de ${data} ${ultima ? 'adiado' : 'pulado'}: outra passada em andamento`);
      return;
    }
    await this.rodar({ data, modo, ultima });
  }
}
