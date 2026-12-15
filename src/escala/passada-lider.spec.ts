// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// Aviso diário ao líder com repositório em memória e runner falso (nenhuma
// mensagem real). CommonJS sobre dist/ porque passada-lider.ts importa arquivos locais.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decidirAvisoLider, executarPassadaLider } = require('../../dist/escala/passada-lider');
const { comTrava } = require('../../dist/escala/trava');

const DATA = '2026-12-15'; // terça-feira

test('decidirAvisoLider: só folga', () => {
  const d = decidirAvisoLider('Loja', [{ nome: 'ANA MARIA SOUZA', codigo: 'F' }, { nome: 'BRUNO LIMA', codigo: '' }], DATA);
  assert.deepEqual(d, { envia: true, corpo: 'Hoje, terça-feira 15/12, na equipe Loja:\nFolga: Ana Souza.' });
});

test('decidirAvisoLider: folga + férias + atestado, nomes ordenados', () => {
  const d = decidirAvisoLider('Loja', [
    { nome: 'BRUNO LIMA', codigo: 'F' }, { nome: 'ANA SOUZA', codigo: 'F' },
    { nome: 'CARLA DIAS', codigo: 'FE' }, { nome: 'DAVI DOS REIS', codigo: 'A' }, { nome: 'EVA', codigo: 'D' },
  ], DATA);
  assert.equal(d.corpo, 'Hoje, terça-feira 15/12, na equipe Loja:\nFolga: Ana Souza e Bruno Lima.\nFérias: Carla Dias.\nAtestado: Davi Reis.');
});

test('decidirAvisoLider: ninguém ausente e empresa fechada', () => {
  assert.deepEqual(decidirAvisoLider('Loja', [{ nome: 'ANA', codigo: '' }, { nome: 'BIA', codigo: 'D' }], DATA), { envia: false, motivo: 'sem_ausencia' });
  assert.deepEqual(decidirAvisoLider('Loja', [{ nome: 'ANA', codigo: 'X' }, { nome: 'BIA', codigo: 'F' }], DATA), { envia: false, motivo: 'fechada' });
});

const p = (matricula, nome) => ({ matricula, nome });
const cad = (matricula, nome, whatsapp, nome_aviso: string | null = null) => ({ matricula, nome, whatsapp, nome_aviso });

function cenario({ dias, equipes, cadastro, respostas = {} }: any) {
  const linhas: any[] = [];
  const chamadas: any[] = [];
  const escritas: any[] = [];
  const falhas: any[] = [];
  let seq = 0;
  const repo = {
    diasDaSemana: async () => dias,
    equipesMoveis: async () => equipes,
    cadastroVigente: async () => cadastro,
    avisosDoDia: async (data) => linhas.filter((l) => l.data === data).map((l) => ({ ...l })),
    inserirPendente: async (l) => {
      escritas.push('inserir');
      if (linhas.some((x) => x.equipe_id === l.equipe_id && x.data === l.data && x.matricula === l.matricula && x.nome === l.nome)) return false;
      linhas.push({ id: ++seq, ...l, status: 'pendente' });
      return seq;
    },
    reivindicar: async (id, anterior) => {
      escritas.push('reivindicar');
      const l = linhas.find((x) => x.id === id);
      if (l.status !== anterior) return false;
      l.status = 'pendente';
      return true;
    },
    atualizar: async (id, d) => {
      escritas.push('atualizar');
      Object.assign(linhas.find((x) => x.id === id), { status: d.status, detalhe: d.detalhe });
    },
  };
  const runner = {
    enviarColaborador: async (corpo) => {
      chamadas.push(corpo);
      const r = respostas[corpo.telefone];
      const v = typeof r === 'function' ? r() : r;
      if (v instanceof Error) throw v;
      return v ?? { status: 200 };
    },
  };
  const deps = { repo, runner, pausa: async () => {}, telefoneTeste: '5565900000000', avisarFalha: (data, f) => falhas.push({ data, f }) };
  return { deps, linhas, chamadas, escritas, falhas };
}

/** Equipe Loja: Ana de folga na terça e líder da equipe junto com Carla. */
const base = (extra: any = {}) => ({
  dias: [{ matricula: '1', nome: 'ANA SOUZA', data: DATA, codigo: 'F', movel: 1 }, { matricula: '4', nome: 'DAVI REIS', data: DATA, codigo: 'F', movel: 1 }],
  equipes: [{ id: 1, nome: 'Loja', pessoas: [p('1', 'ANA SOUZA'), p('2', 'BRUNO LIMA')], lideres: [p('1', 'ANA SOUZA'), p('3', 'CARLA DIAS')] }],
  cadastro: [cad('1', 'ANA SOUZA', '5565911111111', 'Aninha'), cad('3', 'CARLA DIAS', '5565933333333')],
  ...extra,
});

