/* Plan alarmları (iPhone kestirmesi) + başlamayan blok dürtmesi + su/kreatin/kalori.
   node --test test/alarm-saglik.test.mjs — gerçek sunucu, geçici veri klasörü. */

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, istanbulBugun, planBaslamayanBloklar, planGunOzeti, saglikMetni } from '../sunucu/plan.mjs';
import { aksamMetni, durtmeMetni } from '../sunucu/hatirlatici.mjs';
import { istanbulParcalari } from '../sunucu/takvim.mjs';

const SIFRE = 'deneme-sifre-123';
const PLAN_ANAHTAR = 'makine-anahtari-0123456789abcdef';
const KAFA = 'kestirme-anahtari-0123456789abcdef';

let sunucu, adres, klasor;

before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'alarm-test-'));
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});

after(async () => {
  await new Promise((r) => sunucu.close(r));
  fs.rmSync(klasor, { recursive: true, force: true });
});

beforeEach(() => {
  Object.assign(process.env, { PLAN_SIFRE: SIFRE, PLAN_ANAHTAR, KAFA_ANAHTAR: KAFA, PLAN_VERI: klasor, PLAN_TAKVIM: 'kapali' });
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla();
});

function istek(yol, { yontem = 'GET', govde, anahtar = PLAN_ANAHTAR } = {}) {
  return new Promise((coz, reddet) => {
    const u = new URL(adres);
    const basliklar = { Authorization: 'Bearer ' + anahtar };
    if (govde !== undefined) basliklar['Content-Type'] = 'application/json';
    const i = http.request({ host: u.hostname, port: u.port, path: yol, method: yontem, headers: basliklar }, (c) => {
      const p = [];
      c.on('data', (x) => p.push(x));
      c.on('end', () => {
        const ham = Buffer.concat(p).toString('utf8');
        let v = null;
        try { v = JSON.parse(ham); } catch { /* düz metin */ }
        coz({ durum: c.statusCode, v, ham });
      });
    });
    i.on('error', reddet);
    i.end(govde === undefined ? undefined : JSON.stringify(govde));
  });
}
const islem = (v) => istek('/api/plan/islem', { yontem: 'POST', govde: v });
const plan = () => istek('/api/plan');
const iki = (n) => String(n).padStart(2, '0');
const saat = (dk) => `${iki(Math.floor(dk / 60))}:${iki(dk % 60)}`;
function simdiDk() { const p = istanbulParcalari(new Date()); return p.saat * 60 + p.dakika; }

test('alarmlar: yalnız bugünün gelecek, bitmemiş blokları; ikinci çağrıda tekrar vermez', async (t) => {
  const an = simdiDk();
  if (an > 22 * 60) return t.skip('gece geç: bugün ileri saatli blok kurulamaz');
  const gun = istanbulBugun();
  const ileri = an + 30;
  await islem({ islem: 'ekle', gun, metin: `${saat(ileri)}-${saat(ileri + 30)} Teklif yaz` });
  await islem({ islem: 'ekle', gun, metin: 'Saatsiz iş' });
  if (an >= 60) await islem({ islem: 'ekle', gun, metin: `${saat(an - 60)}-${saat(an - 30)} Geçmiş blok` });

  // Kestirme anahtarı yeter; yanlış anahtar giremez.
  assert.equal((await istek('/api/plan/alarmlar', { anahtar: 'yanlis-anahtar-0123456789abcdef' })).durum, 401);
  const r = await istek('/api/plan/alarmlar', { anahtar: KAFA });
  assert.equal(r.durum, 200);
  assert.deepEqual(r.v, [{ saat: saat(ileri), ad: 'Teklif yaz' }]);
  assert.deepEqual((await istek('/api/plan/alarmlar', { anahtar: KAFA })).v, [], 'aynı blok ikinci kez kurulmaz');

  // Saati değişen blok yeni saatiyle yeniden gelir.
  const g = (await plan()).v.gorevler.find((x) => x.baslik === 'Teklif yaz');
  await islem({ islem: 'duzenle', id: g.id, bas: saat(ileri + 10), bit: saat(ileri + 40) });
  assert.deepEqual((await istek('/api/plan/alarmlar', { anahtar: KAFA })).v.map((x) => x.saat), [saat(ileri + 10)]);
});

