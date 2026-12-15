// Rodar: npm test  (node --experimental-strip-types --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RESPOSTA_AUTOMATICA, decidirAviso, diaComArtigo, diasDaSemana, ehSegunda, formatarData, hojeCuiaba, nomeTratamento, segundaDaSemana, segundaSeguinte,
} from './aviso-regras.ts';

const FECHO = 'Qualquer dúvida entre em contato com o seu líder ou o RH da empresa.';
const movel = { nome: 'MARIA DE SOUZA', nome_aviso: null, movel: true };
const fixa = { nome: 'JOAO PEREIRA', nome_aviso: null, movel: false };

test('folga na terça', () => {
  assert.deepEqual(decidirAviso(movel, '2026-12-14', { '2026-12-15': 'F' }), {
    envia: true, tipo: 'folga', texto: `Olá Maria, a sua folga para a semana que vem será na terça-feira dia 15/12/2026. ${FECHO}`,
  });
});

test('folga no sábado', () => {
  const r = decidirAviso(movel, '2026-12-14', { '2026-12-19': 'F' });
  assert.equal(r.envia && r.texto, `Olá Maria, a sua folga para a semana que vem será no sábado dia 19/12/2026. ${FECHO}`);
});

test('duas e três folgas', () => {
  assert.deepEqual(decidirAviso(movel, '2026-12-14', { '2026-12-15': 'F', '2026-12-19': 'F' }), {
    envia: true, tipo: 'folgas',
    texto: `Olá Maria, as suas folgas para a semana que vem serão na terça-feira dia 15/12/2026 e no sábado dia 19/12/2026. ${FECHO}`,
  });
  const r = decidirAviso(movel, '2026-12-14', { '2026-12-14': 'F', '2026-12-15': 'F', '2026-12-19': 'F' });
  assert.equal(r.envia && r.texto,
    `Olá Maria, as suas folgas para a semana que vem serão na segunda-feira dia 14/12/2026, na terça-feira dia 15/12/2026 e no sábado dia 19/12/2026. ${FECHO}`);
});

test('retorno de férias na semana de 11/01', () => {
  assert.deepEqual(decidirAviso(movel, '2027-01-11', { '2027-01-11': 'FE', '2027-01-12': 'FE' }), {
    envia: true, tipo: 'retorno_ferias',
    texto: `Olá Maria, na semana que vem, por conta do seu retorno de férias, você não terá folga durante a semana, apenas no domingo. ${FECHO}`,
  });
});

test('início de férias', () => {
  assert.deepEqual(decidirAviso(movel, '2026-12-14', { '2026-12-17': 'FE', '2026-12-18': 'FE', '2026-12-19': 'FE' }), {
    envia: true, tipo: 'inicio_ferias',
    texto: `Olá Maria, na semana que vem, por conta do início das suas férias, você não terá folga durante a semana, apenas no domingo. ${FECHO}`,
  });
});

test('férias de segunda a sábado e férias + X cobrindo a semana não enviam', () => {
  const fe = Object.fromEntries(diasDaSemana('2026-12-14').slice(0, 6).map((d) => [d, 'FE']));
  assert.deepEqual(decidirAviso(movel, '2026-12-14', fe), { envia: false, tipo: 'ferias', grava: true });
  const feX = { ...Object.fromEntries(diasDaSemana('2026-12-21').slice(0, 6).map((d) => [d, 'FE'])), '2026-12-25': 'X', '2026-12-26': 'X' };
  assert.deepEqual(decidirAviso(movel, '2026-12-21', feX), { envia: false, tipo: 'ferias', grava: true });
  assert.deepEqual(decidirAviso(fixa, '2026-12-21', feX), { envia: false, tipo: 'ferias', grava: true });
});

test('sem folga e sem férias = sem_folga', () => {
  assert.deepEqual(decidirAviso(movel, '2026-12-14', {}), { envia: false, tipo: 'sem_folga', grava: true });
});

test('folga fixa em semana normal não envia nem grava', () => {
  assert.deepEqual(decidirAviso(fixa, '2026-12-14', { '2026-12-15': 'F' }), { envia: false, tipo: 'folga_fixa', grava: false });
});

test('semanas de 21/12 e 28/12: sexta e sábado fechados, móvel e fixa recebem', () => {
  const natal = `Olá Maria, na semana que vem a sexta-feira dia 25/12/2026 é feriado e a empresa não abre. A sua folga da semana será no sábado dia 26/12/2026. ${FECHO}`;
  assert.deepEqual(decidirAviso(movel, '2026-12-21', { '2026-12-25': 'X', '2026-12-26': 'X' }), { envia: true, tipo: 'sabado_fechado', texto: natal });
  const r = decidirAviso(fixa, '2026-12-21', { '2026-12-25': 'X', '2026-12-26': 'X' });
  assert.equal(r.envia && r.texto, natal.replace('Maria', 'Joao'));
  const ano = `Olá Maria, na semana que vem a sexta-feira dia 01/01/2027 é feriado e a empresa não abre. A sua folga da semana será no sábado dia 02/01/2027. ${FECHO}`;
  assert.deepEqual(decidirAviso(movel, '2026-12-28', { '2027-01-01': 'X', '2027-01-02': 'X' }), { envia: true, tipo: 'sabado_fechado', texto: ano });
  assert.equal(decidirAviso(fixa, '2026-12-28', { '2027-01-01': 'X', '2027-01-02': 'X' }).envia, true);
});

