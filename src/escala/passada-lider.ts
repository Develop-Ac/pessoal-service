/*
  Passada do aviso diário ao líder pelo WhatsApp.

  De segunda a sábado, o líder de cada equipe de folga móvel (EscalaEquipe.movel = 1)
  recebe a lista de quem da equipe está de folga (F), férias (FE) ou atestado (A)
  no dia. Uma mensagem para cada líder da equipe, mesmo que ele esteja na lista.
  O resultado fica em dbo.EscalaAvisoLider (uma linha por equipe, dia e líder; o
  índice único impede envio em dobro).

  - Empresa fechada (alguém da equipe com X no dia) ou ninguém ausente: não envia
    nem grava.
  - Semana da data sem escala carregada (repo.diasDaSemana vazio: nenhuma linha
    da carga, só lançamentos da tela ou nada): ninguém recebe; na última
    passada vira aviso de falha.
  - Completa: quem não tem linha e quem está em erro, sem_telefone ou sem_whatsapp.
    Repetição: erro e quem não tem linha (igual ao aviso de sábado).
  - Envio igual ao de sábado: linha pendente antes de enviar, statusDoRunner,
    pausa entre envios, FALHAS_SEGUIDAS encerram as chamadas da passada.
  - Teste: nada é gravado; tudo vai para o telefone de teste com a linha
    "[teste · para {líder}]".
  - Última passada: o que do dia não ficou enviado, e equipe com ausência sem
    líder, vão para deps.avisarFalha (aviso de sistema pessoal.escala.lider_falhou).

  Banco, runner, pausa e aviso de falha chegam injetados (deps), para a passada
  ser testada sem banco nem WhatsApp.
*/
import { formatarData, listar, nomeDia, nomeTratamento, RESPOSTA_AUTOMATICA, segundaDaSemana } from './aviso-regras';
import {
  chave, FALHAS_SEGUIDAS, LIMITE_TEXTO_RUNNER, MOTIVOS, REENVIA, statusDoRunner,
  type CadastroVigente, type DiaEscala, type StatusAviso,
} from './passada';

export interface PessoaDoDia { nome: string; codigo: string }

export type DecisaoLider =
  | { envia: false; motivo: 'fechada' | 'sem_ausencia' }
  /** `corpo`: o texto depois da saudação ("Bom dia, {líder}. "), igual para todos os líderes da equipe. */
  | { envia: true; corpo: string };

const GRUPOS: [string, string][] = [['F', 'Folga'], ['FE', 'Férias'], ['A', 'Atestado']];

/** "JOSE DA SILVA SOUZA" → "Jose Souza". */
const primeiroUltimo = (nome: string) => {
  const p = nome.trim().toLowerCase().split(/\s+/);
  return (p.length > 1 ? [p[0], p[p.length - 1]] : p).map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(' ');
};

/** Decide o aviso do dia de uma equipe a partir do código de cada pessoa ativa nela. */
export function decidirAvisoLider(equipe: string, pessoas: PessoaDoDia[], data: string): DecisaoLider {
  const codigo = (p: PessoaDoDia) => (p.codigo ?? '').trim().toUpperCase();
  if (pessoas.some((p) => codigo(p) === 'X')) return { envia: false, motivo: 'fechada' };
  const linhas = GRUPOS.flatMap(([c, rotulo]) => {
    const nomes = pessoas.filter((p) => codigo(p) === c).map((p) => primeiroUltimo(p.nome)).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return nomes.length ? [`${rotulo}: ${listar(nomes)}.`] : [];
  });
  if (!linhas.length) return { envia: false, motivo: 'sem_ausencia' };
  return { envia: true, corpo: [`Hoje, ${nomeDia(data)} ${formatarData(data).slice(0, 5)}, na equipe ${equipe}:`, ...linhas].join('\n') };
}

/** Texto final para um líder: saudação com o nome_aviso ou o primeiro nome. */
export const textoLider = (lider: { nome: string; nome_aviso?: string | null }, corpo: string) =>
  `Bom dia, ${nomeTratamento(lider.nome, lider.nome_aviso)}. ${corpo}`;

export interface PessoaRef { matricula: string; nome: string }
/** Equipe com movel = 1, suas pessoas ativas e seus líderes. */
export interface EquipeMovel { id: number; nome: string; pessoas: PessoaRef[]; lideres: PessoaRef[] }
/** Linha de dbo.EscalaAvisoLider. */
export interface AvisoLiderLinha { id: number; equipe_id: number; matricula: string; nome: string; status: StatusAviso }
export interface FalhaLider { equipe: string; lider: string; motivo: string }