test('dürtme: saat 10 dk geçti, odak yok → blok listelenir; odak ya da o işin seansı varsa listelenmez', async () => {
  const gun = istanbulBugun();
  await islem({ islem: 'ekle', gun, metin: '10:00-11:00 Derin iş' });
  const saatte = (s) => new Date(`${gun}T${s}:00+03:00`);
  assert.deepEqual(await planBaslamayanBloklar(saatte('10:05')), [], '10 dk dolmadan dürtmez');
  const l = await planBaslamayanBloklar(saatte('10:12'));
  assert.equal(l.length, 1);
  assert.equal(l[0].baslik, 'Derin iş');
  assert.deepEqual(await planBaslamayanBloklar(saatte('11:05')), [], 'blok bittiyse dürtmez');
  assert.match(durtmeMetni(l[0]), /^10:00 bloğu başlamadı: Derin iş/);

  await islem({ islem: 'seansKaydet', gun, dk: 20, baslik: 'Derin iş', gorevId: l[0].id });
  assert.deepEqual(await planBaslamayanBloklar(saatte('10:12')), [], 'o işin seansı var');
});

test('dürtme: odak sürerken hiçbir blok dürtülmez', async () => {
  const gun = istanbulBugun();
  await islem({ islem: 'ekle', gun, metin: '10:00-11:00 Derin iş' });
  await islem({ islem: 'odak', bitis: new Date(Date.now() + 3600e3).toISOString(), baslik: 'Başka iş' });
  assert.deepEqual(await planBaslamayanBloklar(new Date(Date.now())), []);
});

test('sağlık: kestirmeden su +1, kreatin, kalori+protein eklenir; düz metin özet döner', async () => {
  const yol = '/api/plan/saglik';
  assert.equal((await istek(yol, { yontem: 'POST', govde: { su: 1 }, anahtar: 'yanlis-anahtar-0123456789abcdef' })).durum, 401);
  let r = await istek(yol, { yontem: 'POST', govde: { su: 1 }, anahtar: KAFA });
  assert.equal(r.durum, 200);
  assert.equal(r.ham, 'Bugün: Su 1/8 · kreatin yok');
  await istek(yol, { yontem: 'POST', govde: { su: '1' }, anahtar: KAFA });
  await istek(yol, { yontem: 'POST', govde: { kreatin: true }, anahtar: KAFA });
  await istek(yol, { yontem: 'POST', govde: { kalori: '650', protein: '35' }, anahtar: KAFA });
  r = await istek(yol, { yontem: 'POST', govde: { kalori: 400 }, anahtar: KAFA });
  assert.equal(r.ham, 'Bugün: Su 2/8 · kreatin ✓ · 1050 kcal · 35 g protein');
  assert.equal((await istek(yol, { yontem: 'POST', govde: { kalori: 'çok' }, anahtar: KAFA })).durum, 400);
  assert.equal((await istek(yol, { yontem: 'POST', govde: {}, anahtar: KAFA })).durum, 400);

  const gun = istanbulBugun();
  assert.deepEqual((await plan()).v.saglik[gun], { su: 2, kreatin: true, kalori: 1050, protein: 35 });

  // Ekrandan: geri al (su -1), sıfırla.
  await islem({ islem: 'saglik', gun, su: -1 });
  await islem({ islem: 'saglik', gun, kaloriYap: 0, proteinYap: 0 });
  assert.deepEqual((await plan()).v.saglik[gun], { su: 1, kreatin: true, kalori: 0, protein: 0 });
  assert.equal((await islem({ islem: 'saglik', gun: '2999-01-01', su: 1 })).durum, 400, 'gelecek gün yazılmaz');

  const ozet = await planGunOzeti(gun);
  assert.match(aksamMetni([], [], ozet), /Su 1\/8 · kreatin ✓/);
  assert.equal(saglikMetni({ su: 8, kreatin: false, kalori: 0, protein: 0 }), 'Su 8/8 · kreatin yok');
});
