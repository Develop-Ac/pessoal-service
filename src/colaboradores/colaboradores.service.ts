import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { hojeCuiaba } from '../escala/aviso-regras';
import { incluirNaEscala } from '../escala/escala-tela.service';
import { semAcento } from '../escala/passada';
import { renomearChaveEscala } from '../escala/renomear-chave';
import { PrismaService } from '../prisma/prisma.service';
import {
  AtualizarColaboradorDto,
  CriarColaboradorDto,
  ListarColaboradoresQuery,
} from './colaboradores.dto';
import { CpfInvalido, digitosCpf, normalizarCpf } from './cpf';
import { WhatsappInvalido, normalizarWhatsapp } from './whatsapp';

/** Campos de percentual por canal (somam 100% quando RATEIO_FIXO). */
const CAMPOS_PERCENTUAL = [
  'percentual_atacado',
  'percentual_varejo',
  'percentual_servico',
  'percentual_varejo_servico',
  'percentual_corporativo',
] as const;

type ColaboradorRow = Prisma.CadastroColaboradoresGetPayload<{}>;
type Vigente = Pick<ColaboradorRow, 'id' | 'matricula' | 'nome' | 'cpf' | 'origem_manual'>;

@Injectable()
export class ColaboradoresService {
  constructor(private readonly prisma: PrismaService) {}

