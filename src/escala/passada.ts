/*
  Passada de envio do aviso semanal da escala pelo WhatsApp.

  Lê a escala da semana (dbo.EscalaDia), liga cada pessoa ao cadastro vigente,
  decide o aviso (aviso-regras) e manda uma mensagem por vez pelo runner
  (POST /colaborador/enviar), registrando o resultado em dbo.EscalaAviso
  (uma linha por pessoa e semana; o índice único impede envio em dobro).

  - Passada completa (sábado 8h ou manual): trata quem ainda não tem linha e
    quem está em erro, sem_telefone ou sem_whatsapp (telefone corrigido).
  - Repetição (8h10 às 12h): quem ficou em erro e quem ainda não tem linha
    (a completa pode ter sido pulada ou interrompida).
  - Depois de FALHAS_SEGUIDAS falhas seguidas do runner (erro ou 504: WAHA ou
    runner fora do ar), o resto da passada não chama o runner: fica em erro
    para a repetição.
  - Runner 504 (WAHA não respondeu ao envio, a mensagem pode ter saído): fica em
    pendente, sem reenvio, e aparece como "envio não confirmado".
  - pendente, enviado, erro_definitivo, ferias, atestado e sem_folga nunca são reenviados.
    ponytail: linha pendente que sobrou de uma queda não é resgatada (reenviar
    poderia duplicar); aparece no resumo como "envio não confirmado".
  - Teste: nada é gravado; toda mensagem e o resumo vão para o telefone de teste,
    inclusive a de quem ainda não tem WhatsApp no cadastro (a linha de teste avisa).

  Banco, runner, pausa e estado entre passadas chegam injetados (deps), para a
  passada ser testada sem banco nem WhatsApp.
*/
import { decidirAviso, formatarData, RESPOSTA_AUTOMATICA, type TipoAviso } from './aviso-regras';

export type StatusAviso =
  | 'pendente' | 'enviado' | 'sem_telefone' | 'sem_whatsapp' | 'erro'
  | 'erro_definitivo' | 'ferias' | 'atestado' | 'sem_folga';

/** Linha de dbo.EscalaDia (só dias que não são de trabalho). */
export interface DiaEscala { matricula: string; nome: string; data: string; codigo: string; movel: boolean | number }
/** Linha vigente de dbo.CadastroColaboradores (nome já em maiúsculas, sem espaço nas pontas). */
/** Linha vigente e ativa de dbo.CadastroColaboradores; whatsapp em branco vem nulo. */
export interface CadastroVigente { id?: number; matricula: string | null; nome: string; whatsapp: string | null; nome_aviso: string | null }
/** Linha de dbo.EscalaAviso. */
export interface AvisoLinha { id: number; matricula: string; nome: string; status: StatusAviso }
export interface NovaLinha { matricula: string; nome: string; semana: string; tipo: TipoAviso; texto?: string; status?: StatusAviso }

export interface PassadaDeps {
  repo: {
    diasDaSemana(semana: string): Promise<DiaEscala[]>;
    cadastroVigente(): Promise<CadastroVigente[]>;
    avisosDaSemana(semana: string): Promise<AvisoLinha[]>;
    /** Grava a linha em pendente e devolve o id; false quando o índice único recusa. */
    inserirPendente(linha: NovaLinha): Promise<number | false>;
    /** Volta a linha para pendente (soma tentativas) se ainda estiver em statusAnterior; false se outra passada pegou. */
    reivindicar(id: number, statusAnterior: StatusAviso): Promise<boolean>;
    atualizar(id: number, dados: { status: StatusAviso; detalhe: string | null; enviado: boolean }): Promise<void>;
    /** Grava ferias/atestado/sem_folga; ignora se já existe. true quando gravou. */
    inserirSemEnvio(linha: NovaLinha): Promise<boolean>;
  };
  runner: {
    /** Lança em falha de conexão ou tempo esgotado. */
    enviarColaborador(corpo: { telefone: string; texto: string; resposta?: string; registrar_resposta: boolean }): Promise<{ status: number; erro?: string }>;
    /** Resumo ao responsável (POST /pessoal/enviar). */
    enviarResumo(texto: string): Promise<boolean>;
  };
  pausa(): Promise<void>;
  telefoneTeste?: string | null;
  /** Hoje em Cuiabá (AAAA-MM-DD): semana já começada muda o texto para "esta semana". */
  hoje?: string;
  estado: { resumoPendente: string | null };
  avisarFalha?(semana: string, nomes: string[]): void;
}

/** `apenas`: chaves (matrícula + nome) de quem entra na passada; sem ele, todos da escala da semana. */
export interface OpcoesPassada { semana: string; modo: 'completa' | 'repeticao'; teste?: boolean; ultima?: boolean; apenas?: string[] }

export interface ResultadoPessoa { nome: string; tipo: TipoAviso; status: StatusAviso | null; detalhe: string | null }

export const REENVIA: Record<OpcoesPassada['modo'], StatusAviso[]> = {
  completa: ['erro', 'sem_telefone', 'sem_whatsapp'],
  repeticao: ['erro'],
};

