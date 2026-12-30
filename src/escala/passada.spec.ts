// Rodar: npm test  (pretest = nest build; node --experimental-strip-types --test)
// Passada de envio da escala com repositório em memória e runner falso (nenhuma
// mensagem real). CommonJS sobre dist/ porque passada.ts importa ./aviso-regras.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { executarPassada, montarResumo, semAcento } = require('../../dist/escala/passada');

const SEMANA = '2026-12-14';

/** Escala: cada pessoa móvel com folga na terça; `ferias` com FE de segunda a sábado. */
function escala(nomes: string[], ferias: string[] = []) {
  const dias: any[] = nomes.map((nome, i) => ({ matricula: String(i + 1), nome, data: '2026-12-15', codigo: 'F', movel: 1 }));
  for (const nome of ferias) {
    for (const data of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) {
      dias.push({ matricula: 'F' + nome, nome, data, codigo: 'FE', movel: 1 });
    }
  }
  return dias;
}

function cenario({ dias, cadastro, respostas = {}, resumoOk = true }: any) {
  const linhas: any[] = [];
  const escritas: any[] = [];
  const chamadas: any[] = [];
  const resumos: any[] = [];
  let seq = 0;
  const repo = {
    diasDaSemana: async () => dias,
    cadastroVigente: async () => cadastro,
    avisosDaSemana: async (semana) => linhas.filter((l) => l.semana === semana).map((l) => ({ ...l })),
    inserirPendente: async (l) => {
      escritas.push(['inserirPendente', l.nome]);
      if (linhas.some((x) => x.matricula === l.matricula && x.nome === l.nome && x.semana === l.semana)) return false;
      const id = ++seq;
      linhas.push({ id, ...l, status: 'pendente', tentativas: 0 });
      return id;
    },
    reivindicar: async (id, anterior) => {
      escritas.push(['reivindicar', id]);
      const l = linhas.find((x) => x.id === id);
      if (!l || l.status !== anterior) return false;
      l.status = 'pendente';
      l.tentativas++;
      return true;
    },
    atualizar: async (id, d) => {
      escritas.push(['atualizar', id]);
      Object.assign(linhas.find((x) => x.id === id), { status: d.status, detalhe: d.detalhe });
    },
    inserirSemEnvio: async (l) => {
      escritas.push(['inserirSemEnvio', l.nome]);
      if (linhas.some((x) => x.matricula === l.matricula && x.nome === l.nome && x.semana === l.semana)) return false;
      linhas.push({ id: ++seq, ...l });
      return true;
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
    enviarResumo: async (texto) => {
      resumos.push(texto);
      return typeof resumoOk === 'function' ? resumoOk() : resumoOk;
    },
  };
  const falhas: any[] = [];
  let pausas = 0;
  const deps = {
    repo, runner,
    pausa: async () => { pausas++; },
    telefoneTeste: '5565900000000',
    estado: { resumoPendente: null },
    avisarFalha: (semana, nomes) => falhas.push({ semana, nomes }),
  };
  return { deps, linhas, escritas, chamadas, resumos, falhas, pausas: () => pausas };
}

const cad = (matricula, nome, whatsapp) => ({ matricula, nome, whatsapp, nome_aviso: null });

test('duas passadas completas seguidas: uma chamada por pessoa, pausa só entre envios', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA', 'BRUNO LIMA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('2', 'BRUNO LIMA', '5565922222222')],
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.chamadas.length, 2);
  assert.equal(c.pausas(), 1);
  assert.ok(c.linhas.every((l) => l.status === 'enviado'));
  assert.match(c.chamadas[0].texto, /^Olá Ana, a sua folga para a semana que vem será na terça-feira dia 15\/12\/2026\./);
  assert.equal(c.chamadas[0].registrar_resposta, true);
  assert.equal(c.resumos.length, 1, 'a segunda passada não tratou ninguém e não manda resumo');
  assert.equal(c.resumos[0], 'Escala da semana de 14/12: 2 enviados.');
});

test('sem whatsapp e sem cadastro → sem_telefone; os outros recebem; resumo cita o motivo', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA', 'BRUNO LIMA', 'CARLA DIAS'], ['DANI REIS']),
    cadastro: [cad('1', 'ANA SOUZA', null), cad('2', 'BRUNO LIMA', '5565922222222')],
  });
  const r = await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.chamadas.length, 1);
  assert.equal(c.chamadas[0].telefone, '5565922222222');
  const st = Object.fromEntries(c.linhas.map((l) => [l.nome, l]));
  assert.equal(st['ANA SOUZA'].status, 'sem_telefone');
  assert.equal(st['CARLA DIAS'].status, 'sem_telefone');
  assert.equal(st['CARLA DIAS'].detalhe, 'sem cadastro vigente');
  assert.equal(st['DANI REIS'].status, 'ferias');
  assert.equal(r.resultados.length, 4);
  assert.equal(
    c.resumos[0],
    'Escala da semana de 14/12: 1 enviado, 1 de férias. Não receberam: Ana Souza (sem WhatsApp cadastrado), Carla Dias (sem WhatsApp cadastrado).',
  );
});

