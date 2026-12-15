// Plano de uma alteração de escala feita pela tela: dado o período, o código pedido e
// o que já está gravado, diz quais dias mudam e quais semanas são tocadas.
// Puro; datas AAAA-MM-DD com contas em UTC, como o resto do módulo.
import { segundaDaSemana, somarDias } from './aviso-regras';

export const CODIGOS_ALTERACAO = ['', 'F', 'FE', 'A', 'X'];
export const MAX_DIAS_ALTERACAO = 62;

export interface PedidoAlteracao { de: string; ate: string; codigo: string }
/** `de`/`para` nulos = dia de trabalho (sem linha em EscalaDia). */
export interface Mudanca { data: string; de: string | null; para: string | null }
export type PlanoAlteracao = { erro: string } | { mudancas: Mudanca[]; semanas: string[] };

const dataValida = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

export function planejarAlteracao({ de, ate, codigo }: PedidoAlteracao, atuais: Record<string, string>): PlanoAlteracao {
  if (!dataValida(de) || !dataValida(ate)) return { erro: 'Data inválida.' };
  if (de > ate) return { erro: 'A data inicial é depois da final.' };
  if (!CODIGOS_ALTERACAO.includes(codigo)) return { erro: 'Código inválido.' };
  const dias = (Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000 + 1;
  if (dias > MAX_DIAS_ALTERACAO) return { erro: `O período passa de ${MAX_DIAS_ALTERACAO} dias.` };

  const mudancas: Mudanca[] = [];
  const semanas = new Set<string>();
  for (let data = de; data <= ate; data = somarDias(data, 1)) {
    // Trabalho no domingo é gravado como D (domingo é descanso na escala).
    const para = codigo || (new Date(`${data}T00:00:00Z`).getUTCDay() === 0 ? 'D' : null);
    const atual = atuais[data] || null;
    if (atual === para) continue;
    mudancas.push({ data, de: atual, para });
    semanas.add(segundaDaSemana(data));
  }
  return { mudancas, semanas: [...semanas].sort() };
}