/** Erros seguidos do runner que encerram as chamadas da passada. */
export const FALHAS_SEGUIDAS = 3;

/** Teto de caracteres do texto em POST /colaborador/enviar do runner (acima disso ele responde 400). */
export const LIMITE_TEXTO_RUNNER = 1000;

export const MOTIVOS: Partial<Record<StatusAviso, string>> = {
  sem_telefone: 'sem WhatsApp cadastrado',
  sem_whatsapp: 'número sem WhatsApp',
  erro: 'falha no envio',
  erro_definitivo: 'envio recusado',
  sem_folga: 'sem folga na escala',
  pendente: 'envio não confirmado',
};

const up = (s: string | null | undefined) => (s ?? '').trim().toUpperCase();
/** Liga escala, cadastro e aviso: matrícula + nome em maiúsculas. */
export const chave = (matricula: string | null | undefined, nome: string) => `${(matricula ?? '').toString().trim()}|${up(nome)}`;

/** Resposta do runner em POST /colaborador/enviar → status gravado no aviso. */
export function statusDoRunner(r: { status: number; erro?: string }): { status: StatusAviso; detalhe: string | null } {
  if (r.status === 200) return { status: 'enviado', detalhe: null };
  if (r.status === 422) return { status: 'sem_whatsapp', detalhe: null };
  if (r.status === 504) return { status: 'pendente', detalhe: 'sem resposta do WhatsApp; conferir com o colaborador' };
  return { status: r.status === 400 ? 'erro_definitivo' : 'erro', detalhe: `HTTP ${r.status}${r.erro ? `: ${r.erro}` : ''}`.slice(0, 500) };
}

