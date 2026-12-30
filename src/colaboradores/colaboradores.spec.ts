// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// Cadastro manual com prisma falso. CommonJS sobre dist/ pelo mesmo motivo do
// importacao-folha/sincronizacao.spec.ts (imports sem extensão).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ColaboradoresService } = require('../../dist/colaboradores/colaboradores.service');
const { hojeCuiaba } = require('../../dist/escala/aviso-regras');

const NOVO = { nome: ' joão  da sílva ', matricula: '900', cpf: '52998224725' };

/** Banco falso: `equipes` são os ids existentes; guarda o SQL executado e os creates. */
function cenario(vigentes: any[] = [], equipes = [1]) {
  const sqls: { texto: string; valores: any[] }[] = [];
  const criados: any[] = [];
  const tx = {
    $queryRaw: async (q) => {
      sqls.push({ texto: q.sql, valores: q.values });
      if (q.sql.includes('dbo.CadastroColaboradores')) return vigentes;
      if (q.sql.includes('dbo.EscalaEquipe ')) return equipes.filter((id) => id === q.values[0]).map((id) => ({ id }));
      const [matricula, nome, equipe_id, funcao, movel] = q.values;
      return [{ matricula, nome, equipe_id, funcao, movel, ordem: 0, ativo: 1 }];
    },
    cadastroColaboradores: {
      create: async ({ data }) => { criados.push(data); return { id: 77, data_atualizacao: null, ...data }; },
    },
  };
  // Só a transação existe: consulta fora dela quebra o teste.
  const service = new ColaboradoresService({ $transaction: (f) => f(tx) });
  return { service, sqls, criados };
}

const erro = (status: number, codigo: string, mensagem?: string) => (e) => {
  assert.equal(e.getStatus(), status);
  assert.equal(e.getResponse().error, codigo);
  if (mensagem) assert.equal(e.getResponse().message, mensagem);
  return true;
};

test('cria com nome normalizado, CPF mascarado, selo manual e vigência do mês; com equipe entra na escala', async () => {
  const c = cenario();
  const r = await c.service.criar({ ...NOVO, whatsapp: '(65) 99999-8888', nome_aviso: '  ', equipe_id: 1, funcao: 'Vendedor' });
  assert.equal(c.criados.length, 1);
  assert.equal(r.id, 77);
  assert.equal(r.nome, 'JOAO DA SILVA');
  assert.equal(r.cpf, '529.982.247-25');
  assert.equal(r.whatsapp, '5565999998888');
  assert.equal(r.nome_aviso, null);
  assert.equal(r.origem_manual, true);
  assert.equal(r.tipo_alocacao, null);
  assert.equal(r.vigencia_inicial, hojeCuiaba().slice(0, 7));
  const escala = c.sqls.find((s) => s.texto.includes('INSERT INTO dbo.EscalaPessoa'));
  assert.deepEqual(escala?.valores.slice(0, 5), ['900', 'JOAO DA SILVA', 1, 'Vendedor', 0]);
});

test('sem equipe não toca na escala', async () => {
  const c = cenario();
  await c.service.criar(NOVO);
  assert.equal(c.criados.length, 1);
  assert.ok(!c.sqls.some((s) => s.texto.includes('Escala')));
});

test('matrícula já usada: 409 com o nome de quem usa e nada gravado', async () => {
  const c = cenario([{ id: 1, matricula: '900 ', nome: 'MARIA SOUZA', cpf: null }]);
  await assert.rejects(
    c.service.criar({ ...NOVO, equipe_id: 1 }),
    erro(409, 'MATRICULA_JA_CADASTRADA', 'Matrícula 900 já está no cadastro de MARIA SOUZA.'),
  );
  assert.equal(c.criados.length, 0);
  assert.ok(!c.sqls.some((s) => s.texto.includes('INSERT')));
});

test('CPF já usado, com máscara diferente: 409', async () => {
  const c = cenario([{ id: 1, matricula: '45', nome: 'MARIA SOUZA', cpf: '529.982.247-25' }]);
  await assert.rejects(
    c.service.criar(NOVO),
    erro(409, 'CPF_JA_CADASTRADO', 'CPF já está no cadastro de MARIA SOUZA (matrícula 45).'),
  );
  assert.equal(c.criados.length, 0);
});

