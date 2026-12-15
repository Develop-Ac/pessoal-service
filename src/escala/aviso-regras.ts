// Regras do aviso semanal da escala 5x2 pelo WhatsApp.
//
// A partir da pessoa e dos códigos da semana (segunda a domingo) decide se o
// aviso sai, de que tipo e com qual texto. Códigos da escala: F = folga,
// FE = férias, A = atestado, X = feriado (empresa fechada); dia sem código é
// dia de trabalho. Semana de segunda a sábado toda fora (férias ou atestado)
// não recebe aviso.
//
// Datas circulam como texto AAAA-MM-DD e as contas são feitas em UTC, para o
// resultado não depender do fuso do servidor; "hoje" vem do fuso de Cuiabá.
//
// Este arquivo não tem imports locais: é carregado pelo build Nest e pelos
// testes (node --experimental-strip-types).

export const RESPOSTA_AUTOMATICA = 'Este número só envia a escala. Para trocar a folga, fale com seu líder e com o RH.';

const FECHO = 'Qualquer dúvida entre em contato com o seu líder ou o RH da empresa.';

/** Índice = getUTCDay() (0 = domingo). */
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export type TipoAviso =
  | 'sabado_fechado' | 'folga' | 'folgas' | 'retorno_ferias' | 'inicio_ferias'
  | 'ferias' | 'atestado' | 'sem_folga' | 'folga_fixa';

export type DecisaoAviso =
  | { envia: true; tipo: TipoAviso; texto: string }
  | { envia: false; tipo: TipoAviso; grava: boolean };

export interface PessoaAviso {
  nome: string;
  nome_aviso?: string | null;
  movel: boolean;
}

/** Nome usado no "Olá": o nome no aviso, se houver; senão o primeiro nome com inicial maiúscula. */
export function nomeTratamento(nome: string, nome_aviso?: string | null): string {
  const aviso = (nome_aviso ?? '').trim();
  if (aviso) return aviso;
  const primeiro = (nome ?? '').trim().split(/\s+/)[0] ?? '';
  return primeiro.charAt(0).toUpperCase() + primeiro.slice(1).toLowerCase();
}

