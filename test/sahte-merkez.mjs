/* Sahte Nexus Merkez MCP ucu (/api/mcp, Bearer). Testler ve yerel deneme gerçek Merkez'e dokunmadan bununla
   çalışır. Bütün kişiler, firmalar ve işler uydurmadır. */

import http from 'node:http';

const kv = (s) => ({ kullanici_verisi: s });
const gun = (n) => new Date(Date.now() + n * 86400e3).toISOString();

export function sahteMerkezVerisi() {
  const kisiler = [
    { kimId: 'kurucu000001', ad: kv('Kurucu Örnek'), rol: 'YONETICI', urunKod: null, birim: null, lider: false, moladaDonus: null, haftalikSaat: null, egitim: null },
    { kimId: 'teknik000001', ad: kv('Deniz Deneme'), rol: 'TEKNIK', urunKod: 'servis', birim: null, lider: false, moladaDonus: null, haftalikSaat: null, egitim: { rol: 'TEKNIK', siradaki: 'ILK_IS', bitti: false, aramaAcik: true } },
    { kimId: 'teknik000002', ad: kv('Ece Sınama'), rol: 'TEKNIK', urunKod: 'dolap', birim: null, lider: false, moladaDonus: null, haftalikSaat: null, egitim: { rol: 'TEKNIK', siradaki: 'TELEGRAM', bitti: false, aramaAcik: true } },
    { kimId: 'satis0000001', ad: kv('Lider Örnekoğlu'), rol: 'SATIS', urunKod: 'servis', birim: 1, lider: true, moladaDonus: null, haftalikSaat: 6, egitim: { rol: 'ARAYAN', siradaki: null, bitti: true, aramaAcik: true } },
    { kimId: 'satis0000002', ad: kv('Arda Arayan'), rol: 'SATIS', urunKod: 'servis', birim: 1, lider: false, moladaDonus: null, haftalikSaat: 4, egitim: { rol: 'ARAYAN', siradaki: 'TELEGRAM', bitti: false, aramaAcik: false } },
    { kimId: 'satis0000003', ad: kv('Bora Bekler'), rol: 'SATIS', urunKod: null, birim: 4, lider: false, moladaDonus: null, haftalikSaat: 2, egitim: { rol: 'ICERIK', siradaki: 'TELEGRAM', bitti: false, aramaAcik: true } },
    { kimId: 'satis0000004', ad: kv('Cem Molada'), rol: 'SAHA', urunKod: 'servis', birim: 2, lider: false, moladaDonus: gun(5), haftalikSaat: 4, egitim: { rol: 'UZMAN', siradaki: 'DERS:nasil-akademi', bitti: false, aramaAcik: true } },
    { kimId: 'satis0000005', ad: kv('Dila Topluluk'), rol: 'SATIS', urunKod: null, birim: 7, lider: false, moladaDonus: null, haftalikSaat: 4, egitim: { rol: 'TOPLULUK', siradaki: 'TELEGRAM', bitti: false, aramaAcik: true } }
  ];
  const g = (id, durum, kimId, kimAd, ek = {}) => ({
    id, baslik: kv(ek.baslik || `Örnek iş ${id}`), durum, projeKod: ek.proje || 'servis', hat: ek.hat ?? 0, kimId, kimAd: kimAd ? kv(kimAd) : null,
    dogrulayanId: 'kurucu000001', dogrulayanAd: kv('Kurucu Örnek'), oncelik: ek.oncelik || 2, teslimTarihi: ek.teslim ?? gun(5),
    kaynak: 'AI', onerilenKimId: null, onerilenKimAd: null, tahminDk: 60, gercekDk: null, guncelleme: ek.guncelleme || gun(-1)
  });
  const gorevler = {
    YAPILIYOR: [g(11, 'YAPILIYOR', 'teknik000001', 'Deniz Deneme', { baslik: 'Demo hesabında kurulumu prova et', teslim: gun(-6), guncelleme: gun(-12), oncelik: 1 })],
    VERILDI: [g(12, 'VERILDI', 'teknik000002', 'Ece Sınama', { proje: 'dolap', baslik: 'Etiket sayfasını telefonda dene' }),
      g(13, 'VERILDI', 'satis0000001', 'Lider Örnekoğlu', { hat: 1, baslik: 'İlk 20 aramanın listesini çıkar', teslim: gun(-2) })],
    TESLIM: [g(14, 'TESLIM', 'teknik000001', 'Deniz Deneme', { baslik: 'Fatura ekranını karşılaştır', guncelleme: gun(-4) })],
    BACKLOG: [g(15, 'BACKLOG', null, null, { baslik: 'Servis satış kitini güncelle', hat: 1, teslim: null })],
    ONERI: Array.from({ length: 12 }, (_, i) => g(100 + i, 'ONERI', null, null, { baslik: 'Öneri ' + (i + 1), teslim: null }))
  };
  return {
    baglam: {
      ok: true, sprint: null,
      acikGorev: {
        toplam: 17, durumBasi: { ONERI: 12, BACKLOG: 1, VERILDI: 2, YAPILIYOR: 1, TESLIM: 1 },
        kisiBasi: [{ kimId: null, ad: kv('atanmamış'), sayi: 13 }, ...kisiler.map((k) => ({ ...k, sayi: 0 }))],
        projeBasi: [{ projeKod: 'servis', sayi: 14 }, { projeKod: 'dolap', sayi: 3 }]
      },
      geriBildirim: { YENI: 2, BEKLENIYOR: 0, ONERIDE: 1 },
      sonSurumNotlari: [{ projeKod: 'servis', baslik: kv('Örnek sürüm notu'), tarih: gun(-3) }],
      islenmemisSohbet: 0, onayBekleyen: { siparis: 0, satinAlma: 0 },
      sirketBelgesi: { md: kv('## Bu gece (örnek)\n- 3 öneri açıldı\n- 1 ürün sessiz\n\n## Nextus nedir\nÖrnek.'), guncelleme: gun(-0.2), surum: 1 },
      akilKarnesi: { gun: 30, oneri: 20, onaylanan: 4, iptal: 1, bekleyen: 15, kabulYuzde: 80, sonIptaller: [] },
      hazirlik: { hazir: 2, toplam: 5, once: { ad: kv('Ekip girişi'), cumle: kv('4/8 kişi girdi.') } }
    },
    projeler: { ok: true, projeler: [
      { kod: 'servis', ad: kv('Örnek Servis'), tur: 'URUN', urunKod: 'servis', acikGorev: 14 },
      { kod: 'dolap', ad: kv('Örnek Dolap'), tur: 'URUN', urunKod: 'dolap', acikGorev: 3 },
      { kod: 'GENEL', ad: kv('Genel'), tur: 'IC', urunKod: null, acikGorev: 0 }] },
    gorevler,
    satis: { ok: true, donem: { gun: 7 }, acikFirsat: [
      { urunKod: 'servis', urunAd: kv('Örnek Servis'), asamalar: { YENI: 120, ILETISIMDE: 6, DENEME: 1 }, toplam: 127 },
      { urunKod: 'dolap', urunAd: kv('Örnek Dolap'), asamalar: { YENI: 40 }, toplam: 40 }],
    aktivite: { toplam: 0, turBasi: { ARAMA: 0, ZIYARET: 0 }, kisiBasi: [], icerik: 0 }, randevuOnumuzdeki7Gun: 1, kapanan: { kazanilan: 0, kaybedilen: 0, kayipSebebi: {} } },
    urun: { ok: true, nabiz: { servis: { durum: 'CANLI', sonCanli: gun(0) }, dolap: { durum: 'YOK', sonCanli: gun(-1) } },
      urunler: [{ urunKod: 'servis', urunAd: kv('Örnek Servis'), firmaSayisi: 1, dikkatSayisi: 1, acikUrunSorunu: 0,
        firmalar: [{ firmaId: 'f1', firmaAd: kv('Örnek Fotokopi'), asama: 'AKTIF_DENEME', dikkat: true, sinyaller: [{ tur: 'GIRIS_YOK', baslik: kv('9 gündür giriş yok'), tarih: gun(-1) }] }] }] },
    yz: { ok: true, oturumlar: [
      { id: 2, kisiAd: kv('Deniz Deneme'), arac: 'CLAUDE', kanal: 'MCP', baslik: kv('Kurulum provası notları'), mesajSayisi: 12, durum: 'YENI', projeKod: 'servis', olusturma: gun(-1) },
      { id: 1, kisiAd: kv('Kurucu Örnek'), arac: 'CLAUDE', kanal: 'MCP', baslik: kv('Haftalık plan'), mesajSayisi: 30, durum: 'ISLENDI', projeKod: null, olusturma: gun(-2) }] }
  };
}