test('runner devolve 422 → sem_whatsapp e os outros recebem', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA', 'BRUNO LIMA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('2', 'BRUNO LIMA', '5565922222222')],
    respostas: { '5565911111111': { status: 422, erro: 'sem_whatsapp' } },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.deepEqual(c.linhas.map((l) => l.status), ['sem_whatsapp', 'enviado']);
  assert.match(c.resumos[0], /Ana Souza \(número sem WhatsApp\)/);
});

test('runner fora na completa → erro; repetição com runner de volta → enviado com um sucesso só', async () => {
  let fora = true;
  const c = cenario({
    dias: escala(['ANA SOUZA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111')],
    respostas: { '5565911111111': () => (fora ? new Error('fetch failed') : { status: 200 }) },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.linhas[0].status, 'erro');
  assert.equal(c.linhas[0].detalhe, 'fetch failed');
  fora = false;
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao' });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao' });
  assert.equal(c.linhas[0].status, 'enviado');
  assert.equal(c.linhas[0].tentativas, 1);
  assert.equal(c.chamadas.length, 2, 'uma falha e um sucesso');
});

test('runner devolve 400 → erro_definitivo; repetição e completa não chamam de novo', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111')],
    respostas: { '5565911111111': { status: 400, erro: 'telefone inválido' } },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.linhas[0].status, 'erro_definitivo');
  assert.equal(c.linhas[0].detalhe, 'HTTP 400: telefone inválido');
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao' });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.chamadas.length, 1);
  assert.match(c.resumos[0], /Ana Souza \(envio recusado\)/);
});

test('5xx vira erro e entra na repetição', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111')],
    respostas: { '5565911111111': { status: 502, erro: 'WhatsApp indisponível' } },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.linhas[0].status, 'erro');
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao' });
  assert.equal(c.chamadas.length, 2);
});

test('semana sem escala: nenhum envio e resumo com "não está carregada"', async () => {
  const c = cenario({ dias: [], cadastro: [cad('1', 'ANA SOUZA', '5565911111111')] });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.chamadas.length, 0);
  assert.equal(c.escritas.length, 0);
  assert.deepEqual(c.resumos, ['Escala da semana de 14/12/2026 não está carregada. Nenhum aviso foi enviado.']);
});

test('teste: tudo para o telefone de teste, com prefixo, sem registrar resposta e sem gravar', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA', 'BRUNO LIMA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('2', 'BRUNO LIMA', '5565922222222')],
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa', teste: true });
  assert.equal(c.chamadas.length, 3, 'duas pessoas e o resumo');
  assert.ok(c.chamadas.every((ch) => ch.telefone === '5565900000000' && ch.registrar_resposta === false));
  assert.ok(c.chamadas[0].texto.startsWith('[teste · para ANA SOUZA]\nOlá Ana'));
  assert.ok(c.chamadas[2].texto.startsWith('[teste · resumo]\nEscala da semana de 14/12: 2 enviados.'));
  assert.equal(c.escritas.length, 0);
  assert.equal(c.resumos.length, 0, 'resumo não vai ao responsável');
});

test('teste: quem não tem WhatsApp no cadastro também vai ao telefone de teste, e o resumo cabe no limite do runner', async () => {
  const nomes = Array.from({ length: 40 }, (_, i) => `COLABORADOR DE NOME COMPRIDO ${String.fromCharCode(65 + (i % 26))}${i}`);
  // runner em 502: todo mundo entra na lista de "não receberam" e o resumo passaria de 1.000 caracteres
  const c = cenario({ dias: escala(nomes), cadastro: [], respostas: { '5565900000000': { status: 502 } } });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa', teste: true });
  assert.equal(c.chamadas[0].telefone, '5565900000000');
  assert.ok(c.chamadas[0].texto.startsWith(`[teste · para ${nomes[0]} · sem WhatsApp cadastrado]\n`));
  const resumo = c.chamadas[c.chamadas.length - 1].texto;
  assert.ok(resumo.startsWith('[teste · resumo]\n') && resumo.length <= 1000, `resumo com ${resumo.length} caracteres`);
  assert.equal(c.escritas.length, 0);
});

