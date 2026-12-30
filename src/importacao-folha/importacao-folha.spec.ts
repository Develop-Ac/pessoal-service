// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// CommonJS sobre dist/ pelo mesmo motivo do sincronizacao.spec.ts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mensagemDoArquivo } = require('../../dist/importacao-folha/importacao-folha.service');

const totais = { extraidos: 60, gravados: 60, novos: 2, confirmados: 1 };

test('mensagem com muitos avisos cabe na coluna do log', () => {
  const avisos = Array.from({ length: 100 }, (_, i) => `Matrícula ${i} com CPF divergente, conferir.`);
  const m = mensagemDoArquivo(totais, avisos);
  assert.ok(m.length <= 2000);
  assert.match(m, /Confirmados: 1 \| Avisos: Matrícula 0 /);
});

test('mensagem sem avisos não cita avisos', () => {
  assert.equal(
    mensagemDoArquivo(totais, []),
    'Extraídos: 60 | Gravados: 60 | Novos/Versões: 2 | Confirmados: 1',
  );
});