export interface PassadaLiderDeps {
  repo: {
    diasDaSemana(semana: string): Promise<DiaEscala[]>;
    equipesMoveis(): Promise<EquipeMovel[]>;
    cadastroVigente(): Promise<CadastroVigente[]>;
    avisosDoDia(data: string): Promise<AvisoLiderLinha[]>;
    /** Grava a linha em pendente e devolve o id; false quando o índice único recusa. */
    inserirPendente(linha: { equipe_id: number; data: string; matricula: string; nome: string; texto: string }): Promise<number | false>;
    /** Volta a linha para pendente (soma tentativas) se ainda estiver em statusAnterior; false se outra passada pegou. */
    reivindicar(id: number, statusAnterior: StatusAviso): Promise<boolean>;
    atualizar(id: number, dados: { status: StatusAviso; detalhe: string | null; enviado: boolean }): Promise<void>;
  };
  runner: {
    /** Lança em falha de conexão ou tempo esgotado. */
    enviarColaborador(corpo: { telefone: string; texto: string; resposta?: string; registrar_resposta: boolean }): Promise<{ status: number; erro?: string }>;
  };
  pausa(): Promise<void>;
  telefoneTeste?: string | null;
  avisarFalha?(data: string, falhas: FalhaLider[]): void;
}

export interface OpcoesPassadaLider { data: string; modo: 'completa' | 'repeticao'; teste?: boolean; ultima?: boolean }

export interface ResultadoLider { equipe: string; lider: string; texto: string; status: StatusAviso | null; detalhe: string | null }

export async function executarPassadaLider(deps: PassadaLiderDeps, opcoes: OpcoesPassadaLider) {
  const { repo, runner } = deps;
  const { data, modo, teste = false, ultima = false } = opcoes;
  const resultados: ResultadoLider[] = [];
  const avisar = ultima && !teste;

  const dias = await repo.diasDaSemana(segundaDaSemana(data));
  if (!dias.length) {
    if (avisar) deps.avisarFalha?.(data, [{ equipe: '', lider: '', motivo: 'escala não carregada' }]);
    return { data, tratados: 0, resultados, escalaCarregada: false };
  }

  const codigos = new Map(dias.filter((d) => d.data === data).map((d) => [chave(d.matricula, d.nome), d.codigo]));
  const equipes = await repo.equipesMoveis();
  const cadastro = new Map((await repo.cadastroVigente()).map((c) => [chave(c.matricula, c.nome), c]));
  const avisos = teste ? new Map<string, AvisoLiderLinha>() : new Map((await repo.avisosDoDia(data)).map((a) => [`${a.equipe_id}#${chave(a.matricula, a.nome)}`, a]));
  const falhas: FalhaLider[] = [];

  let tratados = 0;
  let envios = 0;
  let falhasSeguidas = 0;
  for (const equipe of equipes) {
    const decisao = decidirAvisoLider(equipe.nome, equipe.pessoas.map((p) => ({ nome: p.nome, codigo: codigos.get(chave(p.matricula, p.nome)) ?? '' })), data);
    if (!decisao.envia) continue;
    if (!equipe.lideres.length) falhas.push({ equipe: equipe.nome, lider: '', motivo: 'equipe sem líder' });

    for (const lider of equipe.lideres) {
      const k = chave(lider.matricula, lider.nome);
      const cad = cadastro.get(k);
      const texto = textoLider({ nome: lider.nome, nome_aviso: cad?.nome_aviso }, decisao.corpo).slice(0, LIMITE_TEXTO_RUNNER);
      const existente = avisos.get(`${equipe.id}#${k}`);
      const resultado: ResultadoLider = { equipe: equipe.nome, lider: lider.nome, texto, status: existente?.status ?? null, detalhe: null };
      resultados.push(resultado);

      // Quem entra nesta passada: linha nova ou status que admite reenvio.
      let id = 0;
      if (!teste) {
        if (!existente) {
          const novo = await repo.inserirPendente({ equipe_id: equipe.id, data, matricula: lider.matricula, nome: lider.nome, texto });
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
            texto: teste ? `[teste · para ${lider.nome}]\n${texto}`.slice(0, LIMITE_TEXTO_RUNNER) : texto,
            resposta: RESPOSTA_AUTOMATICA,
            registrar_resposta: !teste,
          });
          ({ status, detalhe } = statusDoRunner(r));
        } catch (e: any) {
          status = 'erro';
          detalhe = String(e?.message ?? e).slice(0, 500);
        }
        falhasSeguidas = status === 'erro' || status === 'pendente' ? falhasSeguidas + 1 : 0;
      }
      resultado.status = status;
      resultado.detalhe = detalhe;
      if (!teste) await repo.atualizar(id, { status, detalhe, enviado: status === 'enviado' });
    }
  }

  if (avisar) {
    const nomes = new Map(equipes.map((e) => [e.id, e.nome]));
    for (const a of await repo.avisosDoDia(data)) {
      if (a.status !== 'enviado') falhas.push({ equipe: nomes.get(a.equipe_id) ?? String(a.equipe_id), lider: a.nome, motivo: MOTIVOS[a.status] ?? a.status });
    }
    if (falhas.length) deps.avisarFalha?.(data, falhas);
  }

  return { data, tratados, resultados, escalaCarregada: true };
}