test('última passada com erro sobrando → avisarFalha com os nomes; sem erro → não chama', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA', 'BRUNO LIMA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('2', 'BRUNO LIMA', '5565922222222')],
    respostas: { '5565911111111': new Error('timeout') },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao', ultima: true });
  assert.deepEqual(c.falhas, [{ semana: SEMANA, nomes: ['Ana Souza'] }]);

  const ok = cenario({
    dias: escala(['ANA SOUZA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111')],
  });
  await executarPassada(ok.deps, { semana: SEMANA, modo: 'completa' });
  await executarPassada(ok.deps, { semana: SEMANA, modo: 'repeticao', ultima: true });
  assert.equal(ok.falhas.length, 0);
});

test('resumo não entregue é reenviado na passada seguinte; na última, ainda pendente → avisarFalha', async () => {
  let entrega = false;
  const c = cenario({
    dias: escala(['ANA SOUZA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111')],
    resumoOk: () => entrega,
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.deps.estado.resumoPendente, 'Escala da semana de 14/12: 1 enviado.');
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao', ultima: true });
  assert.equal(c.resumos.length, 2);
  assert.deepEqual(c.falhas, [{ semana: SEMANA, nomes: [] }]);
  entrega = true;
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao' });
  assert.equal(c.resumos.length, 3);
  assert.equal(c.deps.estado.resumoPendente, null);
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao' });
  assert.equal(c.resumos.length, 3, 'entregue, não repete');
  assert.equal(c.chamadas.length, 1);
});

test('completa que não rodou: a repetição trata quem não tem linha e a última avisa quem falhou', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA', 'BRUNO LIMA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('2', 'BRUNO LIMA', '5565922222222')],
    respostas: { '5565922222222': new Error('fetch failed') },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao', ultima: true });
  assert.deepEqual(c.linhas.map((l) => l.status), ['enviado', 'erro']);
  assert.deepEqual(c.falhas, [{ semana: SEMANA, nomes: ['Bruno Lima'] }]);
});

test('runner fora: depois de 3 erros seguidos o resto não chama o runner e fica em erro', async () => {
  const nomes = ['ANA SOUZA', 'BRUNO LIMA', 'CARLA DIAS', 'DANI REIS', 'EDU ALVES'];
  const c = cenario({
    dias: escala(nomes),
    cadastro: nomes.map((n, i) => cad(String(i + 1), n, `55659000000${i}`)),
    respostas: Object.fromEntries(nomes.map((_, i) => [`55659000000${i}`, new Error('timeout')])),
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.chamadas.length, 3);
  assert.equal(c.pausas(), 2);
  assert.ok(c.linhas.every((l) => l.status === 'erro'));
  assert.equal(c.linhas[4].detalhe, 'não tentado: runner sem resposta');
});

test('runner 504 (envio não confirmado) → pendente, sem reenvio', async () => {
  const c = cenario({
    dias: escala(['ANA SOUZA']),
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111')],
    respostas: { '5565911111111': { status: 504, erro: 'envio_nao_confirmado' } },
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'repeticao', ultima: true });
  assert.equal(c.linhas[0].status, 'pendente');
  assert.equal(c.chamadas.length, 1);
  assert.deepEqual(c.falhas, [{ semana: SEMANA, nomes: ['Ana Souza'] }]);
});

test('WAHA mudo: depois de 3 respostas 504 seguidas o resto não chama o runner e fica em erro para a repetição', async () => {
  const nomes = ['ANA SOUZA', 'BRUNO LIMA', 'CARLA DIAS', 'DANI REIS', 'EDU ALVES'];
  const c = cenario({
    dias: escala(nomes),
    cadastro: nomes.map((n, i) => cad(String(i + 1), n, `55659000000${i}`)),
    respostas: Object.fromEntries(nomes.map((_, i) => [`55659000000${i}`, { status: 504, erro: 'envio_nao_confirmado' }])),
  });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.equal(c.chamadas.length, 3);
  assert.deepEqual(c.linhas.map((l) => l.status), ['pendente', 'pendente', 'pendente', 'erro', 'erro']);
});

test('montarResumo: pendente vira "envio não confirmado" e sem_folga aparece', () => {
  assert.equal(
    montarResumo(SEMANA, [
      { nome: 'ANA SOUZA', status: 'pendente' },
      { nome: 'BRUNO LIMA', status: 'sem_folga' },
      { nome: 'CARLA DIAS', status: null },
    ]),
    'Escala da semana de 14/12: 0 enviados. Não receberam: Ana Souza (envio não confirmado), Bruno Lima (sem folga na escala).',
  );
});

test('envio só para alguns: quem ficou de fora não é chamado nem gravado, e recebe na passada completa seguinte', async () => {
  const { agruparPessoas, escolherPessoas } = require('../../dist/escala/passada');
  const dias = escala(['ANA SOUZA', 'BRUNO LIMA', 'CARLA DIAS']);
  const c = cenario({
    dias,
    cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('2', 'BRUNO LIMA', '5565922222222'), cad('3', 'CARLA DIAS', '5565933333333')],
  });
  const { chaves, problemas } = escolherPessoas(agruparPessoas(dias), ['bruno']);
  assert.deepEqual(problemas, []);
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa', apenas: chaves });
  assert.deepEqual(c.chamadas.map((ch) => ch.telefone), ['5565922222222']);
  assert.deepEqual(c.linhas.map((l) => l.nome), ['BRUNO LIMA']);
  assert.deepEqual(c.resumos, ['Escala da semana de 14/12: 1 enviado.']);
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.deepEqual(c.chamadas.map((ch) => ch.telefone), ['5565922222222', '5565911111111', '5565933333333'], 'o Bruno não recebe de novo');
});

