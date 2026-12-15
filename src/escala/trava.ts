/*
  Trava das passadas da escala: uma por vez no processo, seja o aviso semanal
  aos colaboradores, seja o aviso diário ao líder. Sem import local, para o
  spec carregar o arquivo direto.
*/

/** adiadas: passadas que acharam a trava presa e rodam quando ela soltar, uma por vez, na ordem. */
export type Trava = { ocupada: boolean; adiadas?: (() => unknown)[] };

/** Objeto único do processo, compartilhado por todas as passadas da escala. */
export const travaEscala: Trava = { ocupada: false, adiadas: [] };

/** Guarda a passada (que deve rodar com comTrava) para quando a trava soltar. */
export function adiar(passada: () => unknown, trava: Trava = travaEscala) {
  (trava.adiadas ??= []).push(passada);
}

/**
 * Roda a passada com a trava presa e solta ao terminar, também com erro (o erro
 * sobe para quem chamou). Devolve false sem rodar quando outra está em curso.
 * A trava é presa antes do primeiro await: quem chamar logo em seguida já a vê
 * ocupada. Ao soltar, chama a primeira adiada; ela prende a trava de novo e,
 * ao terminar, chama a seguinte.
 */
export async function comTrava(passada: () => Promise<unknown>, trava: Trava = travaEscala): Promise<boolean> {
  if (trava.ocupada) return false;
  trava.ocupada = true;
  try {
    await passada();
    return true;
  } finally {
    trava.ocupada = false;
    trava.adiadas?.shift()?.();
  }
}
