// Rodar: npm test  (node --experimental-strip-types --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adiar, comTrava, type Trava } from './trava.ts';

test('com a trava presa a segunda chamada não roda', async () => {
  const trava: Trava = { ocupada: false };
  let soltar!: () => void;
  let rodadas = 0;
  const primeira = comTrava(() => new Promise<void>((r) => { rodadas++; soltar = r; }), trava);
  assert.equal(trava.ocupada, true);
  assert.equal(await comTrava(async () => { rodadas++; }, trava), false);
  soltar();
  assert.equal(await primeira, true);
  assert.equal(rodadas, 1);
});

test('solta depois de terminar com sucesso', async () => {
  const trava: Trava = { ocupada: false };
  assert.equal(await comTrava(async () => {}, trava), true);
  assert.equal(trava.ocupada, false);
  assert.equal(await comTrava(async () => {}, trava), true);
});

test('solta depois de erro e devolve o erro', async () => {
  const trava: Trava = { ocupada: false };
  await assert.rejects(comTrava(async () => { throw new Error('falhou'); }, trava), /falhou/);
  assert.equal(trava.ocupada, false);
  assert.equal(await comTrava(async () => {}, trava), true);
});

test('adiadas rodam uma por vez, na ordem, quando a trava solta', async () => {
  const trava: Trava = { ocupada: false };
  const ordem: string[] = [];
  let soltar!: () => void;
  const primeira = comTrava(() => new Promise<void>((r) => { soltar = r; }), trava);
  const fim: Promise<boolean>[] = [];
  adiar(() => fim.push(comTrava(async () => { ordem.push('a'); }, trava)), trava);
  adiar(() => fim.push(comTrava(async () => { ordem.push('b'); }, trava)), trava);
  soltar();
  await primeira;
  await fim[0];
  await fim[1];
  assert.deepEqual(ordem, ['a', 'b']);
  assert.equal(trava.ocupada, false);
});