const utc = (data: string) => new Date(`${data}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function somarDias(data: string, n: number): string {
  const d = utc(data);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** As 7 datas da semana, de segunda a domingo. */
export function diasDaSemana(segunda: string): string[] {
  return Array.from({ length: 7 }, (_, i) => somarDias(segunda, i));
}

export function ehSegunda(data: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(data) && utc(data).getUTCDay() === 1;
}

/** Segunda-feira da semana que vem (estritamente depois de hoje). */
export function segundaSeguinte(hoje: string): string {
  const dia = utc(hoje).getUTCDay();
  return somarDias(hoje, ((8 - dia) % 7) || 7);
}

/** Data de hoje em Cuiabá, AAAA-MM-DD. */
export function hojeCuiaba(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cuiaba' }).format(agora);
}

/** AAAA-MM-DD → dd/mm/aaaa. */
export function formatarData(data: string): string {
  const [a, m, d] = data.split('-');
  return `${d}/${m}/${a}`;
}

export const nomeDia = (data: string) => DIAS[utc(data).getUTCDay()];

/** Segunda-feira da semana (segunda a domingo) da data. */
export function segundaDaSemana(data: string): string {
  return somarDias(data, -((utc(data).getUTCDay() + 6) % 7));
}

/** "na terça-feira", "no sábado". */
export function diaComArtigo(data: string): string {
  const dia = utc(data).getUTCDay();
  return `${dia === 0 || dia === 6 ? 'no' : 'na'} ${DIAS[dia]}`;
}

/** "a, b e c". */
export function listar(partes: string[]): string {
  return partes.length < 2 ? partes.join('') : `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

/**
 * Decide o aviso da pessoa para a semana que começa em `segunda`.
 * `codigos` mapeia data (AAAA-MM-DD) → código; dia sem chave é trabalho.
 * `estaSemana`: a semana do aviso já começou; troca "semana que vem" por "esta semana".
 */
export function decidirAviso(pessoa: PessoaAviso, segunda: string, codigos: Record<string, string>, estaSemana = false): DecisaoAviso {
  const semana = diasDaSemana(segunda);
  const segASab = semana.slice(0, 6);
  const sabado = semana[5];
  const cod = (d: string) => (codigos[d] ?? '').trim().toUpperCase();
  const nome = nomeTratamento(pessoa.nome, pessoa.nome_aviso);
  const feriadosUteis = semana.slice(0, 5).filter((d) => cod(d) === 'X');
  const feriasSemanaToda = segASab.every((d) => cod(d) === 'FE' || cod(d) === 'X') && segASab.some((d) => cod(d) === 'FE');
  const atestadoSemanaToda = segASab.every((d) => ['A', 'FE', 'X'].includes(cod(d))) && segASab.some((d) => cod(d) === 'A');
  // Aviso mandado com a semana já começada (envio manual atrasado): o texto fala da semana corrente.
  const fechar = (...frases: string[]) => {
    const texto = [...frases, FECHO].join(' ');
    return estaSemana ? texto.replace('para a semana que vem', 'para esta semana').replace('na semana que vem', 'nesta semana') : texto;
  };

  // Sábado fechado: todos da escala folgam no sábado, móvel ou fixa.
  if (cod(sabado) === 'X') {
    if (feriasSemanaToda) return { envia: false, tipo: 'ferias', grava: true };
    if (atestadoSemanaToda) return { envia: false, tipo: 'atestado', grava: true };
    const folgaSabado = `sábado dia ${formatarData(sabado)}`;
    let abertura: string;
    if (feriadosUteis.length) {
      const lista = listar(feriadosUteis.map((d) => `a ${nomeDia(d)} dia ${formatarData(d)}`));
      const verbo = feriadosUteis.length > 1 ? 'são feriados' : 'é feriado';
      abertura = `Olá ${nome}, na semana que vem ${lista} ${verbo} e a empresa não abre. A sua folga da semana será no ${folgaSabado}.`;
    } else {
      abertura = `Olá ${nome}, na semana que vem a sua folga será no ${folgaSabado}.`;
    }
    return { envia: true, tipo: 'sabado_fechado', texto: fechar(abertura) };
  }

  if (!pessoa.movel) return { envia: false, tipo: 'folga_fixa', grava: false };
  if (feriasSemanaToda) return { envia: false, tipo: 'ferias', grava: true };
  if (atestadoSemanaToda) return { envia: false, tipo: 'atestado', grava: true };

  const feriados = feriadosUteis.map((d) => `Na ${nomeDia(d)} dia ${formatarData(d)} é feriado e a empresa não abre.`);
  const folgas = segASab.filter((d) => cod(d) === 'F');

  if (folgas.length === 1) {
    const d = folgas[0];
    return { envia: true, tipo: 'folga', texto: fechar(`Olá ${nome}, a sua folga para a semana que vem será ${diaComArtigo(d)} dia ${formatarData(d)}.`, ...feriados) };
  }
  if (folgas.length > 1) {
    const lista = listar(folgas.map((d) => `${diaComArtigo(d)} dia ${formatarData(d)}`));
    return { envia: true, tipo: 'folgas', texto: fechar(`Olá ${nome}, as suas folgas para a semana que vem serão ${lista}.`, ...feriados) };
  }
  if (segASab.some((d) => cod(d) === 'FE')) {
    const retorno = cod(segunda) === 'FE';
    const motivo = retorno ? 'do seu retorno de férias' : 'do início das suas férias';
    return {
      envia: true,
      tipo: retorno ? 'retorno_ferias' : 'inicio_ferias',
      texto: fechar(`Olá ${nome}, na semana que vem, por conta ${motivo}, você não terá folga durante a semana, apenas no domingo.`, ...feriados),
    };
  }
  return { envia: false, tipo: 'sem_folga', grava: true };
}
