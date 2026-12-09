// Rodar: npm test  (node --experimental-strip-types --test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WhatsappInvalido, normalizarWhatsapp } from './whatsapp.ts';

test('DDD + número ganham o 55; com 55 fica igual; máscara vira dígitos', () => {
  assert.equal(normalizarWhatsapp('65999998888'), '5565999998888');
  assert.equal(normalizarWhatsapp('6533334444'), '556533334444');
  assert.equal(normalizarWhatsapp('5565999998888'), '5565999998888');
  assert.equal(normalizarWhatsapp('(65) 99999-9999'), '5565999999999');
  assert.equal(normalizarWhatsapp('+55 (65) 3333-4444'), '556533334444');
});

test('vazio e só espaços viram null', () => {
  assert.equal(normalizarWhatsapp(''), null);
  assert.equal(normalizarWhatsapp('   '), null);
  assert.equal(normalizarWhatsapp(null), null);
  assert.equal(normalizarWhatsapp(undefined), null);
});

test('9 dígitos, 14 dígitos e 12 dígitos sem 55 são inválidos', () => {
  for (const v of ['999998888', '55659999988887', '446599998888']) {
    assert.throws(() => normalizarWhatsapp(v), WhatsappInvalido, v);
  }
});