  /** Converte Decimal/Date do Prisma para tipos JSON simples. */
  private serializar(c: ColaboradorRow) {
    const num = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));
    return {
      id: c.id,
      matricula: c.matricula,
      nome: c.nome,
      departamento_folha: c.departamento_folha,
      cpf: c.cpf,
      centro_custo_padrao: c.centro_custo_padrao,
      tipo_alocacao: c.tipo_alocacao,
      percentual_atacado: num(c.percentual_atacado),
      percentual_varejo: num(c.percentual_varejo),
      percentual_servico: num(c.percentual_servico),
      percentual_varejo_servico: num(c.percentual_varejo_servico),
      percentual_corporativo: num(c.percentual_corporativo),
      ativo: c.ativo,
      observacao: c.observacao,
      whatsapp: c.whatsapp,
      nome_aviso: c.nome_aviso,
      origem_manual: c.origem_manual,
      vigencia_inicial: c.vigencia_inicial,
      vigencia_final: c.vigencia_final,
      data_cadastro: c.data_cadastro,
      data_atualizacao: c.data_atualizacao,
    };
  }

  async listar(q: ListarColaboradoresQuery) {
    const where: Prisma.CadastroColaboradoresWhereInput = {};

    if (q.ativo !== undefined) where.ativo = q.ativo;
    // Por padrão lista apenas registros vigentes, salvo quando vigentes=false.
    if (q.vigentes !== false) where.vigencia_final = null;
    if (q.semAlocacao) where.tipo_alocacao = null;
    if (q.busca && q.busca.trim()) {
      const termo = q.busca.trim();
      where.OR = [
        { nome: { contains: termo } },
        { matricula: { contains: termo } },
      ];
    }

    const lista = await this.prisma.cadastroColaboradores.findMany({
      where,
      orderBy: [{ nome: 'asc' }],
    });
    return lista.map((c) => this.serializar(c));
  }

  async obter(id: number) {
    const c = await this.prisma.cadastroColaboradores.findUnique({
      where: { id },
    });
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    return this.serializar(c);
  }

  /** WhatsApp no formato gravado; inválido vira 400. */
  private whatsapp(valor: string | null | undefined) {
    try {
      return normalizarWhatsapp(valor);
    } catch (e) {
      if (!(e instanceof WhatsappInvalido)) throw e;
      throw new BadRequestException({
        error: 'WHATSAPP_INVALIDO',
        message: 'WhatsApp inválido: informe DDD e número (10 ou 11 dígitos).',
      });
    }
  }

  /** Nome no formato gravado (maiúsculas, sem acento); vazio vira 400. */
  private nome(valor: string) {
    const nome = semAcento(valor);
    if (!nome) {
      throw new BadRequestException({
        error: 'NOME_OBRIGATORIO',
        message: 'Nome: informe o nome completo.',
      });
    }
    return nome;
  }

  /** CPF no formato gravado (000.000.000-00); inválido vira 400. */
  private cpf(valor: string) {
    try {
      return normalizarCpf(valor);
    } catch (e) {
      if (!(e instanceof CpfInvalido)) throw e;
      throw new BadRequestException({ error: 'CPF_INVALIDO', message: e.message });
    }
  }

  /**
   * Cadastros vigentes e ativos, com trava até o fim da transação. A tabela não
   * tem índice único: com a trava, gravações simultâneas (inclusive a da folha)
   * ficam em fila, e o que for lido depois dela já é o dado final da anterior.
   */
  private travarVigentes(tx: Prisma.TransactionClient) {
    return tx.$queryRaw<Vigente[]>(Prisma.sql`
      SELECT id, matricula, nome, cpf, origem_manual FROM dbo.CadastroColaboradores WITH (UPDLOCK, HOLDLOCK)
      WHERE vigencia_final IS NULL AND ativo = 1`);
  }

  /** 409 se a matrícula ou o CPF já é de um dos outros cadastros vigentes e ativos. */
  private exigirSemDuplicidade(
    outros: Vigente[],
    alvo: { matricula?: string | null; cpf?: string | null },
  ) {
    const matricula = alvo.matricula?.trim();
    const mesmaMatricula = matricula && outros.find((l) => l.matricula?.trim() === matricula);
    if (mesmaMatricula) {
      throw new ConflictException({
        error: 'MATRICULA_JA_CADASTRADA',
        message: `Matrícula ${matricula} já está no cadastro de ${mesmaMatricula.nome}.`,
      });
    }
    const cpf = digitosCpf(alvo.cpf);
    const mesmoCpf = cpf && outros.find((l) => digitosCpf(l.cpf) === cpf);
    if (mesmoCpf) {
      throw new ConflictException({
        error: 'CPF_JA_CADASTRADO',
        message: `CPF já está no cadastro de ${mesmoCpf.nome} (matrícula ${mesmoCpf.matricula?.trim() || 'não informada'}).`,
      });
    }
  }

  /**
   * Cadastro feito pelo RH (origem_manual = 1), sem alocação nem departamento,
   * que vêm depois. Com equipe, a pessoa entra na escala na mesma transação:
   * ou grava os dois, ou nenhum.
   */
  async criar(dto: CriarColaboradorDto) {
    const nome = this.nome(dto.nome);
    const { matricula, equipe_id } = dto;
    const cpf = this.cpf(dto.cpf);
    const whatsapp = this.whatsapp(dto.whatsapp);

    const criado = await this.prisma.$transaction(async (tx) => {
      this.exigirSemDuplicidade(await this.travarVigentes(tx), { matricula, cpf });
      if (equipe_id != null) {
        await incluirNaEscala(tx, {
          matricula,
          nome,
          equipe_id,
          funcao: dto.funcao,
          movel: dto.movel ?? false,
        });
      }
      return tx.cadastroColaboradores.create({
        data: {
          matricula,
          nome,
          departamento_folha: null,
          cpf,
          centro_custo_padrao: null,
          tipo_alocacao: null,
          percentual_atacado: new Prisma.Decimal(0),
          percentual_varejo: new Prisma.Decimal(0),
          percentual_servico: new Prisma.Decimal(0),
          percentual_varejo_servico: new Prisma.Decimal(0),
          percentual_corporativo: new Prisma.Decimal(0),
          ativo: true,
          observacao: null,
          whatsapp,
          nome_aviso: dto.nome_aviso?.trim() || null,
          origem_manual: true,
          data_cadastro: new Date(),
          vigencia_inicial: hojeCuiaba().slice(0, 7),
          vigencia_final: null,
        },
      });
    });
    return this.serializar(criado);
  }

  /**
   * Nome, matrícula e CPF que mudam de fato, já no formato gravado. Só o
   * cadastro manual aceita a correção; depois de confirmado, vale a folha.
   */
  private correcaoIdentificacao(atual: ColaboradorRow, dto: AtualizarColaboradorDto) {
    const correcao: { nome?: string; matricula?: string; cpf?: string } = {};
    if (dto.nome == null && dto.matricula == null && dto.cpf == null) return correcao;
    if (!atual.origem_manual) {
      throw new BadRequestException({
        error: 'CADASTRO_CONFIRMADO',
        message: 'Cadastro já confirmado pela folha: nome, matrícula e CPF não mudam mais.',
      });
    }
    if (dto.nome != null) {
      const nome = this.nome(dto.nome);
      if (nome !== atual.nome) correcao.nome = nome;
    }
    if (dto.matricula != null && dto.matricula !== atual.matricula?.trim())
      correcao.matricula = dto.matricula;
    if (dto.cpf != null) {
      const cpf = this.cpf(dto.cpf);
      if (cpf !== atual.cpf) correcao.cpf = cpf;
    }
    return correcao;
  }

  /**
   * Dados da linha que a folha criou para a mesma pessoa, levados para o cadastro
   * manual, que fica com o id, o WhatsApp e o nome no aviso dele. O rateio da
   * folha só entra se o manual ficar sem alocação.
   */
  private dadosDaFolha(
    folha: ColaboradorRow,
    atual: ColaboradorRow,
    data: Prisma.CadastroColaboradoresUpdateInput,
  ): Prisma.CadastroColaboradoresUpdateInput {
    const final = { ...atual, ...data };
    const rateio = {
      tipo_alocacao: folha.tipo_alocacao,
      centro_custo_padrao: folha.centro_custo_padrao,
      ...Object.fromEntries(CAMPOS_PERCENTUAL.map((c) => [c, folha[c]])),
    };
    return {
      matricula: folha.matricula,
      nome: folha.nome,
      cpf: folha.cpf,
      departamento_folha: folha.departamento_folha,
      vigencia_inicial: folha.vigencia_inicial,
      origem_manual: false,
      whatsapp: final.whatsapp || folha.whatsapp,
      nome_aviso: final.nome_aviso || folha.nome_aviso,
      observacao: final.observacao || folha.observacao,
      ...(final.tipo_alocacao ? {} : rateio),
    };
  }

  /**
   * Correção de nome, matrícula ou CPF e reativação dependem dos outros cadastros:
   * travam os vigentes antes de ler a linha, para não gravar sobre o que a
   * importação da folha acabou de confirmar.
   */
  async atualizar(id: number, dto: AtualizarColaboradorDto) {
    const comTrava =
      dto.nome != null || dto.matricula != null || dto.cpf != null || dto.ativo === true;
    const atualizado = comTrava
      ? await this.prisma.$transaction(async (tx) =>
          this.gravarAtualizacao(tx, id, dto, await this.travarVigentes(tx)),
        )
      : await this.gravarAtualizacao(this.prisma, id, dto, []);
    return this.serializar(atualizado);
  }

  private async gravarAtualizacao(
    db: PrismaClient | Prisma.TransactionClient,
    id: number,
    dto: AtualizarColaboradorDto,
    vigentes: Vigente[],
  ): Promise<ColaboradorRow> {
    const atual = await db.cadastroColaboradores.findUnique({
      where: { id },
    });
    if (!atual) throw new NotFoundException('Colaborador não encontrado.');
    const correcao = this.correcaoIdentificacao(atual, dto);

    // Monta o estado final mesclando valores atuais + alterações recebidas,
    // para validar a regra de soma considerando o registro completo.
    const merge = (
      campo: (typeof CAMPOS_PERCENTUAL)[number],
    ): number => {
      const recebido = (dto as any)[campo];
      if (recebido !== undefined) return Number(recebido);
      const atualVal = (atual as any)[campo] as Prisma.Decimal | null;
      return atualVal == null ? 0 : Number(atualVal);
    };

    const tipoFinal =
      dto.tipo_alocacao !== undefined ? dto.tipo_alocacao : atual.tipo_alocacao;

    if (tipoFinal === 'RATEIO_FIXO') {
      const soma = CAMPOS_PERCENTUAL.reduce((acc, c) => acc + merge(c), 0);
      // Tolerância para arredondamento de decimais (2 casas).
      if (Math.abs(soma - 100) > 0.01) {
        throw new BadRequestException({
          error: 'PERCENTUAIS_INVALIDOS',
          message: `Para tipo_alocacao=RATEIO_FIXO a soma dos percentuais deve ser 100%. Soma atual: ${soma.toFixed(2)}%.`,
        });
      }
    }

    const data: Prisma.CadastroColaboradoresUpdateInput = {
      ...correcao,
      data_atualizacao: new Date(),
    };
    if (dto.centro_custo_padrao !== undefined)
      data.centro_custo_padrao = dto.centro_custo_padrao;
    if (dto.tipo_alocacao !== undefined) data.tipo_alocacao = dto.tipo_alocacao;
    if (dto.ativo !== undefined) data.ativo = dto.ativo;
    if (dto.observacao !== undefined) data.observacao = dto.observacao;
    if (dto.whatsapp !== undefined) data.whatsapp = this.whatsapp(dto.whatsapp);
    if (dto.nome_aviso !== undefined)
      data.nome_aviso = dto.nome_aviso?.trim() || null;
    for (const campo of CAMPOS_PERCENTUAL) {
      const v = (dto as any)[campo];
      if (v !== undefined) (data as any)[campo] = new Prisma.Decimal(v);
    }

    const outros = vigentes.filter((v) => v.id !== id);
    if (dto.ativo && !atual.ativo && atual.vigencia_final == null) {
      this.exigirSemDuplicidade(outros, { ...atual, ...correcao });
    }
    if (!Object.keys(correcao).length) {
      return db.cadastroColaboradores.update({ where: { id }, data });
    }

    // Matrícula e CPF corrigidos iguais aos de uma linha confirmada: é a linha que
    // a folha criou enquanto o CPF divergia. As duas viram uma, no cadastro manual.
    const corrigido = { ...atual, ...correcao };
    const daFolha = outros.find(
      (o) =>
        !o.origem_manual &&
        !!digitosCpf(o.cpf) &&
        digitosCpf(o.cpf) === digitosCpf(corrigido.cpf) &&
        o.matricula?.trim() === corrigido.matricula?.trim(),
    );
    this.exigirSemDuplicidade(outros.filter((o) => o !== daFolha), correcao);

    // A escala liga pela matrícula + nome: muda junto com o cadastro, ou nada muda.
    const { conflito } = await renomearChaveEscala(db, atual, daFolha ?? corrigido);
    if (conflito) {
      throw new ConflictException({
        error: 'CHAVE_ESCALA_EM_USO',
        message: `Escala: já existe outra pessoa como ${conflito}. Nada foi alterado.`,
      });
    }
    if (daFolha) {
      const folha = await db.cadastroColaboradores.update({
        where: { id: daFolha.id },
        data: { ativo: false, data_atualizacao: new Date() },
      });
      Object.assign(data, this.dadosDaFolha(folha, atual, data));
    }
    return db.cadastroColaboradores.update({ where: { id }, data });
  }
}