/** Nome em maiúsculas, sem acento e com espaço único. */
export const semAcento = (s: string) => up(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');

/**
 * Envio só para alguns: cada termo é um pedaço do nome (sem diferenciar maiúscula
 * nem acento) e precisa bater em exatamente uma pessoa da escala da semana.
 * Devolve as chaves escolhidas e, por termo com problema, o motivo (ninguém ou
 * mais de uma pessoa): com qualquer problema o envio não deve começar.
 */
export function escolherPessoas(pessoas: Map<string, { nome: string }>, termos: string[]) {
  const chaves: string[] = [];
  const problemas: string[] = [];
  for (const termo of termos) {
    const t = semAcento(termo);
    const achados = t ? [...pessoas].filter(([, p]) => semAcento(p.nome).includes(t)) : [];
    if (achados.length === 1) chaves.push(achados[0][0]);
    else if (!achados.length) problemas.push(`"${termo}": ninguém com esse nome na escala da semana`);
    else problemas.push(`"${termo}": bate em ${achados.length} pessoas (${achados.map(([, p]) => p.nome).join(', ')})`);
  }
  return { chaves: [...new Set(chaves)], problemas };
}

/** Agrupa os dias por pessoa (matrícula + nome); móvel se qualquer linha da semana for móvel. */
export function agruparPessoas(dias: DiaEscala[]) {
  const pessoas = new Map<string, { matricula: string; nome: string; movel: boolean; codigos: Record<string, string> }>();
  for (const d of dias) {
    const k = chave(d.matricula, d.nome);
    const p = pessoas.get(k) ?? { matricula: String(d.matricula).trim(), nome: up(d.nome), movel: false, codigos: {} };
    p.movel ||= d.movel === true || Number(d.movel) === 1;
    p.codigos[d.data] = d.codigo;
    pessoas.set(k, p);
  }
  return pessoas;
}

/** "JOSE DA SILVA" → "Jose Da Silva". */
const nomeCompleto = (nome: string) =>
  up(nome).toLowerCase().split(/\s+/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(' ');

/** Texto do resumo da semana a partir do status de cada pessoa. */
export function montarResumo(semana: string, linhas: { nome: string; status: StatusAviso | null }[]): string {
  const enviados = linhas.filter((l) => l.status === 'enviado').length;
  const ferias = linhas.filter((l) => l.status === 'ferias').length;
  const faltas = linhas.filter((l) => l.status && MOTIVOS[l.status]).map((l) => `${nomeCompleto(l.nome)} (${MOTIVOS[l.status!]})`);
  let texto = `Escala da semana de ${formatarData(semana).slice(0, 5)}: ${enviados} ${enviados === 1 ? 'enviado' : 'enviados'}`;
  if (ferias) texto += `, ${ferias} de férias`;
  const atestado = linhas.filter((l) => l.status === 'atestado').length;
  if (atestado) texto += `, ${atestado} de atestado`;
  texto += '.';
  if (faltas.length) texto += ` Não receberam: ${faltas.join(', ')}.`;
  return texto;
}

export async function executarPassada(deps: PassadaDeps, opcoes: OpcoesPassada) {
  const { repo, runner, estado } = deps;
  const { semana, modo, teste = false, ultima = false } = opcoes;
  const resultados: ResultadoPessoa[] = [];
  let tratados = 0;

  // Resumo: no teste vai ao telefone de teste e não mexe no pendente.
  const entregarResumo = async (texto: string) => {
    if (teste) {
      await runner.enviarColaborador({ telefone: deps.telefoneTeste ?? '', texto: `[teste · resumo]\n${texto}`.slice(0, LIMITE_TEXTO_RUNNER), registrar_resposta: false }).catch(() => null);
      return;
    }
    const ok = await runner.enviarResumo(texto).catch(() => false);
    estado.resumoPendente = ok ? null : texto;
  };
  const conferirUltima = (nomes: string[]) => {
    if (ultima && !teste && (nomes.length || estado.resumoPendente)) deps.avisarFalha?.(semana, nomes);
  };

  const dias = await repo.diasDaSemana(semana);

  // Trava: sem escala carregada ninguém recebe.
  if (!dias.length) {
    if (modo === 'completa') await entregarResumo(`Escala da semana de ${formatarData(semana)} não está carregada. Nenhum aviso foi enviado.`);
    else if (estado.resumoPendente && !teste) await entregarResumo(estado.resumoPendente);
    conferirUltima([]);
    return { semana, tratados, resultados };
  }

  const pessoas = agruparPessoas(dias);
  const cadastro = new Map((await repo.cadastroVigente()).map((c) => [chave(c.matricula, c.nome), c]));
  const avisos = teste ? new Map<string, AvisoLinha>() : new Map((await repo.avisosDaSemana(semana)).map((a) => [chave(a.matricula, a.nome), a]));

  let envios = 0;
  let falhasSeguidas = 0;
  for (const [k, p] of pessoas) {
    if (opcoes.apenas && !opcoes.apenas.includes(k)) continue;
    const cad = cadastro.get(k);
    const decisao = decidirAviso({ nome: p.nome, nome_aviso: cad?.nome_aviso, movel: p.movel }, semana, p.codigos, !!deps.hoje && deps.hoje >= semana);
    const existente = avisos.get(k);
    const resultado: ResultadoPessoa = { nome: p.nome, tipo: decisao.tipo, status: existente?.status ?? null, detalhe: null };
    resultados.push(resultado);

    if (!decisao.envia) {
      if (!decisao.grava || existente) continue;
      const status = decisao.tipo === 'ferias' || decisao.tipo === 'atestado' ? decisao.tipo : 'sem_folga';
      if (teste || (await repo.inserirSemEnvio({ matricula: p.matricula, nome: p.nome, semana, tipo: decisao.tipo, status }))) {
        resultado.status = status;
        tratados++;
      }
      continue;
    }

    // Quem entra nesta passada: linha nova ou status que admite reenvio.
    let id = 0;
    if (!teste) {
      if (!existente) {
        const novo = await repo.inserirPendente({ matricula: p.matricula, nome: p.nome, semana, tipo: decisao.tipo, texto: decisao.texto });
        if (novo === false) continue;
        id = novo;
      } else {
        if (!REENVIA[modo].includes(existente.status)) continue;
        if (!(await repo.reivindicar(existente.id, existente.status))) continue;
        id = existente.id;
      }
    }
    tratados++;

    let status: StatusAviso;
    let detalhe: string | null = null;
    // No teste o destino é o telefone de teste: quem não tem WhatsApp no cadastro também sai.
    const telefone = teste ? deps.telefoneTeste || null : cad?.whatsapp || null;
    if (!telefone) {
      status = 'sem_telefone';
      detalhe = cad ? null : 'sem cadastro vigente';
    } else if (falhasSeguidas >= FALHAS_SEGUIDAS) {
      status = 'erro';
      detalhe = 'não tentado: runner sem resposta';
    } else {
      if (envios++) await deps.pausa();
      try {
        const r = await runner.enviarColaborador({
          telefone,
          texto: teste ? `[teste · para ${p.nome}${cad?.whatsapp ? '' : ' · sem WhatsApp cadastrado'}]\n${decisao.texto}` : decisao.texto,
          resposta: RESPOSTA_AUTOMATICA,
          registrar_resposta: !teste,
        });
        ({ status, detalhe } = statusDoRunner(r));
      } catch (e: any) {
        status = 'erro';
        detalhe = String(e?.message ?? e).slice(0, 500);
      }
      // 504 também conta: WAHA mudo no envio não pode deixar a passada inteira em pendente.
      falhasSeguidas = status === 'erro' || status === 'pendente' ? falhasSeguidas + 1 : 0;
    }
    resultado.status = status;
    resultado.detalhe = detalhe;
    if (!teste) await repo.atualizar(id, { status, detalhe, enviado: status === 'enviado' });
  }

  // Estado da semana depois da passada (no teste, o que a passada teria gravado).
  const estadoSemana = teste
    ? resultados
    : (await repo.avisosDaSemana(semana)).map((a) => ({ nome: a.nome, status: a.status }));
  if (tratados || (estado.resumoPendente && !teste)) await entregarResumo(montarResumo(semana, estadoSemana));
  conferirUltima(estadoSemana.filter((l) => l.status === 'erro' || l.status === 'pendente').map((l) => nomeCompleto(l.nome)));

  return { semana, tratados, resultados };
}
