// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// CommonJS sobre dist/ porque alteracao.ts importa ./aviso-regras.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { planejarAlteracao } = require('../../dist/escala/alteracao');

test('dia único', () => {
  assert.deepEqual(planejarAlteracao({ de: '2026-12-15', ate: '2026-12-15', codigo: 'F' }, {}), {
    mudancas: [{ data: '2026-12-15', de: null, para: 'F' }], semanas: ['2026-12-14'],
  });
});

test('período de férias com dia de trabalho voltando', () => {
  const r = planejarAlteracao({ de: '2026-12-15', ate: '2026-12-17', codigo: 'FE' }, { '2026-12-16': 'F' });
  assert.deepEqual(r.mudancas, [
    { data: '2026-12-15', de: null, para: 'FE' },
    { data: '2026-12-16', de: 'F', para: 'FE' },
    { data: '2026-12-17', de: null, para: 'FE' },
  ]);
});

test('trabalho no domingo grava D; domingo que já é D não muda', () => {
  assert.deepEqual(planejarAlteracao({ de: '2026-12-19', ate: '2026-12-20', codigo: '' }, { '2026-12-19': 'F', '2026-12-20': 'FE' }).mudancas, [
    { data: '2026-12-19', de: 'F', para: null },
    { data: '2026-12-20', de: 'FE', para: 'D' },
  ]);
  assert.deepEqual(planejarAlteracao({ de: '2026-12-20', ate: '2026-12-20', codigo: '' }, { '2026-12-20': 'D' }), { mudancas: [], semanas: [] });
});

test('dia que já está com o código não gera mudança', () => {
  assert.deepEqual(planejarAlteracao({ de: '2026-12-15', ate: '2026-12-16', codigo: 'F' }, { '2026-12-15': 'F' }).mudancas, [
    { data: '2026-12-16', de: null, para: 'F' },
  ]);
  assert.deepEqual(planejarAlteracao({ de: '2026-12-15', ate: '2026-12-15', codigo: '' }, {}).mudancas, []);
});

test('limite de 62 dias e datas inválidas', () => {
  assert.equal('erro' in planejarAlteracao({ de: '2026-12-01', ate: '2027-01-31', codigo: 'FE' }, {}), false); // 62 dias
  assert.ok('erro' in planejarAlteracao({ de: '2026-12-01', ate: '2027-02-01', codigo: 'FE' }, {})); // 63 dias
  assert.ok('erro' in planejarAlteracao({ de: '2026-12-16', ate: '2026-12-15', codigo: 'F' }, {}));
  assert.ok('erro' in planejarAlteracao({ de: '2026-02-30', ate: '2026-03-01', codigo: 'F' }, {}));
  assert.ok('erro' in planejarAlteracao({ de: '2026-12-15', ate: '2026-12-15', codigo: 'Z' }, {}));
});

test('semanas de um período que cruza duas semanas', () => {
  assert.deepEqual(planejarAlteracao({ de: '2026-12-19', ate: '2026-12-22', codigo: 'A' }, {}).semanas, ['2026-12-14', '2026-12-21']);
});