test('equipe inexistente: 404 e o cadastro não é criado', async () => {
  const c = cenario();
  await assert.rejects(c.service.criar({ ...NOVO, equipe_id: 99 }), erro(404, 'EQUIPE_NAO_ENCONTRADA'));
  assert.equal(c.criados.length, 0);
});

test('CPF inválido e nome só com espaços: 400', async () => {
  const c = cenario();
  await assert.rejects(c.service.criar({ ...NOVO, cpf: '52998224724' }), erro(400, 'CPF_INVALIDO'));
  await assert.rejects(c.service.criar({ ...NOVO, nome: '   ' }), erro(400, 'NOME_OBRIGATORIO'));
  assert.equal(c.criados.length, 0);
});

const MANUAL = { id: 5, matricula: '900', nome: 'JOAO DA SILVA', cpf: '529.982.247-25', origem_manual: true, tipo_alocacao: null };

/** PATCH: `foraDaTx` guarda os updates feitos sem transação e `naTx`, os da transação. */
function cenarioPatch(atual: any, outros: any[] = [], chaveOcupada = false, lidoFora = atual) {
  const foraDaTx: any[] = [];
  const naTx: any[] = [];
  const escala: any[] = [];
  const consultas: string[] = [];
  const todos = [atual, ...outros];
  const update = (lista) => async ({ where, data }) => {
    lista.push(where.id === atual.id ? data : { id: where.id, ...data });
    return { ...todos.find((t) => t.id === where.id), ...data };
  };
  const tx = {
    $queryRaw: async (q) => {
      consultas.push(q.sql);
      if (q.sql.includes('dbo.CadastroColaboradores')) return todos.filter((t) => t.ativo !== false);
      return chaveOcupada ? [{ achou: 1 }] : [];
    },
    $executeRaw: async (q) => { escala.push(q); return 1; },
    cadastroColaboradores: { findUnique: async () => atual, update: update(naTx) },
  };
  const service = new ColaboradoresService({
    $transaction: (f) => f(tx),
    cadastroColaboradores: { findUnique: async () => lidoFora, update: update(foraDaTx) },
  });
  return { service, foraDaTx, naTx, escala, consultas };
}

test('PATCH de nome, matrícula ou CPF em cadastro confirmado: 400 e nada gravado', async () => {
  for (const dto of [{ nome: 'OUTRO' }, { matricula: '901' }, { cpf: '52998224725' }]) {
    const c = cenarioPatch({ ...MANUAL, origem_manual: false });
    await assert.rejects(
      c.service.atualizar(5, dto),
      erro(400, 'CADASTRO_CONFIRMADO', 'Cadastro já confirmado pela folha: nome, matrícula e CPF não mudam mais.'),
    );
    assert.equal(c.foraDaTx.length + c.naTx.length + c.escala.length, 0);
  }
});

test('PATCH de nome em cadastro manual: grava normalizado e troca a chave na escala', async () => {
  const c = cenarioPatch(MANUAL);
  const r = await c.service.atualizar(5, { nome: ' joão de  souza ' });
  assert.equal(r.nome, 'JOAO DE SOUZA');
  assert.equal(c.naTx.length, 1);
  assert.equal(c.naTx[0].nome, 'JOAO DE SOUZA');
  assert.ok(!('matricula' in c.naTx[0]) && !('cpf' in c.naTx[0]));
  assert.equal(c.escala.length, 6);
  assert.deepEqual(c.escala[0].values, ['900', 'JOAO DE SOUZA', '900', 'JOAO DA SILVA']);
});

test('PATCH só de CPF: grava com máscara e não toca na escala', async () => {
  const c = cenarioPatch({ ...MANUAL, cpf: null });
  await c.service.atualizar(5, { cpf: '52998224725' });
  assert.equal(c.naTx[0].cpf, '529.982.247-25');
  assert.equal(c.escala.length, 0);
  assert.ok(!c.consultas.some((s) => s.includes('Escala')));
});

test('PATCH de matrícula já usada por outro: 409 e nada gravado', async () => {
  const c = cenarioPatch(MANUAL, [{ id: 1, matricula: '45', nome: 'MARIA SOUZA', cpf: null }]);
  await assert.rejects(c.service.atualizar(5, { matricula: '45' }), erro(409, 'MATRICULA_JA_CADASTRADA'));
  assert.equal(c.naTx.length + c.escala.length, 0);
});

