// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CpfInvalido, digitosCpf, normalizarCpf } = require('../../dist/colaboradores/cpf');

test('com e sem máscara devolvem o mesmo texto no formato da folha', () => {
  assert.equal(normalizarCpf('52998224725'), '529.982.247-25');
  assert.equal(normalizarCpf('529.982.247-25'), '529.982.247-25');
});

test('verificador 0 vindo de resto 10 é aceito', () => {
  assert.equal(normalizarCpf('12345678909'), '123.456.789-09');
});

test('dígito verificador errado, 10 dígitos, vazio e todos iguais são inválidos', () => {
  for (const v of ['52998224735', '52998224724', '5299822472', '', '111.111.111-11']) {
    assert.throws(() => normalizarCpf(v), CpfInvalido, v);
  }
});

test('digitosCpf tira a máscara e trata nulo como vazio', () => {
  assert.equal(digitosCpf('529.982.247-25'), '52998224725');
  assert.equal(digitosCpf(null), '');
});