test('sábado fechado com dois feriados e sem feriado', () => {
  const r = decidirAviso(movel, '2026-12-21', { '2026-12-24': 'X', '2026-12-25': 'X', '2026-12-26': 'X' });
  assert.equal(r.envia && r.texto,
    `Olá Maria, na semana que vem a quinta-feira dia 24/12/2026 e a sexta-feira dia 25/12/2026 são feriados e a empresa não abre. A sua folga da semana será no sábado dia 26/12/2026. ${FECHO}`);
  assert.deepEqual(decidirAviso(fixa, '2026-12-14', { '2026-12-19': 'X' }), {
    envia: true, tipo: 'sabado_fechado', texto: `Olá Joao, na semana que vem a sua folga será no sábado dia 19/12/2026. ${FECHO}`,
  });
});

test('feriado em semana normal entra antes do fecho', () => {
  const r = decidirAviso(movel, '2026-12-14', { '2026-12-16': 'X', '2026-12-18': 'F' });
  assert.equal(r.envia && r.texto,
    `Olá Maria, a sua folga para a semana que vem será na sexta-feira dia 18/12/2026. Na quarta-feira dia 16/12/2026 é feriado e a empresa não abre. ${FECHO}`);
});

test('nome do tratamento', () => {
  assert.equal(nomeTratamento('JOSE AUGUSTO DA SILVA', null), 'Jose');
  assert.equal(nomeTratamento('JOSE AUGUSTO DA SILVA', '  '), 'Jose');
  assert.equal(nomeTratamento('JOSE AUGUSTO DA SILVA', 'Zé Augusto'), 'Zé Augusto');
  const r = decidirAviso({ nome: 'JOSE AUGUSTO DA SILVA', nome_aviso: 'Zé', movel: true }, '2026-12-14', { '2026-12-15': 'F' });
  assert.ok(r.envia && r.texto.startsWith('Olá Zé, '));
});

test('datas', () => {
  assert.equal(segundaSeguinte('2026-12-12'), '2026-12-14');
  assert.equal(segundaSeguinte('2026-12-14'), '2026-12-21');
  assert.equal(segundaSeguinte('2026-12-31'), '2027-01-04');
  assert.ok(ehSegunda('2026-12-14'));
  assert.ok(!ehSegunda('2026-12-15'));
  assert.deepEqual(diasDaSemana('2026-12-28'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(formatarData('2027-01-02'), '02/01/2027');
  assert.equal(diaComArtigo('2026-12-19'), 'no sábado');
  assert.equal(diaComArtigo('2026-12-15'), 'na terça-feira');
  assert.equal(hojeCuiaba(new Date('2026-12-12T03:30:00Z')), '2026-12-11');
  assert.match(RESPOSTA_AUTOMATICA, /^Este número só envia a escala\./);
});

test('atestado: semana toda em A (ou A com X/FE, sem F) não avisa e grava atestado', () => {
  const sem = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'];
  const atestado = { envia: false, tipo: 'atestado', grava: true };
  assert.deepEqual(decidirAviso(movel, '2026-12-14', Object.fromEntries(sem.map((d) => [d, 'A']))), atestado);
  const misto = { '2026-12-14': 'FE', '2026-12-15': 'FE', '2026-12-16': 'A', '2026-12-17': 'A', '2026-12-18': 'X', '2026-12-19': 'A' };
  assert.deepEqual(decidirAviso(movel, '2026-12-14', misto), atestado);
  // sábado fechado: o ramo do sábado também respeita o atestado, inclusive para quem tem folga fixa
  const sabX = { ...Object.fromEntries(sem.map((d) => [d, 'A'])), '2026-12-19': 'X' };
  assert.deepEqual(decidirAviso(movel, '2026-12-14', sabX), atestado);
  assert.deepEqual(decidirAviso(fixa, '2026-12-14', sabX), atestado);
});

test('atestado em parte da semana: com F avisa a folga, sem F é sem_folga; folga fixa segue folga_fixa', () => {
  const r = decidirAviso(movel, '2026-12-14', { '2026-12-14': 'A', '2026-12-15': 'A', '2026-12-17': 'F' });
  assert.equal(r.tipo, 'folga');
  assert.equal(r.envia && r.texto, `Olá Maria, a sua folga para a semana que vem será na quinta-feira dia 17/12/2026. ${FECHO}`);
  assert.deepEqual(decidirAviso(movel, '2026-12-14', { '2026-12-14': 'A', '2026-12-15': 'A' }), { envia: false, tipo: 'sem_folga', grava: true });
  const todaA = Object.fromEntries(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19'].map((d) => [d, 'A']));
  assert.deepEqual(decidirAviso(fixa, '2026-12-14', todaA), { envia: false, tipo: 'folga_fixa', grava: false });
});

test('segundaDaSemana: segunda da semana de segunda a domingo', () => {
  assert.equal(segundaDaSemana('2026-12-14'), '2026-12-14');
  assert.equal(segundaDaSemana('2026-12-17'), '2026-12-14');
  assert.equal(segundaDaSemana('2026-12-20'), '2026-12-14', 'domingo fecha a semana');
  assert.equal(segundaDaSemana('2027-01-01'), '2026-12-28', 'virada de ano');
});
