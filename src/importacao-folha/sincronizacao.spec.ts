// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// Sincronização da folha com prisma falso. CommonJS sobre dist/ pelo mesmo
// motivo do comissoes/ferias.spec.ts (imports sem extensão).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sincronizarCadastro } = require('../../dist/importacao-folha/sincronizacao');

function prismaFalso(brutos, ativos) {
  const criados: any[] = [];
  const fechados: any[] = [];
  return {
    criados,
    fechados,
    importacaoFolhaBruta: { findMany: async () => brutos },
    cadastroColaboradores: {
      findMany: async () => ativos,
      updateMany: async (a) => { fechados.push(a); return { count: 1 }; },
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