export async function sahteMerkezBaslat({ anahtar = 'sahte-merkez-anahtari', port = 0 } = {}) {
  const durum = { veri: sahteMerkezVerisi(), cagrilar: [], reddet: {}, anahtarlar: [] };
  const arac = (ad, a) => {
    durum.cagrilar.push({ ad, a });
    if (durum.reddet[ad]) return { ok: false, kod: 'KURAL', hata: durum.reddet[ad] };
    const v = durum.veri;
    switch (ad) {
      case 'baglam_ozet': return v.baglam;
      case 'proje_listele': return v.projeler;
      case 'gorev_listele': { const l = v.gorevler[a.durum] || []; return { ok: true, sayi: l.length, gorevler: l }; }
      case 'satis_ozet': return v.satis;
      case 'urun_durumu': return v.urun;
      case 'ai_oturum_listele': return v.yz;
      case 'gorev_ver': case 'gorev_ilerle': case 'telegram_yaz': return { ok: true };
      default: return null;
    }
  };
  const sunucu = http.createServer((istek, cevap) => {
    const p = [];
    istek.on('data', (x) => p.push(x));
    istek.on('end', () => {
      durum.anahtarlar.push(istek.headers.authorization);
      if (istek.headers.authorization !== 'Bearer ' + anahtar) { cevap.writeHead(401); return cevap.end(); }
      let g;
      try { g = JSON.parse(Buffer.concat(p).toString('utf8')); } catch { cevap.writeHead(400); return cevap.end(); }
      const r = arac(g.params && g.params.name, (g.params && g.params.arguments) || {});
      const govde = r === null
        ? { jsonrpc: '2.0', id: g.id, error: { code: -32602, message: 'Bilinmeyen araç' } }
        : { jsonrpc: '2.0', id: g.id, result: { content: [{ type: 'text', text: JSON.stringify(r) }], isError: r.ok === false } };
      cevap.writeHead(200, { 'Content-Type': 'application/json' });
      cevap.end(JSON.stringify(govde));
    });
  });
  await new Promise((r) => sunucu.listen(port, '127.0.0.1', r));
  return { kok: `http://127.0.0.1:${sunucu.address().port}/api/mcp`, anahtar, durum, kapat: () => new Promise((r) => sunucu.close(r)) };
}
