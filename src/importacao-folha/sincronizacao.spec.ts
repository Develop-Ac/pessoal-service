// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// Sincronização da folha com prisma falso. CommonJS sobre dist/ pelo mesmo
// motivo do comissoes/ferias.spec.ts (imports sem extensão).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sincronizarCadastro, casarManuais } = require('../../dist/importacao-folha/sincronizacao');

function prismaFalso(brutos, ativos, chaveOcupada: any[] = []) {
  const criados: any[] = [];
  const fechados: any[] = [];
  const atualizados: any[] = [];
  const escala: any[] = [];
  return {
    criados,
    fechados,
    atualizados,
    escala,
    $queryRaw: async () => chaveOcupada,
    $executeRaw: async (q) => { escala.push(q); return 1; },
    importacaoFolhaBruta: { findMany: async () => brutos },
    cadastroColaboradores: {
      findMany: async () => ativos,
      updateMany: async (a) => { fechados.push(a); return { count: 1 }; },
      update: async (a) => { atualizados.push(a); return a.data; },
      create: async (a) => { criados.push(a.data); return a.data; },
    },
  };
}

test('mudança de departamento: a versão nova herda WhatsApp e nome no aviso', async () => {
  const p = prismaFalso(
    [{ matricula: '10', nome: 'JOSE DA SILVA', departamento_folha: 'OFICINA', cpf: null }],
    [{ matricula: '10', nome: 'JOSE DA SILVA', departamento_folha: 'ATACADO', whatsapp: '5565999998888', nome_aviso: 'Zé' }],
  );
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(r.total_mudanca_dept, 1);
  assert.equal(p.fechados.length, 1);
  assert.equal(p.criados.length, 1);
  assert.equal(p.criados[0].departamento_folha, 'OFICINA');
  assert.equal(p.criados[0].whatsapp, '5565999998888');
  assert.equal(p.criados[0].nome_aviso, 'Zé');
});

test('colaborador novo nasce sem WhatsApp e sem nome no aviso', async () => {
  const p = prismaFalso(
    [{ matricula: '20', nome: 'MARIA SOUZA', departamento_folha: 'VAREJO', cpf: null }],
    [],
  );
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(r.total_novos, 1);
  assert.equal(p.criados[0].whatsapp, null);
  assert.equal(p.criados[0].nome_aviso, null);
});

const CPF_A = '529.982.247-25';
const CPF_B = '111.444.777-35';
const linha = (matricula, nome, cpf: string | null = null, departamento_folha = 'VAREJO') => ({ matricula, nome, cpf, departamento_folha });
const manual = (matricula, nome, cpf: string | null = CPF_A) => ({
  id: 7, matricula, nome, cpf, departamento_folha: null, origem_manual: true, whatsapp: '5565999998888', nome_aviso: 'Jo',
});

test('manual casa pela matrícula com nome diferente: confirma no mesmo registro e renomeia a escala', async () => {
  const p = prismaFalso([linha('30', 'JOÃO DA SILVA', CPF_A)], [manual('30', 'JOAO SILVA')]);
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(p.atualizados.length, 1);
  assert.deepEqual(p.atualizados[0].where, { id: 7 });
  const { data_atualizacao, ...data } = p.atualizados[0].data;
  assert.ok(data_atualizacao instanceof Date);
  // WhatsApp e nome no aviso não entram na gravação: ficam como estão.
  assert.deepEqual(data, {
    matricula: '30', nome: 'JOÃO DA SILVA', departamento_folha: 'VAREJO', cpf: CPF_A, origem_manual: false, vigencia_inicial: '2026-12',
  });
  assert.equal(p.criados.length + p.fechados.length, 0);
  assert.equal(r.total_novos, 0);
  assert.equal(r.total_mudanca_dept, 0);
  assert.equal(r.total_confirmados, 1);
  assert.deepEqual(r.avisos, []);
  assert.ok(p.escala.length > 0);
  for (const u of p.escala) assert.deepEqual(u.values, ['30', 'JOÃO DA SILVA', '30', 'JOAO SILVA']);
  assert.equal(r.mensagem, 'Sincronização: 0 novos, 0 mudou departamento, 0 mantidos, 1 confirmados.');
});

test('confirmação deixa a menor vigência entre a do cadastro e a competência da folha', async () => {
  for (const [vigencia_inicial, esperada] of [['2027-01', '2026-12'], ['2026-11', '2026-11']]) {
    const p = prismaFalso([linha('30', 'JOAO SILVA', CPF_A)], [{ ...manual('30', 'JOAO SILVA'), vigencia_inicial }]);
    await sincronizarCadastro(p, '2026-12');
    assert.equal(p.atualizados[0].data.vigencia_inicial, esperada);
  }
});

test('manual casa pelo CPF com matrícula diferente: fica a matrícula da folha', async () => {
  const p = prismaFalso([linha('31', 'JOAO SILVA', '52998224725')], [manual('30', 'JOAO SILVA')]);
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(r.total_confirmados, 1);
  assert.equal(p.atualizados[0].data.matricula, '31');
  assert.equal(p.criados.length, 0);
});

test('matrícula igual e CPF diferente: não confirma, avisa e cria a linha da folha', async () => {
  const p = prismaFalso([linha('30', 'PEDRO LIMA', CPF_B)], [manual('30', 'JOAO SILVA')]);
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(p.atualizados.length, 0);
  assert.equal(p.criados.length, 1);
  assert.equal(r.total_novos, 1);
  assert.deepEqual(r.avisos, [
    'Matrícula 30 com CPF divergente, conferir: cadastro manual JOAO SILVA e folha PEDRO LIMA.',
  ]);
  assert.ok(r.mensagem.endsWith(` Avisos: ${r.avisos[0]}`));
});

