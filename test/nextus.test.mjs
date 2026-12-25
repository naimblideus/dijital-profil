/* "Nextus" kestirmesi: menü sunucudan, komut var olan uca — node --test test/nextus.test.mjs */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, istanbulBugun } from '../sunucu/plan.mjs';
import { networkBelleginiSifirla } from '../sunucu/network.mjs';
import { MENU, komutBul, menuMetni, ogunAyir } from '../sunucu/nextus.mjs';

const PLAN_ANAHTAR = 'makine-anahtari-0123456789abcdef';
const KAFA = 'kestirme-anahtari-0123456789abcdef';
let sunucu, adres, klasor;

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'nextus-test-'));
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});
after(async () => { await new Promise((r) => sunucu.close(r)); fs.rmSync(klasor, { recursive: true, force: true }); });
beforeEach(() => {
  Object.assign(process.env, { PLAN_SIFRE: 'deneme-sifre-123', PLAN_ANAHTAR, KAFA_ANAHTAR: KAFA, PLAN_VERI: klasor, PLAN_TAKVIM: 'kapali' });
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla(); networkBelleginiSifirla();
});

const istek = async (yol, { govde, anahtar = KAFA } = {}) => {
  const c = await fetch(adres + yol, {
    method: govde === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + anahtar, Connection: 'close', ...(govde === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: govde === undefined ? undefined : JSON.stringify(govde)
  });
  const ham = await c.text();
  let v = null; try { v = JSON.parse(ham); } catch { /* düz metin */ }
  return { durum: c.status, v, ham };
};
const komut = (k, metin = '') => istek('/api/plan/nextus?ne=komut', { govde: { komut: k, metin } });
const plan = async () => (await istek('/api/plan', { anahtar: PLAN_ANAHTAR })).v;

test('menü: her satır kendi komutuna döner, anahtarsız 401', async () => {
  const r = await istek('/api/plan/nextus?ne=menu');
  assert.equal(r.durum, 200);
  assert.equal(r.ham, menuMetni());
  r.ham.split('\n').forEach((s, i) => assert.equal(komutBul(s).kod, MENU[i].kod));
  assert.equal((await istek('/api/plan/nextus?ne=menu', { anahtar: 'yanlis' })).durum, 401);
});

test('kafama at: iş bugüne düşer; boş dikte bir şey eklemez', async () => {
  assert.equal((await komut('Kafama at 🎤', 'Baskıcıyı ara')).v.bildirim, 'Kafana attım ✓');
  assert.equal((await komut('Kafama at 🎤', '  ')).durum, 400);
  const g = (await plan()).gorevler.filter((x) => x.gun === istanbulBugun());
  assert.equal(g.length, 1);
});

test('su, kreatin, kalori aynı güne toplanır', async () => {
  await komut('Su içtim');
  await komut('Su içtim');
  await komut('Kreatin aldım');
  const r = await komut('Kalori ekle 🎤', '650 kalori 35 gram protein');
  assert.match(r.v.bildirim, /Su 2\/8/);
  assert.match(r.v.bildirim, /650 kcal/);
  assert.deepEqual((await plan()).saglik[istanbulBugun()], { su: 2, kreatin: true, kalori: 650, protein: 35 });
  assert.equal((await komut('Kalori ekle 🎤', 'tavuk yedim')).durum, 400);
});

test('network notu kutuya düşer', async () => {
  assert.equal((await komut('Network notu 🎤', 'Ahmet Yılmaz’la kahve içtik')).durum, 200);
  const d = (await istek('/api/network/durum', { anahtar: PLAN_ANAHTAR })).v;
  assert.match(JSON.stringify(d), /Ahmet Yılmaz/);
});

test('yanlış anahtar ve bilinmeyen komut tek bildirimle döner, plan değişmez', async () => {
  const r = await istek('/api/plan/nextus?ne=komut', { govde: { komut: 'Su içtim' }, anahtar: 'yanlis' });
  assert.equal(r.durum, 401);
  assert.match(r.v.bildirim, /Anahtar geçersiz/);
  const b = await komut('Hepsini sil');
  assert.equal(b.durum, 400);
  assert.ok(b.v.bildirim);
  assert.equal((await plan()).gorevler.length, 0);
});

test('öğün ayırma', () => {
  assert.deepEqual(ogunAyir('Kalori 650, protein 35'), { kalori: 650, protein: 35 });
  assert.deepEqual(ogunAyir('1.200 kalori'), { kalori: 1200, protein: 0 });
  assert.equal(ogunAyir('65000 kalori'), null);
});
