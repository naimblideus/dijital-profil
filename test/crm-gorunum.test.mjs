/* CRM'deki DeepCore ekranının dar kapısı — node --test test/crm-gorunum.test.mjs */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sunucuOlustur } from '../sunucu/sunucu.mjs';
import { planBelleginiSifirla, istanbulBugun } from '../sunucu/plan.mjs';

const PLAN_ANAHTAR = 'makine-anahtari-0123456789abcdef';
const JETON = 'crm-jetonu-0123456789abcdef';
let sunucu, adres, klasor;
before(async () => {
  klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-gorunum-'));
  sunucu = sunucuOlustur();
  await new Promise((r) => sunucu.listen(0, '127.0.0.1', r));
  adres = `http://127.0.0.1:${sunucu.address().port}`;
});
after(async () => { await new Promise((r) => sunucu.close(r)); fs.rmSync(klasor, { recursive: true, force: true }); });
beforeEach(() => {
  Object.assign(process.env, { PLAN_SIFRE: 'deneme-sifre-123', PLAN_ANAHTAR, NEXUS_CRM_TOKEN: JETON, PLAN_VERI: klasor, PLAN_TAKVIM: 'kapali' });
  for (const f of fs.readdirSync(klasor)) fs.rmSync(path.join(klasor, f), { recursive: true, force: true });
  planBelleginiSifirla();
});
const gonder = async (yol, govde, basliklar) => {
  const c = await fetch(adres + yol, { method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close', ...basliklar }, body: JSON.stringify(govde) });
  return { durum: c.status, v: await c.json() };
};
const crm = (govde, jeton = JETON) => gonder('/api/crm-gorunum', govde, { 'x-nexus-token': jeton });
const islem = (govde) => gonder('/api/plan/islem', govde, { Authorization: 'Bearer ' + PLAN_ANAHTAR });

test('jetonsuz ve yanlış jetonla kapalı; ortamda jeton yoksa hiç çalışmaz', async () => {
  assert.equal((await crm({ istek: 'gun' }, 'yanlis')).durum, 401);
  assert.equal((await crm({ istek: 'gun' }, '')).durum, 401);
  delete process.env.NEXUS_CRM_TOKEN;
  assert.equal((await crm({ istek: 'gun' }, '')).durum, 503);
});

test('ekle, işaretle, günü gör; not ve sağlık dışarı çıkmaz', async () => {
  const r = await crm({ istek: 'ekle', metin: 'Teklifi yolla' });
  assert.equal(r.durum, 200);
  assert.deepEqual(r.v.gorevler.map((g) => [g.baslik, g.bitti]), [['Teklifi yolla', false]]);
  const id = r.v.gorevler[0].id;
  await islem({ islem: 'duzenle', id, not: 'gizli not' });
  const b = await crm({ istek: 'isaretle', id, bitti: true });
  assert.equal(b.v.gorevler[0].bitti, true);
  assert.equal(JSON.stringify(b.v).includes('gizli'), false);
  assert.deepEqual(Object.keys(b.v).sort(), ['gorevler', 'gun', 'hedefler', 'odakta']);
});

test('başka günün işine dokunulmaz; bilinmeyen istek ve boş metin reddedilir', async () => {
  const yarin = new Date(Date.parse(istanbulBugun()) + 86400e3).toISOString().slice(0, 10);
  const e = await islem({ islem: 'ekle', gun: yarin, metin: 'Yarının işi' });
  assert.equal((await crm({ istek: 'isaretle', id: e.v.gorev.id, bitti: true })).durum, 404);
  assert.equal((await crm({ istek: 'sil', id: e.v.gorev.id })).durum, 400);
  assert.equal((await crm({ istek: 'ekle', metin: '  ' })).durum, 400);
  assert.equal((await crm(null)).durum, 400);
});
