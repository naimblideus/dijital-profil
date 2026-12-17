/* Network'e toplu kişi yükler (kartvizit listesi, eski rehber dökümü…). Kişi verisi depoya girmez:
   liste dosyası depo dışında durur (kökteki .json dosyalarını Git yok sayar).

     node araclar/network-yukle.mjs kisiler.json            canlı sunucuya yükler
     node araclar/network-yukle.mjs kisiler.json --dene     yalnız ne yapılacağını gösterir
     PLAN_ADRES=http://localhost:3092 PLAN_ANAHTAR=... node araclar/network-yukle.mjs kisiler.json

   Dosya: { "kisiler": [ { ad, sirket?, unvan?, sektor?, telefon?, eposta?, nerede?, yakinlik?, not? } ] }
   Aynı adla (Türkçe harf ve büyük-küçük farkı gözetmeden) ya da aynı telefonla biri varsa yeni kişi açılmaz;
   yalnız boş alanları doldurulur. "not" kişinin hafızasına not olarak düşer ve bilgisayardaki Claude ayrıştırır;
   son görüşme tarihine dokunmaz. Anahtar: PLAN_ANAHTAR ya da gizli klasördeki Plan-canli-ortam.env. */

import fs from 'node:fs';
import { anahtar } from '../hat/network-akil.mjs';

const ADRES = (process.env.PLAN_ADRES || 'https://naim.nextusservis.com').replace(/\/+$/, '');
const [dosya, ...bayraklar] = process.argv.slice(2);
const dene = bayraklar.includes('--dene');
if (!dosya) { console.error('Kullanım: node araclar/network-yukle.mjs kisiler.json [--dene]'); process.exit(1); }

const sade = (s) => String(s || '').toLocaleLowerCase('tr-TR')
  .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const telAnahtari = (t) => { const r = String(t || '').replace(/\D/g, ''); return r.length >= 10 ? r.slice(-10) : ''; };

const liste = JSON.parse(fs.readFileSync(dosya, 'utf8')).kisiler;
if (!Array.isArray(liste)) throw new Error('Dosyada "kisiler" listesi yok');

const k = anahtar();
async function istek(yol, govde) {
  const c = await fetch(ADRES + '/api/network' + yol, {
    method: govde ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + k, ...(govde ? { 'Content-Type': 'application/json' } : {}) },
    body: govde ? JSON.stringify(govde) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  const v = await c.json().catch(() => ({}));
  if (!c.ok) throw new Error(`${yol} ${c.status} ${v.sebep || ''}`);
  return v;
}

const durum = await istek('/durum');
const mevcut = durum.kisiler;
let eklenen = 0, guncellenen = 0, notlar = 0;
const ALANLAR = ['sirket', 'unvan', 'sektor', 'telefon', 'eposta', 'nerede'];

for (const x of liste) {
  if (!x || !x.ad) continue;
  const var_ = mevcut.find((m) => sade(m.ad) === sade(x.ad) || (telAnahtari(x.telefon) && telAnahtari(m.telefon) === telAnahtari(x.telefon)));
  let kisi;
  if (var_) {
    const eksik = Object.fromEntries(ALANLAR.filter((a) => !var_[a] && x[a]).map((a) => [a, x[a]]));
    if (Object.keys(eksik).length) {
      console.log(`güncelle  ${var_.ad}: ${Object.keys(eksik).join(', ')}`);
      if (!dene) kisi = (await istek('/kisi', { id: var_.id, ...eksik })).kisi;
      guncellenen++;
    } else console.log(`var       ${var_.ad}`);
    kisi = kisi || var_;
  } else {
    console.log(`ekle      ${x.ad}${x.sirket ? ' · ' + x.sirket : ''}`);
    if (!dene) {
      const govde = { ad: x.ad, yakinlik: x.yakinlik || 'yeni' };
      for (const a of ALANLAR) if (x[a]) govde[a] = x[a];
      kisi = (await istek('/kisi', govde)).kisi;
      mevcut.push(kisi);
    }
    eklenen++;
  }
  // Aynı not ikinci çalıştırmada tekrar eklenmez.
  if (x.not && !(kisi && kisi.notlar && kisi.notlar.some((n) => sade(n.metin) === sade(x.not)))) {
    if (!dene && kisi) await istek('/not', { kisiId: kisi.id, metin: x.not, temas: false });
    notlar++;
  }
}
console.log(`\n${dene ? '(deneme) ' : ''}${eklenen} eklendi · ${guncellenen} güncellendi · ${notlar} not · ${ADRES}`);
