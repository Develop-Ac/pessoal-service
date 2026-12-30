// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// CommonJS sobre dist/ porque renomear-chave.ts importa ./passada.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renomearChaveEscala } = require('../../dist/escala/renomear-chave');

const COM_CHAVE_UNICA = ['EscalaAviso', 'EscalaAvisoLider', 'EscalaDia', 'EscalaEquipeLider', 'EscalaPessoa'];
const tabelas = (sql: string) => [...sql.matchAll(/dbo\.(\w+)/g)].map((m) => m[1]).sort();

function txFalso(ocupada: any[] = []) {
  const buscas: any[] = [];
  const updates: any[] = [];
  return {
    buscas,
    updates,
    $queryRaw: async (q) => { buscas.push(q); return ocupada; },
    $executeRaw: async (q) => { updates.push(q); return 1; },
  };
}

test('mesma chave depois de normalizar: não toca no banco', async () => {
  const tx = txFalso();
  const r = await renomearChaveEscala(tx, { matricula: ' 123 ', nome: 'Fulano ' }, { matricula: '123', nome: 'FULANO' });
  assert.deepEqual(r, { renomeou: false, conflito: null });
  assert.equal(tx.buscas.length + tx.updates.length, 0);
});

test('destino já existe: devolve o conflito e não grava', async () => {
  const tx = txFalso([{ achou: 1 }]);
  const r = await renomearChaveEscala(tx, { matricula: '900', nome: 'FULANO' }, { matricula: '123', nome: 'fulano' });
  assert.deepEqual(r, { renomeou: false, conflito: '123 - FULANO' });
  assert.equal(tx.updates.length, 0);
});

test('destino livre: procura nas cinco tabelas com chave única e troca nas seis', async () => {
  const tx = txFalso();
  const r = await renomearChaveEscala(tx, { matricula: '900', nome: 'FULANO' }, { matricula: '123', nome: 'BELTRANO' });
  assert.deepEqual(r, { renomeou: true, conflito: null });
  assert.equal(tx.buscas.length, 1);
  assert.deepEqual(tabelas(tx.buscas[0].sql), COM_CHAVE_UNICA);
  assert.deepEqual(tx.buscas[0].values.slice(0, 4), ['123', 'BELTRANO', '900', 'FULANO']);
  assert.deepEqual(tx.updates.flatMap((u) => tabelas(u.sql)).sort(), [...COM_CHAVE_UNICA, 'EscalaLog'].sort());
  for (const u of tx.updates) assert.deepEqual(u.values, ['123', 'BELTRANO', '900', 'FULANO']);
});