test('PATCH com a chave nova ocupada na escala: 409 e nada gravado', async () => {
  const c = cenarioPatch(MANUAL, [], true);
  await assert.rejects(
    c.service.atualizar(5, { matricula: '123' }),
    erro(409, 'CHAVE_ESCALA_EM_USO', 'Escala: já existe outra pessoa como 123 - JOAO DA SILVA. Nada foi alterado.'),
  );
  assert.equal(c.naTx.length + c.escala.length, 0);
});

test('PATCH sem mudar a identificação não confere duplicidade, mesmo com matrícula repetida', async () => {
  const repetida = [{ id: 1, matricula: '900', nome: 'MARIA SOUZA', cpf: null }];
  for (const [atual, dto] of [
    [{ ...MANUAL, origem_manual: false }, { whatsapp: '65999998888' }],
    [MANUAL, { whatsapp: '65999998888', nome: 'João da Silva', matricula: '900', cpf: '52998224725' }],
  ]) {
    const c = cenarioPatch(atual, repetida);
    const r = await c.service.atualizar(5, dto);
    assert.equal(r.whatsapp, '5565999998888');
    assert.equal(c.foraDaTx.length + c.naTx.length, 1);
    assert.equal(c.escala.length, 0);
  }
});

test('PATCH de identificação decide pela linha lida na transação: folha confirmou no meio, 400', async () => {
  const c = cenarioPatch({ ...MANUAL, origem_manual: false }, [], false, MANUAL);
  await assert.rejects(c.service.atualizar(5, { nome: 'OUTRO' }), erro(400, 'CADASTRO_CONFIRMADO'));
  assert.equal(c.foraDaTx.length + c.naTx.length + c.escala.length, 0);
});

test('PATCH ativo=true em cadastro desativado confere duplicidade', async () => {
  const inativo = { ...MANUAL, ativo: false, vigencia_final: null };
  const c = cenarioPatch(inativo, [{ ...MANUAL, id: 8, nome: 'JOAO SILVA' }]);
  await assert.rejects(c.service.atualizar(5, { ativo: true }), erro(409, 'MATRICULA_JA_CADASTRADA'));
  assert.equal(c.naTx.length + c.foraDaTx.length, 0);
  const livre = cenarioPatch(inativo);
  assert.equal((await livre.service.atualizar(5, { ativo: true })).ativo, true);
});

const DA_FOLHA = {
  id: 9, matricula: '900 ', nome: 'JOÃO DA SILVA', cpf: '111.444.777-35', origem_manual: false, ativo: true,
  departamento_folha: 'VAREJO', vigencia_inicial: '2026-12', tipo_alocacao: 'FIXO', centro_custo_padrao: 'VAREJO', whatsapp: null,
};

test('PATCH do CPF que iguala o cadastro à linha da folha: as duas viram uma, no id do manual', async () => {
  const c = cenarioPatch({ ...MANUAL, whatsapp: '5565999998888', vigencia_inicial: '2027-01' }, [DA_FOLHA]);
  const r = await c.service.atualizar(5, { cpf: '11144477735', tipo_alocacao: null, centro_custo_padrao: null });
  assert.equal(c.naTx.length, 2);
  assert.equal(c.naTx[0].id, 9);
  assert.equal(c.naTx[0].ativo, false);
  assert.equal(r.id, 5);
  assert.equal(r.origem_manual, false);
  assert.equal(r.nome, 'JOÃO DA SILVA');
  assert.equal(r.departamento_folha, 'VAREJO');
  assert.equal(r.vigencia_inicial, '2026-12');
  assert.equal(r.tipo_alocacao, 'FIXO');
  assert.equal(r.centro_custo_padrao, 'VAREJO');
  assert.equal(r.whatsapp, '5565999998888');
  assert.deepEqual(c.escala[0].values, ['900', 'JOÃO DA SILVA', '900', 'JOAO DA SILVA']);
});

test('PATCH do CPF igual ao de cadastro com outra matrícula continua 409', async () => {
  const c = cenarioPatch(MANUAL, [{ ...DA_FOLHA, matricula: '45' }]);
  await assert.rejects(c.service.atualizar(5, { cpf: '11144477735' }), erro(409, 'CPF_JA_CADASTRADO'));
  assert.equal(c.naTx.length + c.escala.length, 0);
});
