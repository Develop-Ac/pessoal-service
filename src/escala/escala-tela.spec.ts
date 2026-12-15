// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// CommonJS sobre dist/ porque escala-tela.service.ts importa ./passada e o Nest.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { montarGrade, montarEquipes, diasDoMes } = require('../../dist/escala/escala-tela.service');

const equipes = [
  { id: 2, nome: 'OFICINA', ordem: 2, movel: false },
  { id: 1, nome: 'LOJA', ordem: 1, movel: true },
];
const pessoas = [
  { matricula: '20', nome: 'BRUNO', equipe_id: 1, funcao: 'VENDEDOR', movel: true, ordem: 0, ativo: true },
  { matricula: '10', nome: 'ANA', equipe_id: 1, funcao: null, movel: 1, ordem: 0, ativo: 1 },
  { matricula: '30', nome: 'CARLA', equipe_id: 1, funcao: null, movel: true, ordem: 0, ativo: false },
  { matricula: '40', nome: 'DIEGO', equipe_id: 2, funcao: null, movel: false, ordem: 0, ativo: true },
];
const lideres = [{ equipe_id: 1, matricula: '99', nome: 'LIDER' }];
// cadastroVigente devolve whatsapp em branco como nulo.
const cadastro = [
  { id: 7, matricula: '10', nome: 'ANA', whatsapp: '65999990000', nome_aviso: null },
  { id: 8, matricula: '99', nome: 'LIDER', whatsapp: null, nome_aviso: null },
];
const dias = [
  { matricula: '10', nome: 'ANA', data: '2026-12-15', codigo: 'F' },
  { matricula: '10', nome: 'ANA', data: '2026-12-20', codigo: 'D' },
  { matricula: '30', nome: 'CARLA', data: '2026-12-15', codigo: 'FE' },
];

test('diasDoMes', () => {
  const d = diasDoMes('2026-02');
  assert.equal(d.length, 28);
  assert.equal(d[0], '2026-02-01');
  assert.equal(d[27], '2026-02-28');
  assert.equal(diasDoMes('2026-12').length, 31);
});

test('grade: equipes na ordem, pessoa inativa fora, cadastro ligado, códigos por data', () => {
  const g = montarGrade('2026-12', { equipes, pessoas, lideres, dias, cadastro, carregado_ate: '2027-01-31' });
  assert.equal(g.mes, '2026-12');
  assert.equal(g.dias.length, 31);
  assert.equal(g.carregado_ate, '2027-01-31');
  assert.deepEqual(g.equipes.map((e) => e.nome), ['LOJA', 'OFICINA']);
  const loja = g.equipes[0];
  assert.equal(loja.movel, true);
  assert.deepEqual(loja.lideres, [{ matricula: '99', nome: 'LIDER', tem_whatsapp: false }]);
  assert.deepEqual(loja.pessoas, [
    { matricula: '10', nome: 'ANA', funcao: null, movel: true, colaborador_id: 7, tem_whatsapp: true, codigos: { '2026-12-15': 'F', '2026-12-20': 'D' } },
    { matricula: '20', nome: 'BRUNO', funcao: 'VENDEDOR', movel: true, colaborador_id: null, tem_whatsapp: false, codigos: {} },
  ]);
  assert.deepEqual(g.equipes[1].pessoas.map((p) => p.nome), ['DIEGO']);
});

test('equipes: inclui pessoa inativa com ordem e ativo', () => {
  const e = montarEquipes(equipes, pessoas, lideres, cadastro);
  assert.deepEqual(e[0].pessoas.map((p) => [p.nome, p.ativo]), [['ANA', true], ['BRUNO', true], ['CARLA', false]]);
  assert.equal(e[0].lideres[0].tem_whatsapp, false);
});

const { lerUsuario } = require('../../dist/escala/escala-tela.controller');

test('lerUsuario: sem cabeçalho → 400 USUARIO_NAO_INFORMADO', () => {
  for (const h of [{}, { 'x-usuario-id': '7' }, { 'x-usuario-nome': 'Ana' }, { 'x-usuario-id': '7', 'x-usuario-nome': '%E0%A4%A' }]) {
    assert.throws(() => lerUsuario(h), (e) => e.getStatus() === 400 && e.getResponse().error === 'USUARIO_NAO_INFORMADO');
  }
});

test('lerUsuario: nome com acento codificado volta decodificado e cortado em 120', () => {
  const u = lerUsuario({ 'x-usuario-id': '7', 'x-usuario-nome': encodeURIComponent('João Antônio') });
  assert.deepEqual(u, { id: '7', nome: 'João Antônio' });
  assert.equal(lerUsuario({ 'x-usuario-id': '7', 'x-usuario-nome': 'a'.repeat(200) }).nome.length, 120);
});