test('folha sem CPF casa pela matrícula e mantém o CPF do manual', async () => {
  const p = prismaFalso([linha('30', 'JOAO SILVA')], [manual('30', 'JOAO SILVA')]);
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(r.total_confirmados, 1);
  assert.equal(p.atualizados[0].data.cpf, CPF_A);
  assert.equal(p.escala.length, 0);
});

test('linha de cadastro confirmado com a mesma matrícula não disputa o manual', async () => {
  const p = prismaFalso(
    [linha('30', 'PEDRO LIMA')],
    [{ id: 1, ...linha('30', 'PEDRO LIMA'), origem_manual: false }, manual('30', 'JOAO SILVA')],
  );
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(r.total_ja_existentes, 1);
  assert.equal(r.total_confirmados, 0);
  assert.equal(p.atualizados.length + p.criados.length + p.fechados.length, 0);
});

test('escala já tem outra pessoa com a chave da folha: não confirma, avisa e cria a linha', async () => {
  const p = prismaFalso([linha('31', 'JOAO SILVA', CPF_A)], [manual('30', 'JOAO SILVA')], [{ achou: 1 }]);
  const r = await sincronizarCadastro(p, '2026-12');
  assert.equal(p.atualizados.length + p.escala.length, 0);
  assert.equal(p.criados.length, 1);
  assert.equal(r.total_confirmados, 0);
  assert.deepEqual(r.avisos, [
    'Matrícula 31: a escala já tem outra pessoa como 31 - JOAO SILVA; o cadastro manual de JOAO SILVA não foi confirmado, conferir.',
  ]);
});

test('reimportação depois de confirmado não cria nem altera', async () => {
  const folha = [linha('30', 'JOÃO DA SILVA', CPF_A)];
  const cadastro = manual('30', 'JOAO SILVA');
  const p1 = prismaFalso(folha, [cadastro]);
  await sincronizarCadastro(p1, '2026-12');
  const p2 = prismaFalso(folha, [{ ...cadastro, ...p1.atualizados[0].data }]);
  const r = await sincronizarCadastro(p2, '2026-12');
  assert.equal(r.total_ja_existentes, 1);
  assert.equal(p2.atualizados.length + p2.criados.length + p2.fechados.length + p2.escala.length, 0);
});

test('mudança de departamento não fecha cadastro manual', async () => {
  const p = prismaFalso([linha('30', 'ANA', null, 'OFICINA')], [{ id: 1, ...linha('30', 'ANA') }]);
  await sincronizarCadastro(p, '2026-12');
  assert.equal(p.fechados[0].where.origem_manual, false);
});

test('folha vazia: devolve confirmados zero e nenhum aviso', async () => {
  const r = await sincronizarCadastro(prismaFalso([], []), '2026-12');
  assert.equal(r.total_confirmados, 0);
  assert.deepEqual(r.avisos, []);
});

test('casarManuais: a matrícula de todos vem antes do CPF, em qualquer ordem', () => {
  // A linha 40 tem o CPF do primeiro manual, mas é da matrícula do segundo.
  const m1 = manual('99', 'JOAO');
  const m2 = manual('40', 'BIA', null);
  const linhas = [linha('40', 'BIA', CPF_A), linha('41', 'JOAO', CPF_A)];
  for (const ls of [linhas, [...linhas].reverse()]) {
    const { casados, avisos } = casarManuais(ls, [m1, m2], new Set());
    assert.deepEqual(casados.map((c) => [c.manual.nome, c.linha.matricula]).sort(), [['BIA', '40'], ['JOAO', '41']]);
    assert.deepEqual(avisos, []);
  }
});

test('casarManuais: matrícula repetida prefere o CPF igual; sem CPF não casa e avisa', () => {
  const m = manual('30', 'JOAO');
  const comCpf = casarManuais([linha('30', 'X'), linha('30', 'Y', CPF_A)], [m], new Set());
  assert.deepEqual(comCpf.casados.map((c) => c.linha.nome), ['Y']);
  const semCpf = casarManuais([linha('30', 'X'), linha('30', 'Y')], [m], new Set());
  assert.equal(semCpf.casados.length, 0);
  assert.deepEqual(semCpf.avisos, ['Matrícula 30 aparece em mais de uma linha da folha, conferir.']);
});

test('casarManuais: matrícula e CPF repetidos nas mesmas linhas geram um aviso só', () => {
  const r = casarManuais([linha('30', 'JOSE', CPF_A), linha('30', 'JOSÉ', CPF_A)], [manual('30', 'JOSE')], new Set());
  assert.equal(r.casados.length, 0);
  assert.deepEqual(r.avisos, ['Matrícula 30 aparece em mais de uma linha da folha, conferir.']);
});

test('casarManuais: CPF em duas linhas de outras matrículas não casa e avisa', () => {
  const r = casarManuais([linha('31', 'JOAO', CPF_A), linha('32', 'JOAO', CPF_A)], [manual('30', 'JOAO')], new Set());
  assert.equal(r.casados.length, 0);
  assert.deepEqual(r.avisos, ['CPF do cadastro manual JOAO aparece em mais de uma linha da folha, conferir.']);
});