test('passada: uma mensagem por líder (inclusive o que está na lista); segunda rodada não repete', async () => {
  const c = cenario(base());
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa' });
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa' });
  assert.equal(c.chamadas.length, 2);
  assert.equal(c.chamadas[0].texto, 'Bom dia, Aninha. Hoje, terça-feira 15/12, na equipe Loja:\nFolga: Ana Souza.');
  assert.match(c.chamadas[1].texto, /^Bom dia, Carla\. /);
  assert.equal(c.chamadas[0].registrar_resposta, true);
  assert.ok(c.linhas.every((l) => l.status === 'enviado'));
});

test('passada: líder sem WhatsApp ou sem cadastro → sem_telefone; última avisa a falha', async () => {
  const c = cenario(base({ cadastro: [cad('1', 'ANA SOUZA', null)] }));
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa', ultima: true });
  assert.equal(c.chamadas.length, 0);
  assert.deepEqual(c.linhas.map((l) => [l.nome, l.status, l.detalhe]), [['ANA SOUZA', 'sem_telefone', null], ['CARLA DIAS', 'sem_telefone', 'sem cadastro vigente']]);
  assert.deepEqual(c.falhas[0].f, [
    { equipe: 'Loja', lider: 'ANA SOUZA', motivo: 'sem WhatsApp cadastrado' },
    { equipe: 'Loja', lider: 'CARLA DIAS', motivo: 'sem WhatsApp cadastrado' },
  ]);
});

test('passada: erro seguido de repetição que envia', async () => {
  let falha = true;
  const c = cenario(base({ respostas: { '5565933333333': () => (falha ? { status: 500 } : { status: 200 }) } }));
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa' });
  assert.equal(c.linhas.find((l) => l.nome === 'CARLA DIAS').status, 'erro');
  falha = false;
  await executarPassadaLider(c.deps, { data: DATA, modo: 'repeticao' });
  assert.equal(c.chamadas.length, 3, 'Ana não é reenviada; Carla, sim');
  assert.ok(c.linhas.every((l) => l.status === 'enviado'));
});

test('passada: escala não carregada → ninguém recebe; só a última avisa', async () => {
  const c = cenario(base({ dias: [] }));
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa' });
  assert.equal(c.falhas.length, 0);
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa', ultima: true });
  assert.equal(c.chamadas.length, 0);
  assert.equal(c.escritas.length, 0);
  assert.deepEqual(c.falhas[0].f, [{ equipe: '', lider: '', motivo: 'escala não carregada' }]);
});

test('passada: teste vai tudo ao telefone de teste, sem gravar', async () => {
  const c = cenario(base({ cadastro: [] }));
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa', teste: true, ultima: true });
  assert.equal(c.chamadas.length, 2);
  assert.ok(c.chamadas.every((x) => x.telefone === '5565900000000' && x.registrar_resposta === false));
  assert.match(c.chamadas[1].texto, /^\[teste · para CARLA DIAS\]\nBom dia, Carla\./);
  assert.equal(c.escritas.length, 0);
  assert.equal(c.falhas.length, 0);
});

test('passada: equipe sem ausência não grava; equipe com ausência e sem líder vai para a falha', async () => {
  const c = cenario(base({
    equipes: [
      { id: 1, nome: 'Loja', pessoas: [p('2', 'BRUNO LIMA')], lideres: [p('3', 'CARLA DIAS')] },
      { id: 2, nome: 'Oficina', pessoas: [p('4', 'DAVI REIS')], lideres: [] },
    ],
  }));
  await executarPassadaLider(c.deps, { data: DATA, modo: 'completa', ultima: true });
  assert.equal(c.escritas.length, 0);
  assert.deepEqual(c.falhas[0].f, [{ equipe: 'Oficina', lider: '', motivo: 'equipe sem líder' }]);
});

test('trava compartilhada: com a trava presa a passada do líder não roda', async () => {
  const c = cenario(base());
  const rodou = await comTrava(() => executarPassadaLider(c.deps, { data: DATA, modo: 'completa' }), { ocupada: true });
  assert.equal(rodou, false);
  assert.equal(c.chamadas.length, 0);
});