test('escolherPessoas: sem acento nem maiúscula; termo sem ninguém ou com mais de uma pessoa vira problema', () => {
  const { escolherPessoas } = require('../../dist/escala/passada');
  const pessoas = new Map([['1|JOSE AUGUSTO LIMA', { nome: 'JOSE AUGUSTO LIMA' }], ['2|JOSE CARLOS REIS', { nome: 'JOSE CARLOS REIS' }]]);
  assert.deepEqual(escolherPessoas(pessoas, ['josé  augusto', 'Reis']), { chaves: ['1|JOSE AUGUSTO LIMA', '2|JOSE CARLOS REIS'], problemas: [] });
  const r = escolherPessoas(pessoas, ['jose', 'maria', ' ']);
  assert.deepEqual(r.chaves, []);
  assert.equal(r.problemas.length, 3);
  assert.match(r.problemas[0], /bate em 2 pessoas \(JOSE AUGUSTO LIMA, JOSE CARLOS REIS\)/);
  assert.match(r.problemas[1], /ninguém com esse nome/);
});

test('semana já começada (envio atrasado): o texto fala "esta semana"', async () => {
  const c = cenario({ dias: escala(['ANA SOUZA']), cadastro: [cad('1', 'ANA SOUZA', '5565911111111')] });
  c.deps.hoje = '2026-12-14';
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.match(c.chamadas[0].texto, /^Olá Ana, a sua folga para esta semana será na terça-feira dia 15\/12\/2026\./);
  const d = cenario({ dias: escala(['ANA SOUZA']), cadastro: [cad('1', 'ANA SOUZA', '5565911111111')] });
  d.deps.hoje = '2026-12-12';
  await executarPassada(d.deps, { semana: SEMANA, modo: 'completa' });
  assert.match(d.chamadas[0].texto, /a sua folga para a semana que vem será/);
});

test('statusDoRunner: 200 enviado, 422 sem WhatsApp, 504 pendente, 400 definitivo, o resto erro com o motivo', () => {
  const { statusDoRunner } = require('../../dist/escala/passada');
  assert.deepEqual(statusDoRunner({ status: 200 }), { status: 'enviado', detalhe: null });
  assert.deepEqual(statusDoRunner({ status: 422 }), { status: 'sem_whatsapp', detalhe: null });
  assert.equal(statusDoRunner({ status: 504 }).status, 'pendente');
  assert.equal(statusDoRunner({ status: 400 }).status, 'erro_definitivo');
  assert.deepEqual(statusDoRunner({ status: 502, erro: 'WhatsApp indisponível' }), { status: 'erro', detalhe: 'HTTP 502: WhatsApp indisponível' });
});

test('pessoa de atestado a semana toda: grava atestado, não chama o runner e o resumo conta', async () => {
  const dias = escala(['ANA SOUZA']);
  for (const data of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) {
    dias.push({ matricula: '9', nome: 'EVA MOTA', data, codigo: 'A', movel: 1 });
  }
  const c = cenario({ dias, cadastro: [cad('1', 'ANA SOUZA', '5565911111111'), cad('9', 'EVA MOTA', '5565999999999')] });
  await executarPassada(c.deps, { semana: SEMANA, modo: 'completa' });
  assert.deepEqual(c.chamadas.map((ch) => ch.telefone), ['5565911111111']);
  assert.equal(c.linhas.find((l) => l.nome === 'EVA MOTA').status, 'atestado');
  assert.equal(c.resumos[0], 'Escala da semana de 14/12: 1 enviado, 1 de atestado.');
});

test('semAcento: maiúsculas, sem acento e com espaço único', () => {
  assert.equal(semAcento('  joão   da  sílva '), 'JOAO DA SILVA');
});
