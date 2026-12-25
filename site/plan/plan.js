/* DeepCore — naim.nextusservis.com/plan
   Kâğıt timebox defteri gibi TEK EKRAN:
     Şimdi kartı  → şu an ne yapmalıyım (görev ya da toplantı), tek dokunuşla Odaklan
     Bugünün 3'ü  → günün en önemli üç işi
     Saatler      → zaman ızgarası: saatli görevler + takvimdeki toplantılar (kart randevuları dahil)
     Yapılacaklar → saatsiz işler (sesle/yazıyla dökülenler önde) + katlanır CRM listesi
   Veri ASLA innerHTML'e girmez; her dokunuş anında görünür, sunucu reddederse geri alınır. */
'use strict';

(() => {
  /* ======================= yardımcılar ======================= */

  const GUN_UZUN = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const GUN_KISA = ['Pz', 'Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct'];
  const AY = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

  const ALANLAR = [
    { ad: 'Servis', renk: '#0A84FF', es: ['nexus servis', 'nextus servis', 'servis', 'srv', 'nexus-servis'] },
    { ad: 'Saha', renk: '#34C759', es: ['büyüme', 'buyume', 'görüşme', 'gorusme', 'saha'] },
    { ad: 'Kod', renk: '#8E8E93', es: ['deploy', 'kod', 'maker'] },
    { ad: 'Kredi', renk: '#FF375F', es: ['otoprime', 'op', 'kredi', 'nextus kredi'] },
    { ad: 'Ekip', renk: '#FF9F0A', es: ['ekip', 'eğitim', 'egitim', 'ik', 'hat'] },
    { ad: 'Kişisel', renk: '#BF5AF2', es: ['kişisel', 'kisisel', 'spor', 'disiplin'] },
    { ad: 'AI', renk: '#FFD60A', es: ['ai', 'yz'] },
    { ad: 'Dekor', renk: '#AC8E68', es: ['dekor', 'nextus dekor', 'nextus-dekor'] },
    { ad: 'Reçete', renk: '#5E5CE6', es: ['reçete', 'recete', 'nextus reçete', 'nextus recete', 'recetemaliyet'] },
    { ad: 'Frigora', renk: '#64D2FF', es: ['frigora', 'soğutma', 'sogutma'] },
    { ad: 'Makine', renk: '#FF6B00', es: ['makine', 'makine-takip', 'makine takip'] },
    { ad: 'Nextus', renk: '#8E8CF0', es: ['nexus', 'nextus', 'nx', 'genel'] }
  ];
  function alanBul(etiket) {
    if (!etiket) return null;
    const n = String(etiket).toLocaleLowerCase('tr-TR').trim();
    return ALANLAR.find((a) => a.es.includes(n)) || { ad: etiket, renk: '' };
  }

  function isoGun(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function tarih(iso) { const [y, m, g] = iso.split('-').map(Number); return new Date(y, m - 1, g); }
  function bugun() { return isoGun(new Date()); }
  function gunEkle(iso, n) { const d = tarih(iso); d.setDate(d.getDate() + n); return isoGun(d); }
  function gunFarki(a, b) { return Math.round((tarih(b) - tarih(a)) / 864e5); }
  function haftaBasi(iso) { return gunEkle(iso, -((tarih(iso).getDay() + 6) % 7)); }
  function gunBasligi(iso) { const d = tarih(iso); return `${GUN_UZUN[d.getDay()]}, ${d.getDate()} ${AY[d.getMonth()]}`; }
  function kisaTarih(iso) { const d = tarih(iso); return `${d.getDate()} ${AY[d.getMonth()]} ${GUN_UZUN[d.getDay()]}`; }
  function buyukBaslik(iso) {
    const f = gunFarki(bugun(), iso);
    return f === 0 ? 'Bugün' : f === 1 ? 'Yarın' : f === -1 ? 'Dün' : GUN_UZUN[tarih(iso).getDay()];
  }
  const GECERLI_GUN = /^\d{4}-\d{2}-\d{2}$/;
  const SAAT = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
  function dkSaat(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }
  function saatDk(dk) { return `${String(Math.floor(dk / 60)).padStart(2, '0')}:${String(dk % 60).padStart(2, '0')}`; }
  function suAnDk() { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
  function sureYaz(dk) {
    const h = Math.floor(dk / 60), m = Math.round(dk % 60);
    return h ? (m ? `${h} sa ${m} dk` : `${h} sa`) : `${m} dk`;
  }
  function yerelSaat(isoZaman) { const d = new Date(isoZaman); return { gun: isoGun(d), dk: d.getHours() * 60 + d.getMinutes() }; }

  /** Sunucudaki biçimin aynısı: "[Alan] 14:00-15:00 Başlık | dk | not". */
  function satirAyir(s) {
    let m = String(s).trim();
    let alan = null;
    const a = /^\[([^\]]{1,40})\]\s*/.exec(m);
    if (a) { alan = a[1].trim() || null; m = m.slice(a[0].length); }
    const p = m.split('|');
    const dkVar = p.length > 1 && /^\d{1,4}$/.test(p[1].trim()) && Number(p[1]) <= 1440;
    let baslik = p[0].trim();
    let bas = null, bit = null;
    const z = /^(\d{1,2})[:.](\d{2})\s*[-–]\s*(\d{1,2})[:.](\d{2})\s*(?:[—–-]\s*)?/.exec(baslik);
    if (z) {
      const s2 = (h, mm) => `${String(+h).padStart(2, '0')}:${mm}`;
      const b1 = s2(z[1], z[2]), b2 = s2(z[3], z[4]);
      if (SAAT.test(b1) && SAAT.test(b2) && b2 > b1 && baslik.slice(z[0].length).trim()) {
        bas = b1; bit = b2; baslik = baslik.slice(z[0].length).trim();
      }
    }
    return { alan, baslik, bas, bit, dk: dkVar ? Number(p[1].trim()) : null, not: (dkVar ? p.slice(2) : p.slice(1)).join('|').trim() };
  }

  // CRM'den alınan iş notunun sonunda görünmez bir işaret taşır: ⟨crm:g61⟩. Böylece aynı iş iki kez gelmez.
  const CRM_ISARET = /⟨crm:([A-Za-z0-9_-]{1,64})⟩/;
  function crmIsareti(g) { const m = CRM_ISARET.exec(g.not || ''); return m ? m[1] : null; }
  function notGoster(not) { return String(not || '').replace(/\s*⟨crm:[^⟩]*⟩\s*/g, ' ').trim(); }

  function el(etiket, ozellik, ...cocuklar) {
    const e = document.createElement(etiket);
    if (ozellik) {
      for (const [k, v] of Object.entries(ozellik)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k === 'style') e.style.cssText = v;
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of cocuklar.flat()) {
      if (c === null || c === undefined || c === false) continue;
      e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return e;
  }

  const IKON = {
    tik: ['M5 12.5l4.2 4.2L19 7'],
    daha: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
    sol: ['M15 5l-7 7 7 7'],
    sag: ['M9 5l7 7-7 7'],
    arti: ['M12 5v14', 'M5 12h14'],
    menu: ['M4 7h16', 'M4 12h16', 'M4 17h10'],
    oynat: ['M8 5.5v13l10.5-6.5z'],
    // alışkanlıklar
    plan: ['M9 6.5h11', 'M9 12h11', 'M9 17.5h11', 'M4.5 6.5h.01', 'M4.5 12h.01', 'M4.5 17.5h.01'],
    derin: ['M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 9v4l2.5 2', 'M10 2.5h4'],
    hareket: ['M13 3L5.5 13.5h6L10.5 21 18.5 10.5h-6z'],
    kapanis: ['M19.5 14.5A7.5 7.5 0 1 1 9.5 4.5a6 6 0 0 0 10 10z'],
    hafta: ['M4.5 6.5h15v13h-15z', 'M4.5 10.5h15', 'M8.5 3.5v3', 'M15.5 3.5v3']
  };
  function ikon(ad) {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'ikon');
    if (ad === 'daha') s.style.strokeWidth = '3.4';
    for (const d of IKON[ad]) { const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); s.append(p); }
    return s;
  }

  function depoOku(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function depoYaz(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* gizli sekme */ } }

  /* ======================= durum ======================= */

  const kok = document.getElementById('uygulama');
  const D = {
    gorevler: [], haftalar: [], seanslar: [], kapanislar: [], ayarlar: { haftalikDerinHedef: 20 },
    kalici: true, uyari: null, guncellendi: null,
    secili: bugun(), acikNotlar: new Set(), bekleyenSil: null,
    crm: { durum: 'yukleniyor', isler: [] },     // CRM'den bugünkü işlerim
    toplantilar: [],                             // takvimdeki kişili toplantılar (kart randevuları dahil)
    crmHepsi: false,
    oturumlar: null,                             // bilgisayardaki Claude oturumları { zaman, liste } (hat/plan-akil.mjs)
    oturumHepsi: false,
    pareto: null,                                // haftanın en etkili işleri { hafta, zaman, toplam, sec: [{ id, neden }] }
    paretoIstendi: null, paretoHepsi: false,
    kapi: [],                                    // engelli uygulamalar: [{ id, ad, kip, sorulan, ozel }]
    odak: null,                                  // sunucudaki süren odak (uygulama kapısı bunu sorar)
    takvimAyna: false,                           // saatli işler Google Takvim'e de yazılıyor mu
    hedefHaftalar: [],                           // [{ bas: Pazartesi, hedefler: [≤3], kuruldu }] — "Haftayı kur"
    aliskanlik: {},                              // gün → elle işaretlenen alışkanlıklar (hareket, derin)
    saglik: {},                                  // gün → { su, kreatin, kalori, protein }
    cevrimdisi: false                            // ağ yok: ekrandaki plan telefonda saklanan son kopya
  };
  {
    const istenen = new URLSearchParams(location.search).get('gun');
    if (istenen && GECERLI_GUN.test(istenen)) D.secili = istenen;
  }
  let bekleyenIslem = 0;
  let geciciSayac = 0;
  let senkronZamanlayici = null;
  let kurulumOlayi = null;

  function bul(id) { return D.gorevler.find((g) => g.id === id); }

  /** Gün sırası: saatliler saate göre önce, saatsizler planın sırasıyla sonra. */
  function gunGorevleri(gun) {
    return D.gorevler.filter((g) => g.gun === gun).sort((a, b) => {
      if (a.bas && b.bas) return a.bas.localeCompare(b.bas);
      if (a.bas) return -1;
      if (b.bas) return 1;
      return (a.sira ?? 0) - (b.sira ?? 0) || String(a.olusturuldu || '').localeCompare(String(b.olusturuldu || ''));
    });
  }
  function ustler(gun) { return gunGorevleri(gun).filter((g) => g.ust).slice(0, 3); }

  function kalanlar() {
    const b = bugun();
    const sinir = gunEkle(b, -14);
    return D.gorevler.filter((g) => !g.bitti && !g.gecici && g.gun < b && g.gun >= sinir);
  }

  function gunToplantilari(gun) {
    return D.toplantilar.map((t) => {
      const b = yerelSaat(t.bas), e = yerelSaat(t.bit);
      return { t, gun: b.gun, b: b.dk, e: e.gun === b.gun ? e.dk : 1440 };
    }).filter((x) => x.gun === gun && x.e > x.b);
  }

  /** CRM'den gelen, henüz DeepCore'a alınmamış işler. Alınan iş bitince ertesi gün CRM hâlâ açık diyorsa geri gelir. */
  function crmBekleyen() {
    const b = bugun();
    return D.crm.isler.filter((i) => !D.gorevler.some((g) => crmIsareti(g) === i.id && (!g.bitti || g.gun === b)));
  }
  function crmIsi(id) { return D.crm.isler.find((i) => i.id === id) || null; }
  function crmKoku() {
    const a = D.crm.isler.find((i) => i.adres);
    try { return a ? new URL(a.adres).origin : null; } catch { return null; }
  }

  function haftaNotu(gun) { return D.haftalar.filter((h) => h.bas <= gun && gun <= h.son).pop() || null; }

  function derinDk(gunler) {
    const k = new Set(gunler);
    return D.seanslar.filter((s) => s.derin !== false && k.has(s.gun)).reduce((t, s) => t + s.dk, 0);
  }

  /** Şimdi ne yapmalıyım? Toplantı (15 dk içinde ya da sürüyor) → saati şu ana düşen blok → sıradaki saatli →
      Bugünün 3'ünden ilk açık → ilk saatsiz. */
  function simdikiIs() {
    const b = bugun();
    const an = suAnDk();
    const t = gunToplantilari(b).find((x) => x.b - 15 <= an && an < x.e);
    if (t) return { toplanti: t, tur: t.b <= an ? 'simdi' : 'sonraki' };
    const l = gunGorevleri(b).filter((g) => !g.bitti && !g.gecici);
    const icinde = l.find((g) => g.bas && dkSaat(g.bas) <= an && an < dkSaat(g.bit));
    if (icinde) return { g: icinde, tur: 'simdi' };
    const sonraki = l.find((g) => g.bas && dkSaat(g.bas) > an);
    const saatsiz = l.find((g) => !g.bas && g.ust) || l.find((g) => !g.bas);
    if (sonraki && (!saatsiz || dkSaat(sonraki.bas) - an <= 30)) return { g: sonraki, tur: 'sonraki' };
    if (saatsiz) return { g: saatsiz, tur: 'saatsiz' };
    if (sonraki) return { g: sonraki, tur: 'sonraki' };
    const kacirilan = l.find((g) => g.bas);
    return kacirilan ? { g: kacirilan, tur: 'kacti' } : null;
  }

  function veriAl(v) {
    D.gorevler = Array.isArray(v.gorevler) ? v.gorevler : [];
    D.haftalar = Array.isArray(v.haftalar) ? v.haftalar : [];
    D.seanslar = Array.isArray(v.seanslar) ? v.seanslar : [];
    D.kapanislar = Array.isArray(v.kapanislar) ? v.kapanislar : [];
    D.ayarlar = v.ayarlar || { haftalikDerinHedef: 20 };
    D.kapi = Array.isArray(v.kapi) ? v.kapi : [];
    D.kalici = v.kalici !== false;
    D.uyari = v.uyari || null;
    D.guncellendi = v.guncellendi || null;
    D.odak = v.odak || null;
    D.takvimAyna = v.takvimAyna === true;
    D.oturumlar = v.oturumlar && Array.isArray(v.oturumlar.liste) ? v.oturumlar : null;
    D.pareto = v.pareto && Array.isArray(v.pareto.sec) ? v.pareto : null;
    D.paretoIstendi = v.paretoIstendi || null;
    D.hedefHaftalar = Array.isArray(v.hedefHaftalar) ? v.hedefHaftalar : [];
    D.aliskanlik = v.aliskanlik && typeof v.aliskanlik === 'object' ? v.aliskanlik : {};
    D.saglik = v.saglik && typeof v.saglik === 'object' ? v.saglik : {};
  }

  /* ======================= hafta ve alışkanlıklar ======================= */

  function haftaHedefi(bas) { return D.hedefHaftalar.find((h) => h.bas === bas) || null; }

  /** "Haftayı kur" hangi haftayı kurar? Pazar günü gelecek haftayı, diğer günler bu haftayı. */
  function kurulacakHafta() {
    const b = bugun();
    return tarih(b).getDay() === 0 ? gunEkle(b, 1) : haftaBasi(b);
  }

  // Sunucudaki gunAliskanliklari ile AYNI kural (sunucu/plan.mjs). Değişirse ikisi birlikte değişir.
  const ALISKANLIK = [
    { ad: 'plan', etiket: 'Plan', uzun: 'Sabah planı' },
    { ad: 'derin', etiket: 'Derin 90', uzun: '90 dk derin iş' },
    { ad: 'hareket', etiket: 'Hareket', uzun: '30 dk hareket' },
    { ad: 'kapanis', etiket: 'Kapanış', uzun: 'Günü kapat' },
    { ad: 'hafta', etiket: 'Hafta', uzun: 'Haftalık gözden geçirme' }
  ];
  function aliskanliklar(gun) {
    const elle = new Set(D.aliskanlik[gun] || []);
    const hb = haftaBasi(gun);
    return {
      plan: D.gorevler.some((g) => g.gun === gun && g.ust),
      derin: derinDk([gun]) >= 90 || elle.has('derin'),
      hareket: elle.has('hareket'),
      kapanis: D.kapanislar.includes(gun),
      hafta: D.hedefHaftalar.some((h) => h.kuruldu && h.kuruldu <= gun && (h.bas === hb || haftaBasi(h.kuruldu) === hb))
    };
  }

  /* ======================= sunucu ======================= */

  async function istek(yol, govde, keepalive) {
    try {
      const c = await fetch('/api/plan' + yol, {
        method: govde ? 'POST' : 'GET',
        headers: govde ? { 'Content-Type': 'application/json' } : undefined,
        body: govde ? JSON.stringify(govde) : undefined,
        credentials: 'same-origin', cache: 'no-store', keepalive: Boolean(keepalive)
      });
      let v = null;
      try { v = await c.json(); } catch { /* boş */ }
      if (c.status === 401 && yol !== '/giris') girisGoster(senkronZamanlayici ? 'Oturumun kapandı. Şifreni tekrar yaz.' : undefined);
      return { ok: c.ok, durum: c.status, v: v || {}, cevrimdisi: c.headers.get('X-Cevrimdisi') === '1' };
    } catch {
      return { ok: false, durum: 0, v: {} };
    }
  }

  async function islem(govde, keepalive) {
    bekleyenIslem++;
    try { return await istek('/islem', govde, keepalive); }
    finally { bekleyenIslem--; }
  }

  function hataBildir(r) {
    if (r.durum === 401) return;
    if (r.durum === 0) bildir('Bağlantı yok — kaydedilmedi');
    else if (r.durum === 503) bildir('Sunucu şu an yazamıyor — tekrar dene');
    else if (r.v.sebep === 'aralik') bildir('Bitiş saati başlangıçtan sonra olmalı');
    else bildir('Kaydedilemedi — tekrar dene');
  }

  /** Dış kaynaklar: CRM işleri + takvim toplantıları. Plan girişiyle aynı oturum; biri düşerse ekran yine çalışır. */
  let disZamani = 0;
  async function disYukle() {
    disZamani = Date.now();
    const al = async (yol) => {
      try {
        const c = await fetch(yol, { credentials: 'same-origin', cache: 'no-store' });
        return c.ok ? await c.json() : null;
      } catch { return null; }
    };
    const [isler, toplanti] = await Promise.all([al('/api/toplanti/isler'), al('/api/toplanti')]);
    D.crm = isler && Array.isArray(isler.isler) ? { durum: isler.durum || 'tamam', isler: isler.isler } : { durum: 'hata', isler: [] };
    D.toplantilar = toplanti && Array.isArray(toplanti.toplantilar) ? toplanti.toplantilar : D.toplantilar;
    if (senkronZamanlayici && !acikSayfa && !odakEkrani) ciz();
  }

  /* ======================= çizim ======================= */

  let ekleCubugu = null, ekleGirdi = null, ekleDugme = null;

  function ciz() {
    kok.setAttribute('aria-busy', 'false');
    const secili = D.secili;
    const bugunMu = secili === bugun();
    const liste = gunGorevleri(secili);
    const biten = liste.filter((g) => g.bitti).length;
    const p = [];

    // üst: ‹ tarih ›  ·  Bugün  ·  menü
    p.push(el('header', { class: 'ust' },
      el('div', { class: 'gezgin' },
        el('button', { type: 'button', 'aria-label': 'Önceki gün', onclick: () => gunSec(gunEkle(secili, -1)) }, ikon('sol')),
        el('span', { class: 'tarih-yazi', text: kisaTarih(secili) }),
        el('button', { type: 'button', 'aria-label': 'Sonraki gün', onclick: () => gunSec(gunEkle(secili, 1)) }, ikon('sag'))),
      el('div', { class: 'ust-sag' },
        !bugunMu ? el('button', { class: 'bugune', type: 'button', onclick: () => gunSec(bugun()) }, 'Bugün') : null,
        el('button', { class: 'ikon-dugme', type: 'button', 'aria-label': 'Menü', onclick: menuAc }, ikon('menu')))));
    p.push(el('h1', { class: 'buyuk-baslik', text: buyukBaslik(secili) }));

    const hafta = Array.from({ length: 7 }, (_, i) => gunEkle(haftaBasi(secili), i));
    const derinGun = derinDk([secili]);
    p.push(el('p', { class: 'ozet' },
      el('span', {}, el('b', { text: `${biten}/${liste.length}` }), ' bitti'),
      derinGun ? el('span', {}, 'Derin ', el('b', { text: sureYaz(derinGun) })) : null,
      el('span', {}, 'Hafta ', el('b', { text: (derinDk(hafta) / 60).toFixed(1).replace('.', ',') }), ` / ${D.ayarlar.haftalikDerinHedef} sa derin`)));
    p.push(aliskanlikSeridi(secili));
    if (secili <= bugun()) p.push(saglikSeridi(secili));
    const haftaKart = haftaBolumu(secili);
    if (haftaKart) p.push(haftaKart);

    // uyarılar
    if (D.cevrimdisi) {
      p.push(el('div', { class: 'serit-uyari', role: 'status' },
        el('p', {}, 'İnternet yok', el('small', { text: 'Son kayıtlı planı görüyorsun. Değişiklikler bağlanınca yapılabilir.' }))));
    }
    if (!D.kalici) {
      p.push(el('div', { class: 'serit-uyari', role: 'status' },
        el('p', {}, 'Veriler kalıcı değil', el('small', { text: 'Coolify → Storages → /app/veri birimini ekle.' }))));
    }
    if (D.uyari) p.push(el('div', { class: 'serit-uyari', role: 'status' }, el('p', {}, D.uyari)));

    // ŞİMDİ
    if (bugunMu && !acikOdak()) {
      const kart = simdiKarti(liste);
      if (kart) p.push(kart);
    }

    // geçmişten kalan
    if (bugunMu) {
      const k = kalanlar();
      if (k.length) {
        const enEski = k.reduce((m, g) => (g.gun < m ? g.gun : m), k[0].gun);
        p.push(el('div', { class: 'serit-uyari' },
          el('p', {}, `Geçmişten ${k.length} iş kaldı`, el('small', { text: 'Yapılanı işaretle, kalanı bugüne al.' })),
          el('div', { class: 'dugmeler' },
            el('button', { type: 'button', class: 'ikincil', onclick: () => gunSec(enEski) }, 'Bak'),
            el('button', { type: 'button', onclick: kalanlariAl }, 'Bugüne al'))));
      }
    }

    p.push(ustBolumu(secili));
    const etkili = bugunMu ? paretoBolumu() : null;
    if (etkili) p.push(etkili);
    const gorusmeler = gunToplantilari(secili);
    if (gorusmeler.length) {
      p.push(bolum('Görüşmeler', el('small', { text: `${gorusmeler.length} görüşme` }),
        el('div', { class: 'grup' }, gorusmeler.map((x) => el('button', { class: 'satir gorusme-satir', type: 'button', onclick: () => toplantiSayfasi(x.t, x.b, x.e) },
          el('span', { class: 'gorusme-saat', text: saatDk(x.b) }),
          el('span', { class: 'metin' }, el('span', { class: 'baslik', text: toplantiAdi(x.t).replace(/^Toplantı · /, '') }),
            el('span', { class: 'alt' }, el('span', { text: `${saatDk(x.b)}–${saatDk(x.e)}` }), x.t.meet ? el('span', { text: 'Meet' }) : null)))))));
    }
    p.push(kafamBolumu(secili, liste));                 // yapılacaklar önce, saat ızgarası altında
    p.push(saatBolumu(secili, liste));

    // kapanış ritüeli
    if (gunFarki(bugun(), secili) <= 0 && liste.length) {
      p.push(D.kapanislar.includes(secili)
        ? el('p', { class: 'kapandi' }, ikon('tik'), 'Gün kapandı')
        : el('button', { class: 'gunu-kapat', type: 'button', onclick: kapanisSayfasi }, 'Günü kapat'));
    }

    const h = haftaNotu(secili);
    if (h && h.not) {
      p.push(el('details', { class: 'bolum-not' }, el('summary', {}, h.baslik || 'Haftanın notu'), el('p', { class: 'not', text: h.not })));
    }

    const ipucu = kurulumIpucu();
    if (ipucu) p.push(ipucu);

    kok.replaceChildren(...p);
    ekleCubuguKur();
  }

  function simdiKarti(liste) {
    const s = simdikiIs();
    if (s && s.toplanti) {
      const { t, b, e } = s.toplanti;
      return el('section', { class: 'simdi toplanti-kart' + (s.tur === 'simdi' ? ' canli' : '') },
        el('p', { class: 'simdi-etiket' }, s.tur === 'simdi' ? 'Toplantı sürüyor' : 'Birazdan toplantı', el('span', { text: `${saatDk(b)}–${saatDk(e)}` })),
        el('p', { class: 'simdi-baslik', text: toplantiAdi(t) }),
        el('div', { class: 'simdi-dugmeler' },
          t.meet ? el('a', { class: 'odaklan', href: t.meet, target: '_blank', rel: 'noopener noreferrer' }, 'Meet’e katıl') : null,
          el('button', { class: t.meet ? 'ikincil-dugme' : 'odaklan', type: 'button', onclick: () => toplantiSayfasi(t, b, e) }, 'Ayrıntı')));
    }
    if (s) {
      const g = s.g;
      const etiket = { simdi: 'Şimdi', sonraki: 'Sıradaki', saatsiz: 'Sıradaki iş', kacti: 'Saati geçti' }[s.tur];
      const zaman = g.bas ? `${g.bas}–${g.bit}` : (g.dk ? sureYaz(g.dk) : '');
      return el('section', { class: 'simdi' + (s.tur === 'simdi' ? ' canli' : '') },
        el('p', { class: 'simdi-etiket' }, etiket, zaman ? el('span', { text: zaman }) : null),
        el('p', { class: 'simdi-baslik', text: g.baslik }),
        el('div', { class: 'simdi-dugmeler' },
          el('button', { class: 'odaklan', type: 'button', onclick: () => odakBaslat(g) }, ikon('oynat'), 'Odaklan'),
          el('button', { class: 'ikincil-dugme', type: 'button', onclick: () => isaretle(g) }, 'Bitti')));
    }
    if (liste.length) {
      return el('section', { class: 'simdi sakin' },
        el('p', { class: 'simdi-baslik', text: 'Bugünün işi bitti.' }),
        !D.kapanislar.includes(D.secili) ? el('p', { class: 'simdi-alt', text: 'Günü kapat, yarını çiz.' }) : null);
    }
    return null;
  }

  function bolum(baslik, sag, ...icerik) {
    return el('section', { class: 'bolum' }, el('div', { class: 'bolum-bas' }, el('h2', { text: baslik }), sag || null), ...icerik);
  }

  /* --- Alışkanlıklar: beş halka, tek dokunuş --- */
  function aliskanlikSeridi(gun) {
    const gelecek = gun > bugun();
    const a = aliskanliklar(gun);
    const hafta = Array.from({ length: 7 }, (_, i) => gunEkle(haftaBasi(gun), i));
    const haftaYapilan = hafta.map((x) => (x <= bugun() ? aliskanliklar(x) : null));
    const serit = el('div', { class: 'aliskanliklar', role: 'group', 'aria-label': 'Alışkanlıklar' });
    for (const k of ALISKANLIK) {
      const yapildi = a[k.ad];
      const noktalar = k.ad === 'hafta'
        ? el('span', { class: 'noktalar' }, el('i', { class: yapildi ? 'dolu' : null }))
        : el('span', { class: 'noktalar' }, hafta.map((x, i) => el('i', {
          class: [haftaYapilan[i] && haftaYapilan[i][k.ad] ? 'dolu' : null, x === gun ? 'bu' : null].filter(Boolean).join(' ') || null
        })));
      const sayi = k.ad === 'hafta' ? null : haftaYapilan.filter((x) => x && x[k.ad]).length;
      serit.append(el('button', {
        class: 'aliskanlik' + (yapildi ? ' yapildi' : ''), type: 'button', disabled: gelecek || null,
        'aria-pressed': String(yapildi),
        'aria-label': `${k.uzun}: ${yapildi ? 'yapıldı' : 'yapılmadı'}${sayi !== null ? `, bu hafta ${sayi} gün` : ''}`,
        onclick: () => aliskanlikDokun(k, gun, yapildi)
      }, el('span', { class: 'halka' }, ikon(yapildi ? 'tik' : k.ad)), el('span', { class: 'ad', text: k.etiket }), noktalar));
    }
    return serit;
  }

  function aliskanlikDokun(k, gun, yapildi) {
    if (k.ad === 'hareket') return elleIsaretle('hareket', gun, !yapildi);
    if (k.ad === 'plan') return yapildi ? bildir('Bugünün 3’ü seçili ✓') : ustSecSayfasi(gun);
    if (k.ad === 'kapanis') return yapildi ? bildir('Gün kapandı ✓') : kapanisSayfasi();
    if (k.ad === 'hafta') return haftaKurSayfasi();
    // derin: Odaklan 90 dk ya da sayaçsız yaptıysa elle
    const elle = (D.aliskanlik[gun] || []).includes('derin');
    const dk = derinDk([gun]);
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: '90 dk derin iş' }),
      el('p', { class: 'sayfa-soru', text: dk ? `Bu gün ${sureYaz(dk)} derin çalıştın.` : 'Odaklan ile 90 dakika dolunca kendiliğinden işaretlenir.' }),
      gun === bugun() && !yapildi ? secenek('Odaklan', () => odakBaslat({ id: null, baslik: 'Derin iş', dk: 90 }), '90 dk') : null,
      !elle && dk < 90 ? secenek('Sayaçsız yaptım, işaretle', () => { sayfaKapat(); elleIsaretle('derin', gun, true); }) : null,
      elle ? secenek('İşareti kaldır', () => { sayfaKapat(); elleIsaretle('derin', gun, false); }) : null,
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  async function elleIsaretle(ad, gun, yapildi) {
    const eski = (D.aliskanlik[gun] || []).slice();
    const l = new Set(eski);
    if (yapildi) l.add(ad); else l.delete(ad);
    D.aliskanlik[gun] = [...l];
    ciz();
    if (yapildi && navigator.vibrate) navigator.vibrate(8);
    const r = await islem({ islem: 'aliskanlik', gun, ad, yapildi });
    if (!r.ok) { D.aliskanlik[gun] = eski; ciz(); return hataBildir(r); }
    D.guncellendi = null;
  }

  /* --- Su · kreatin · kalori: tek dokunuş; iPhone kestirmeleri de buraya yazar --- */
  const SU_HEDEF = 8;
  function saglikDegeri(gun) { return D.saglik[gun] || { su: 0, kreatin: false, kalori: 0, protein: 0 }; }

  function saglikSeridi(gun) {
    const s = saglikDegeri(gun);
    const suDolu = s.su >= SU_HEDEF;
    return el('div', { class: 'saglik', role: 'group', 'aria-label': 'Su, kreatin, kalori' },
      el('button', { class: 'saglik-kutu' + (suDolu ? ' tamam' : ''), type: 'button', 'aria-label': `Su ${s.su} / ${SU_HEDEF} bardak. Bir bardak ekle`, onclick: () => saglikDegistir(gun, { su: 1 }) },
        el('span', { class: 'saglik-deger' }, el('b', { text: String(s.su) }), `/${SU_HEDEF}`),
        el('span', { class: 'saglik-ad', text: 'Su' }),
        el('span', { class: 'saglik-cubuk' }, el('i', { style: `transform:scaleX(${Math.min(1, s.su / SU_HEDEF)})` }))),
      el('button', { class: 'saglik-kutu' + (s.kreatin ? ' tamam' : ''), type: 'button', 'aria-pressed': String(s.kreatin), 'aria-label': `Kreatin: ${s.kreatin ? 'alındı' : 'alınmadı'}`, onclick: () => saglikDegistir(gun, { kreatin: !s.kreatin }) },
        el('span', { class: 'saglik-deger' }, s.kreatin ? ikon('tik') : el('b', { text: '—' })),
        el('span', { class: 'saglik-ad', text: 'Kreatin' })),
      el('button', { class: 'saglik-kutu', type: 'button', 'aria-label': `Kalori ${s.kalori}. Öğün ekle`, onclick: () => kaloriSayfasi(gun) },
        el('span', { class: 'saglik-deger' }, el('b', { text: s.kalori ? s.kalori.toLocaleString('tr-TR') : '0' }), ' kcal'),
        el('span', { class: 'saglik-ad', text: s.protein ? `${s.protein} g protein` : 'Kalori' })));
  }

  async function saglikDegistir(gun, degisim, geriAlinabilir = true) {
    const eski = { ...saglikDegeri(gun) };
    const yeni = { ...eski };
    if (degisim.su) yeni.su = Math.max(0, Math.min(40, yeni.su + degisim.su));
    if (degisim.kreatin !== undefined) yeni.kreatin = degisim.kreatin;
    if (degisim.kalori) yeni.kalori += degisim.kalori;
    if (degisim.protein) yeni.protein += degisim.protein;
    if (degisim.kaloriYap !== undefined) { yeni.kalori = degisim.kaloriYap; yeni.protein = degisim.proteinYap || 0; }
    D.saglik[gun] = yeni;
    ciz();
    if (navigator.vibrate) navigator.vibrate(8);
    const r = await islem({ islem: 'saglik', gun, ...degisim });
    if (!r.ok) { D.saglik[gun] = eski; ciz(); return hataBildir(r); }
    if (r.v.saglik) D.saglik[gun] = r.v.saglik;
    D.guncellendi = null;
    if (!geriAlinabilir) return;
    if (degisim.su) {
      bildir(`Su ${D.saglik[gun].su}/${SU_HEDEF}${D.saglik[gun].su === SU_HEDEF ? ' — hedef tamam ✓' : ''}`, 'Geri al', () => saglikDegistir(gun, { su: -degisim.su }, false));
    } else if (degisim.kreatin) {
      bildir('Kreatin ✓', 'Geri al', () => saglikDegistir(gun, { kreatin: false }, false));
    }
  }

  function kaloriSayfasi(gun) {
    const s = saglikDegeri(gun);
    const kcal = el('input', { id: 'k-kcal', type: 'number', inputmode: 'numeric', min: '0', max: '10000', placeholder: 'örn. 650' });
    const pro = el('input', { id: 'k-pro', type: 'number', inputmode: 'numeric', min: '0', max: '1000', placeholder: 'isteğe bağlı' });
    const ekle = async () => {
      const k = Math.round(Number(kcal.value));
      const p = Math.round(Number(pro.value)) || 0;
      if (!Number.isFinite(k) || k <= 0 || k > 10000) { kcal.focus(); return bildir('Kaloriyi sayı olarak yaz'); }
      sayfaKapat();
      await saglikDegistir(gun, { kalori: k, protein: p || undefined }, false);
      bildir(`${k} kcal eklendi · bugün ${D.saglik[gun].kalori.toLocaleString('tr-TR')} kcal`, 'Geri al',
        () => saglikDegistir(gun, { kaloriYap: Math.max(0, D.saglik[gun].kalori - k), proteinYap: Math.max(0, D.saglik[gun].protein - p) }, false));
    };
    const d = sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'Öğün ekle' }),
      el('p', { class: 'sayfa-soru', text: s.kalori ? `Bugün ${s.kalori.toLocaleString('tr-TR')} kcal${s.protein ? ` · ${s.protein} g protein` : ''}` : 'Sesle eklemek için menü → iPhone kestirmeleri → Kalori.' }),
      el('div', { class: 'duzen' },
        el('label', { for: 'k-kcal', text: 'Kalori (kcal)' }), kcal,
        el('label', { for: 'k-pro', text: 'Protein (g)' }), pro,
        el('button', { class: 'birincil', type: 'button', onclick: ekle }, 'Ekle')),
      s.kalori ? secenek('Bugünü sıfırla', () => { sayfaKapat(); saglikDegistir(gun, { kaloriYap: 0, proteinYap: 0 }, false); }, null, 'tehlike') : null,
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
    d.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ekle(); } });
    setTimeout(() => kcal.focus(), 50);
  }

  /* --- Bu hafta: en çok 3 hedef --- */
  function haftaBolumu(gun) {
    const hb = haftaBasi(gun);
    const h = haftaHedefi(hb);
    const pazarMi = gun === bugun() && tarih(gun).getDay() === 0;
    const gelecekKurulu = haftaHedefi(gunEkle(hb, 7));
    if (!h || !h.hedefler.length) {
      if (hb !== haftaBasi(bugun())) return null;              // yalnız bu hafta için kurulum öner
      if (pazarMi && gelecekKurulu) return null;
      return el('div', { class: 'serit-uyari hafta-kur' },
        el('p', {}, pazarMi ? 'Gelecek haftayı kur' : 'Haftayı kur', el('small', { text: '3 hedef seç, işleri günlere dağıt.' })),
        el('button', { type: 'button', onclick: haftaKurSayfasi }, 'Kur'));
    }
    const haftaGunleri = new Set(Array.from({ length: 7 }, (_, i) => gunEkle(hb, i)));
    const grup = el('div', { class: 'grup hafta-hedefleri' });
    h.hedefler.forEach((m, i) => {
      const isler = D.gorevler.filter((g) => g.hedef === i + 1 && haftaGunleri.has(g.gun));
      grup.append(el('button', { class: 'hedef-satir', type: 'button', onclick: haftaKurSayfasi },
        el('span', { class: 'hedef-no', text: String(i + 1) }),
        el('span', { class: 'hedef-metin', text: m }),
        isler.length ? el('small', { text: `${isler.filter((g) => g.bitti).length}/${isler.length}` }) : null));
    });
    const sag = pazarMi && !gelecekKurulu
      ? el('button', { class: 'bolum-dugme', type: 'button', onclick: haftaKurSayfasi }, 'Gelecek haftayı kur')
      : null;
    return el('section', { class: 'bolum bolum-hafta' }, el('div', { class: 'bolum-bas kucuk' }, el('h2', { text: 'Bu hafta' }), sag), grup);
  }

  /* --- Bugünün 3'ü --- */
  function ustBolumu(gun) {
    const u = ustler(gun);
    const grup = el('div', { class: 'grup' });
    u.forEach((g, i) => grup.append(satir(g, { numara: i + 1 })));
    for (let i = u.length; i < 3; i++) {
      grup.append(el('button', { class: 'satir bos-satir', type: 'button', onclick: () => ustSecSayfasi(gun) },
        el('span', { class: 'numara', text: String(i + 1) }),
        el('span', { class: 'metin' }, el('span', { class: 'baslik', text: i === u.length ? 'En önemli işi seç' : '' }))));
    }
    return bolum('Bugünün 3’ü', u.length === 3 && u.every((g) => g.bitti) ? el('small', { text: 'Üçü de bitti' }) : null, grup);
  }

  /* --- Haftanın en etkili işleri: birikmiş yığının ~%20'si (sunucu/pareto.mjs). Yalnız öneri; + ile bugüne alınır --- */
  const PARETO_ILK = 3;
  function paretoBolumu() {
    const p = D.pareto;
    if (!p) return null;
    const isler = p.sec.map((s) => ({ neden: s.neden, g: bul(s.id) })).filter((x) => x.g);
    if (!isler.length && !D.paretoIstendi) return null;
    const acik = isler.filter((x) => !x.g.bitti);
    const sirali = [...acik, ...isler.filter((x) => x.g.bitti)];
    const gorunen = D.paretoHepsi ? sirali : sirali.slice(0, PARETO_ILK);
    const sag = D.paretoIstendi
      ? el('small', { role: 'status', text: 'Claude seçiyor…' })
      : el('button', { class: 'bolum-dugme', type: 'button', onclick: paretoYenile }, 'Yenile');
    return bolum('Haftanın en etkilileri', sag,
      el('p', { class: 'bolum-not pareto-not', text: acik.length || !isler.length
        ? `${p.toplam} açık işten en çok sonuç getirecek ${isler.length} iş`
        : 'Hepsi bitti. Yenile’ye dokun, yığından yenileri seçilsin.' }),
      el('div', { class: 'grup' }, gorunen.map(paretoSatiri)),
      sirali.length > PARETO_ILK
        ? el('button', { class: 'crm-ac', type: 'button', 'aria-expanded': String(D.paretoHepsi), onclick: () => { D.paretoHepsi = !D.paretoHepsi; ciz(); } },
          el('span', { text: D.paretoHepsi ? 'Yalnız ilk 3’ü göster' : `${sirali.length - PARETO_ILK} iş daha` }), el('small', { text: D.paretoHepsi ? 'Gizle' : 'Göster' }))
        : null);
  }
  function paretoSatiri({ g, neden }) {
    const b = bugun();
    const bekledi = gunFarki(g.gunIlk || g.gun, b);
    const bugunde = g.gun === b && (g.ust || g.bas);
    const alt = el('span', { class: 'alt' },
      g.gun > b ? el('span', { text: gunBasligi(g.gun) }) : null,
      bugunde ? el('span', { class: 'rozet hedef', text: g.ust ? 'Bugünün 3’ünde' : `Bugün ${g.bas}` }) : null,
      !g.bitti && !bugunde && bekledi > 0 ? el('span', { text: `${bekledi} gündür bekliyor` }) : null);
    return el('div', { class: 'satir' + (g.bitti ? ' bitti' : ''), 'data-pareto': g.id },
      el('button', { class: 'tik', type: 'button', 'aria-pressed': String(Boolean(g.bitti)), 'aria-label': (g.bitti ? 'Geri al: ' : 'Bitti: ') + g.baslik, onclick: () => isaretle(g) }, ikon('tik')),
      el('button', { class: 'metin', type: 'button', onclick: () => gorevSayfasi(g) },
        el('span', { class: 'baslik', text: g.baslik }),
        neden && !g.bitti ? el('span', { class: 'pareto-neden', text: neden }) : null,
        alt.childNodes.length ? alt : null),
      g.bitti || bugunde ? null : el('button', { class: 'sag-dugme ekle-dugme', type: 'button', 'aria-label': 'Bugünün 3’üne al: ' + g.baslik, onclick: () => paretoAl(g) }, ikon('arti')));
  }
  /** Bugüne al ve yer varsa Bugünün 3'üne koy; doluysa Yapılacaklar'da durur. */
  async function paretoAl(g) {
    const b = bugun();
    if (g.gun !== b) await tasi(g, b);
    if (g.gun !== b) return;                                 // taşınamadı; hata zaten söylendi
    // Eski günden "3'ü" işaretiyle geldiyse ve bugün doluysa işaret kalkar; yoksa dördüncü iş ekranda kaybolur.
    if (g.ust && D.gorevler.filter((x) => x.gun === b && x.ust).length > 3) { await ustYap(g, false); return bildir('Bugünün 3’ü dolu — Yapılacaklar’a kondu'); }
    if (!g.ust && ustler(b).length >= 3) return bildir('Bugünün 3’ü dolu — Yapılacaklar’a kondu');
    if (!g.ust) await ustYap(g, true);
    if (g.ust) bildir('Bugünün 3’üne kondu');
  }
  async function paretoYenile() {
    D.paretoIstendi = new Date().toISOString();
    ciz();
    const r = await islem({ islem: 'paretoIste' });
    if (!r.ok) {
      D.paretoIstendi = null;
      ciz();
      return r.v && r.v.sebep === 'az' ? bildir('Açık iş az, özete gerek yok') : hataBildir(r);
    }
    D.guncellendi = null;
    paretoBekle();
  }
  /** İstenen özet gelene kadar 10 sn'de bir bakar (en çok 3 dk); sonrası dakikalık senkrona kalır. */
  function paretoBekle(kalan = 18) {
    setTimeout(async () => {
      if (!D.paretoIstendi) return;
      await senkron(false);
      if (D.paretoIstendi && kalan > 1) paretoBekle(kalan - 1);
    }, 10e3);
  }

  /* --- Saatler: zaman ızgarası --- */
  const DK_PX = 46 / 60;
  function saatBolumu(gun, liste) {
    const bloklar = [
      ...liste.filter((g) => g.bas).map((g) => ({ tur: 'gorev', g, b: dkSaat(g.bas), e: dkSaat(g.bit) })),
      ...gunToplantilari(gun).map((x) => ({ tur: 'toplanti', t: x.t, b: x.b, e: x.e }))
    ].sort((x, y) => x.b - y.b || y.e - x.e);
    let h0 = 7, h1 = 23;
    for (const x of bloklar) { h0 = Math.min(h0, Math.floor(x.b / 60)); h1 = Math.max(h1, Math.ceil(x.e / 60)); }
    h1 = Math.min(24, h1);

    // çakışanları yan yana diz
    let grup = [], grupSon = -1, seritSon = [];
    const kapat = () => { const n = Math.max(...grup.map((x) => x.serit)) + 1; grup.forEach((x) => { x.n = n; }); grup = []; seritSon = []; };
    for (const x of bloklar) {
      if (grup.length && x.b >= grupSon) kapat();
      let s = seritSon.findIndex((son) => son <= x.b);
      if (s < 0) s = seritSon.length;
      seritSon[s] = x.e;
      x.serit = s;
      grup.push(x);
      grupSon = Math.max(grupSon, x.e);
    }
    if (grup.length) kapat();

    const izgara = el('div', { class: 'saatler' });
    for (let h = h0; h < h1; h++) {
      izgara.append(el('button', { class: 'saat-satir', type: 'button', 'aria-label': `${h}:00 saatine iş koy`, onclick: () => saateKoySayfasi(gun, h * 60) },
        el('span', { class: 's', text: `${String(h).padStart(2, '0')}:00` }), el('span', { class: 'c' })));
    }
    const katman = el('div', { class: 'bloklar' });
    const an = suAnDk();
    const sm = gun === bugun() ? simdikiIs() : null;
    for (const x of bloklar) {
      const ust = (x.b - h0 * 60) * DK_PX;
      const yuk = Math.max(20, (x.e - x.b) * DK_PX - 2);
      const kisa = yuk < 38;
      const zaman = `${saatDk(x.b)}–${saatDk(x.e)}`;
      const stil = `top:${ust}px;height:${yuk}px;left:calc(${(x.serit / x.n) * 100}% + 2px);width:calc(${100 / x.n}% - 4px)`;
      if (x.tur === 'toplanti') {
        katman.append(el('button', { class: 'blok toplanti' + (kisa ? ' kisa' : ''), type: 'button', style: stil, onclick: () => toplantiSayfasi(x.t, x.b, x.e) },
          el('b', { text: toplantiAdi(x.t) }), el('span', { text: zaman })));
      } else {
        const canli = sm && sm.g === x.g && sm.tur === 'simdi';
        katman.append(el('button', {
          class: 'blok' + (x.g.bitti ? ' bitti' : '') + (kisa ? ' kisa' : '') + (canli ? ' canli' : ''), type: 'button', style: stil,
          'data-id': x.g.id, onclick: () => gorevSayfasi(x.g)
        }, el('b', { text: x.g.baslik }), el('span', { text: zaman })));
      }
    }
    if (gun === bugun() && an >= h0 * 60 && an < h1 * 60) {
      katman.append(el('i', { class: 'simdi-cizgi', style: `top:${(an - h0 * 60) * DK_PX}px`, 'aria-hidden': 'true' }));
    }
    izgara.append(katman);
    return bolum('Saatler', bloklar.length ? null : el('small', { text: 'Boş bir saate dokun' }), izgara);
  }

  function toplantiAdi(t) {
    const k = t.kisi || {};
    const ad = [k.ad, k.firma ? `(${k.firma})` : null].filter(Boolean).join(' ');
    return ad ? `Toplantı · ${ad}` : (t.baslik || 'Toplantı');
  }

  /** Kurucunun sırası: Bugünün 3'ü → acil+önemli → acil önemsiz → önemli → önemsiz → sınıflanmamış.
      Aynı kutuda: sesle/yazıyla döktüklerim önce, sonra plan.md'den gelenler, en son CRM'den alınanlar. */
  const KUTU_SIRA = { 1: 0, 3: 1, 2: 2, 4: 3 };
  function oncelikSirala(liste) {
    const kaynakSira = (g) => (crmIsareti(g) ? 2 : g.kaynak === 'plan' ? 1 : 0);
    const sira = (g) => (g.ust ? -100 : 0) + (KUTU_SIRA[g.kadran || g.oneri] ?? 4) * 6 + (g.kadran ? 0 : 3) + kaynakSira(g);
    return liste.slice().sort((a, b) => sira(a) - sira(b));
  }

  /* --- Yapılacaklar: saatsiz işler; CRM tek satırda katlı --- */
  function kafamBolumu(gun, liste) {
    const saatsiz = liste.filter((g) => !g.bas && !g.ust);
    const acik = oncelikSirala(saatsiz.filter((g) => !g.bitti));
    const siniflanmamis = acik.filter((g) => !g.kadran && !g.gecici);
    const onerili = siniflanmamis.filter((g) => g.oneri);
    const bitmis = saatsiz.filter((g) => g.bitti);
    const parca = [];
    if (saatsiz.length) {
      parca.push(el('div', { class: 'grup' }, [...acik, ...bitmis].map((g) => satir(g))));
    }

    // CRM yalnız bugün ve katlı: benim döktüklerim önde, CRM istenince açılır.
    if (gun === bugun()) {
      const crm = crmBekleyen();
      if (crm.length) {
        const ac = el('button', { class: 'crm-ac', type: 'button', 'aria-expanded': String(D.crmHepsi), onclick: () => { D.crmHepsi = !D.crmHepsi; ciz(); } },
          el('span', { text: `CRM’den ${crm.length} iş` }), el('small', { text: D.crmHepsi ? 'Gizle' : 'Göster' }));
        parca.push(ac);
        if (D.crmHepsi) {
          parca.push(el('p', { class: 'bolum-not', style: 'margin:0 4px 8px', text: 'Dokun, bugüne al' }),
            el('div', { class: 'grup' }, crm.map(crmSatiri)));
        }
      } else if (D.crm.durum === 'bekliyor') {
        parca.push(el('p', { class: 'bolum-not', text: 'CRM bağlantısı yayın bekliyor.' }));
      }
      parca.push(...oturumParcasi());
    }
    if (!parca.length) {
      parca.push(el('div', { class: 'grup' }, el('div', { class: 'satir bos-satir' },
        el('span', { class: 'metin' }, el('span', { class: 'baslik', text: 'Aklındakileri aşağıya dök — Claude işlere ayırır.' })))));
    }
    const sag = siniflanmamis.length
      ? el('button', { class: 'bolum-dugme', type: 'button', onclick: () => matrisSayfasi(siniflanmamis.map((g) => g.id)) },
        onerili.length ? `Önerileri gör · ${siniflanmamis.length}` : `Sınıflandır · ${siniflanmamis.length}`)
      : acik.length ? el('small', { text: `${acik.length} açık` }) : null;
    return bolum('Yapılacaklar', sag, ...parca);
  }

  /* --- Claude oturumları: tek satırda katlı; önce seni bekleyenler --- */
  const OTURUM_ROZET = { bekliyor: 'Seni bekliyor', pr: 'Açık PR', okunmadi: 'Okunmadı' };
  function oturumParcasi() {
    const o = D.oturumlar;
    if (!o || !o.liste.length) return [];
    const sira = { bekliyor: 0, pr: 1, okunmadi: 2 };
    const liste = o.liste.slice().sort((a, b) => sira[a.durum] - sira[b.durum]);
    const bekleyen = liste.filter((x) => x.durum === 'bekliyor').length;
    const eski = Date.now() - Date.parse(o.zaman) > 2 * 3600e3;
    const yazi = bekleyen ? `Claude’da ${bekleyen} oturum seni bekliyor` : `Claude’da ${liste.length} oturuma bakılacak`;
    const ac = el('button', { class: 'crm-ac', type: 'button', 'aria-expanded': String(D.oturumHepsi), onclick: () => { D.oturumHepsi = !D.oturumHepsi; ciz(); } },
      el('span', { text: yazi }), el('small', { text: D.oturumHepsi ? 'Gizle' : 'Göster' }));
    if (!D.oturumHepsi) return [ac];
    return [ac,
      el('p', { class: 'bolum-not', style: 'margin:0 4px 8px', text: eski ? 'Bilgisayar bir süredir göndermiyor; liste eski olabilir.' : 'Artıya dokun, bugüne iş olarak al' }),
      el('div', { class: 'grup' }, liste.map((x) => el('div', { class: 'satir' },
        el('span', { class: 'metin' }, el('span', { class: 'baslik', text: x.baslik }),
          el('span', { class: 'alt' }, el('span', { class: 'rozet ' + (x.durum === 'bekliyor' ? 'dogrula' : 'oneri'), text: OTURUM_ROZET[x.durum] }),
            x.grup ? el('span', { text: x.grup }) : null)),
        el('button', { class: 'sag-dugme ekle-dugme', type: 'button', 'aria-label': 'Bugüne al: ' + x.baslik, onclick: () => oturumAl(x) }, ikon('arti')))))];
  }
  async function oturumAl(x) {
    const baslik = x.baslik.replace(/\|/g, '/').replace(/[⟨⟩]/g, '');
    const fiil = x.durum === 'bekliyor' ? 'cevap ver' : x.durum === 'pr' ? 'PR’a bak' : 'sonucuna bak';
    const g = await ekleSunucu(`Claude: ${baslik} — ${fiil} | 10`, bugun());
    if (g) bildir('Bugüne alındı');
  }

  function crmSatiri(i) {
    const TUR = { takip: 'Takip', dogrula: 'Doğrula', is: 'Görev', oneri: 'Öneri' };
    const alan = alanBul(i.proje);
    const alt = el('span', { class: 'alt' },
      el('span', { class: 'rozet ' + i.tur, text: TUR[i.tur] || 'CRM' }),
      alan ? el('span', {}, el('i', { class: 'renk', style: alan.renk ? `--renk:${alan.renk}` : null }), ' ', alan.ad) : null,
      i.gecikti ? el('span', { class: 'gecikti', text: 'gecikti' }) : null,
      i.dk ? el('span', { text: `${i.dk} dk` }) : null);
    return el('div', { class: 'satir' },
      el('button', { class: 'metin', type: 'button', onclick: () => crmSayfasi(i) }, el('span', { class: 'baslik', text: i.baslik }), alt),
      el('button', { class: 'sag-dugme ekle-dugme', type: 'button', 'aria-label': 'Bugüne al: ' + i.baslik, onclick: () => crmAl(i, {}) }, ikon('arti')));
  }

  function satir(g, { numara } = {}) {
    const alan = alanBul(g.alan);
    const acik = D.acikNotlar.has(g.id);
    const not = notGoster(g.not);
    const crmId = crmIsareti(g);
    const alt = el('span', { class: 'alt' });
    if (alan) alt.append(el('span', {}, el('i', { class: 'renk', style: alan.renk ? `--renk:${alan.renk}` : null }), ' ', alan.ad));
    if (g.bas) alt.append(el('span', { text: `${g.bas}–${g.bit}` }));
    else if (g.dk) alt.append(el('span', { text: `${g.dk} dk` }));
    if (crmId) alt.append(el('span', { class: 'rozet oneri', text: 'CRM' }));
    if (g.bekliyor) alt.append(el('span', { class: 'rozet oneri', text: 'Claude ayırıyor…' }));
    if (g.hedef) alt.append(el('span', { class: 'rozet hedef', text: `Hedef ${g.hedef}` }));
    if (g.kadran && !g.bitti && !g.ust && KADRAN[g.kadran].rozet) alt.append(el('span', { class: 'rozet kadran-' + g.kadran, text: KADRAN[g.kadran].rozet }));
    else if (!g.kadran && g.oneri && !g.bitti && !g.ust) alt.append(el('span', { class: 'rozet oneri', text: 'Öneri: ' + KADRAN[g.oneri].kisa }));
    if (not && !acik) alt.append(el('span', { text: 'not' }));

    const metin = el('button', {
      class: 'metin', type: 'button', disabled: g.gecici || null,
      onclick: () => {
        if (!not) return gorevSayfasi(g);
        if (D.acikNotlar.has(g.id)) D.acikNotlar.delete(g.id); else D.acikNotlar.add(g.id);
        ciz();
      }
    }, el('span', { class: 'baslik', text: g.baslik }), alt.childNodes.length ? alt : null,
    acik && not ? el('span', { class: 'not', text: not }) : null);

    const tik = el('button', {
      class: 'tik', type: 'button', 'aria-pressed': String(Boolean(g.bitti)),
      'aria-label': (g.bitti ? 'Geri al: ' : 'Bitti: ') + g.baslik, disabled: g.gecici || null, onclick: () => isaretle(g)
    }, ikon('tik'));
    if (numara && !g.bitti) { tik.replaceChildren(); tik.classList.add('numara'); tik.textContent = String(numara); }

    return el('div', { class: 'satir' + (g.bitti ? ' bitti' : '') + (g.gecici ? ' gecici' : ''), 'data-id': g.id },
      tik, metin,
      el('button', { class: 'sag-dugme', type: 'button', 'aria-label': 'Seçenekler: ' + g.baslik, disabled: g.gecici || null, onclick: () => gorevSayfasi(g) }, ikon('daha')));
  }

  function ekleCubuguKur() {
    if (ekleCubugu && document.body.contains(ekleCubugu)) {
      ekleGirdi.placeholder = D.secili === bugun() ? 'Aklındakini yaz ya da hepsini dök · Claude ayırır' : `${gunBasligi(D.secili)} — ekle…`;
      return;
    }
    ekleGirdi = el('input', { type: 'text', name: 'gorev', autocomplete: 'off', enterkeyhint: 'done', maxlength: '6000', 'aria-label': 'Yeni iş' });
    ekleDugme = el('button', { type: 'submit', 'aria-label': 'Ekle', disabled: true }, ikon('arti'));
    ekleGirdi.addEventListener('input', () => { ekleDugme.disabled = !ekleGirdi.value.trim(); });
    const form = el('form', { autocomplete: 'off' }, ekleGirdi, ekleDugme);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = ekleGirdi.value;
      ekleGirdi.value = '';
      ekleDugme.disabled = true;
      ekle(v);
    });
    ekleCubugu = el('div', { class: 'ekle' }, form);
    document.body.append(ekleCubugu);
    ekleCubuguKur();
  }

  /* ======================= işlemler ======================= */

  function gunSec(gun) {
    if (!GECERLI_GUN.test(gun)) return;
    D.secili = gun;
    ciz();
    window.scrollTo({ top: 0 });
  }

  async function isaretle(g) {
    if (g.gecici) return;
    const yeni = !g.bitti;
    g.bitti = yeni;
    g.bittiZaman = yeni ? new Date().toISOString() : null;
    ciz();
    if (yeni && navigator.vibrate) navigator.vibrate(8);
    const r = await islem({ islem: 'isaretle', id: g.id, bitti: yeni });
    if (!r.ok) { g.bitti = !yeni; g.bittiZaman = null; ciz(); hataBildir(r); }
    else {
      D.guncellendi = null;
      const crmId = crmIsareti(g);
      if (yeni && crmId && crmIsi(crmId)?.adres) bildir('Bitti. CRM’de de kapat', 'Aç', () => window.open(crmIsi(crmId).adres, '_blank', 'noopener'), 4000);
    }
  }

  /** Sunucuya yeni görev yazar; ekranda geçici satır gösterir. Başarıda görevi döndürür. */
  async function ekleSunucu(m, gun) {
    const parca = satirAyir(m);
    if (!parca.baslik) { bildir('Başlık boş olamaz'); return null; }
    const gecici = { id: 'gecici-' + (++geciciSayac), gun, sira: 1e9, ...parca, bitti: false, gecici: true };
    D.gorevler.push(gecici);
    ciz();
    const r = await islem({ islem: 'ekle', gun, metin: m });
    D.gorevler = D.gorevler.filter((x) => x !== gecici);
    if (r.ok && r.v.gorev) {
      D.gorevler.push(r.v.gorev);
      D.guncellendi = null;
      ciz();
      return r.v.gorev;
    }
    ciz();
    hataBildir(r);
    return null;
  }

  // Uzun yazı = kafa dökümü: bilgisayardaki Claude işlere ayırır ve önem/aciliyet önerir.
  const DOKUM_SINIRI = 100;
  function dokumMu(m) { return m.length > DOKUM_SINIRI && !/^\[|^\d{1,2}[:.]\d{2}\s*[-–]/.test(m); }

  async function dokumGonder(m) {
    const r = await istek('/kafa', { metin: m });
    if (!r.ok) {
      hataBildir(r);
      if (ekleGirdi && !ekleGirdi.value) { ekleGirdi.value = m; ekleDugme.disabled = false; }
      return;
    }
    await senkron(true);
    bildir('Claude işlere ayırıyor — birazdan “Önerileri gör”', null, null, 4000);
  }

  async function ekle(metin) {
    const m = String(metin).trim();
    if (!m) return;
    if (D.secili === bugun() && dokumMu(m)) return dokumGonder(m);
    const g = await ekleSunucu(m, D.secili);
    if (!g) {
      if (ekleGirdi && !ekleGirdi.value) { ekleGirdi.value = m; ekleDugme.disabled = false; }
      return;
    }
    if (g.bas) bildir(`${g.bas}–${g.bit} saatine kondu`);
  }

  /** CRM işini DeepCore'a al: bugüne, istenirse saatle ya da Bugünün 3'üne. */
  async function crmAl(i, { bas, bit, ust } = {}) {
    sayfaKapat();
    const alan = alanBul(i.proje);
    const baslik = i.baslik.replace(/\|/g, '/').replace(/[⟨⟩]/g, '');
    const m = `${alan && alan.renk ? `[${alan.ad}] ` : ''}${bas ? `${bas}-${bit} ` : ''}${baslik} | ${i.dk || ''} | ⟨crm:${i.id}⟩`.replace('|  |', '|');
    const g = await ekleSunucu(m, bugun());
    if (!g) return;
    if (ust) await ustYap(g, true);
    bildir(bas ? `${bas}–${bit} saatine kondu` : ust ? 'Bugünün 3’üne kondu' : 'Bugüne alındı');
  }

  async function ustYap(g, deger) {
    if (deger && !g.ust && ustler(g.gun).length >= 3) return bildir('Üç iş dolu — önce birini çıkar');
    const eski = g.ust;
    g.ust = deger;
    ciz();
    const r = await islem({ islem: 'duzenle', id: g.id, ust: deger });
    if (!r.ok) { g.ust = eski; ciz(); hataBildir(r); }
    else { Object.assign(g, r.v.gorev); D.guncellendi = null; }
  }

  async function tasi(g, gun) {
    if (g.gun === gun) return;
    const eski = { gun: g.gun, sira: g.sira };
    g.gun = gun;
    g.sira = 1e9;
    ciz();
    bildir(gun === bugun() ? 'Bugüne alındı' : gun === gunEkle(bugun(), 1) ? 'Yarına taşındı' : 'Taşındı → ' + gunBasligi(gun));
    const r = await islem({ islem: 'tasi', id: g.id, gun });
    if (!r.ok) { Object.assign(g, eski); ciz(); hataBildir(r); }
    else { Object.assign(g, r.v.gorev); D.guncellendi = null; }
  }

  async function kalanlariAl() {
    const liste = kalanlar();
    if (!liste.length) return;
    const b = bugun();
    const eski = liste.map((g) => [g, g.gun, g.sira]);
    liste.forEach((g, i) => { g.gun = b; g.sira = 1e9 + i; });
    ciz();
    const r = await islem({ islem: 'tasiCok', gun: b, idler: liste.map((g) => g.id) });
    if (!r.ok) { eski.forEach(([g, gun, sira]) => { g.gun = gun; g.sira = sira; }); ciz(); return hataBildir(r); }
    for (const s of r.v.gorevler || []) Object.assign(bul(s.id) || {}, s);
    D.guncellendi = null;
    bildir(`${liste.length} iş bugüne alındı`);
  }

  async function duzenle(g, degisiklik) {
    const eski = { baslik: g.baslik, not: g.not, bas: g.bas, bit: g.bit };
    Object.assign(g, degisiklik);
    ciz();
    const r = await islem({ islem: 'duzenle', id: g.id, ...degisiklik });
    if (!r.ok) { Object.assign(g, eski); ciz(); hataBildir(r); return false; }
    Object.assign(g, r.v.gorev);
    D.guncellendi = null;
    return true;
  }

  function sil(g) {
    silmeyiGonder();
    D.gorevler = D.gorevler.filter((x) => x.id !== g.id);
    D.acikNotlar.delete(g.id);
    ciz();
    const zaman = setTimeout(() => silmeyiGonder(), 5000);
    D.bekleyenSil = { gorev: g, zaman };
    bildir('Silindi', 'Geri al', () => {
      if (!D.bekleyenSil || D.bekleyenSil.gorev !== g) return;
      clearTimeout(zaman);
      D.bekleyenSil = null;
      D.gorevler.push(g);
      ciz();
    }, 5000);
  }

  async function silmeyiGonder(keepalive) {
    const b = D.bekleyenSil;
    if (!b) return;
    D.bekleyenSil = null;
    clearTimeout(b.zaman);
    const r = await islem({ islem: 'sil', id: b.gorev.id }, keepalive);
    if (!r.ok && r.durum !== 404 && !keepalive) { D.gorevler.push(b.gorev); ciz(); bildir('Silinemedi — geri getirildi'); }
    else if (r.ok) D.guncellendi = null;
  }

  /* ======================= saate koyma ======================= */

  /** O günün dolu aralıkları (dakika): saatli görevler + toplantılar; haric = yerleştirilen görevin kendisi. */
  function doluAraliklar(gun, haric) {
    return [
      ...gunGorevleri(gun).filter((g) => g.bas && g !== haric && !g.bitti).map((g) => [dkSaat(g.bas), dkSaat(g.bit)]),
      ...gunToplantilari(gun).map((x) => [x.b, x.e])
    ];
  }

  function bosBaslangiclar(gun, sure, haric, adet = 8) {
    const dolu = doluAraliklar(gun, haric);
    let bas = 9 * 60;
    if (gun === bugun()) bas = Math.max(7 * 60, Math.ceil((suAnDk() + 5) / 30) * 30);
    else if (gun < bugun()) bas = 9 * 60;
    const sonuc = [];
    for (let b = bas; b + sure <= 24 * 60 && sonuc.length < adet; b += 30) {
      if (!dolu.some(([x, y]) => b < y && x < b + sure)) sonuc.push(b);
    }
    return sonuc;
  }

  function varsayilanSure(dk) {
    if (!dk) return 60;
    return Math.max(15, Math.min(240, Math.round(dk / 15) * 15));
  }

  /** Bir işi saate koy: başlangıç ve süre çipleri. oge = { tur: 'gorev', g } | { tur: 'crm', i } */
  function yerlestirSayfasi(oge, sonra) {
    const gun = oge.tur === 'gorev' ? oge.g.gun : bugun();
    const baslik = oge.tur === 'gorev' ? oge.g.baslik : oge.i.baslik;
    const haric = oge.tur === 'gorev' ? oge.g : null;
    let sure = varsayilanSure(oge.tur === 'gorev' ? (oge.g.bas ? dkSaat(oge.g.bit) - dkSaat(oge.g.bas) : oge.g.dk) : oge.i.dk);
    let secili = null;
    const surelerKutu = el('div', { class: 'cipler' });
    const saatlerKutu = el('div', { class: 'cipler' });
    const ozet = el('p', { class: 'yerlestir-ozet' });
    const koy = el('button', { class: 'birincil', type: 'button', disabled: true, style: 'width:100%' }, 'Saate koy');

    const yenile = () => {
      surelerKutu.replaceChildren(...[15, 30, 45, 60, 90, 120, 180].map((s) => el('button', {
        class: 'cip', type: 'button', 'aria-pressed': String(s === sure), onclick: () => { sure = s; yenile(); }
      }, sureYaz(s))));
      const bos = bosBaslangiclar(gun, sure, haric);
      if (secili !== null && !bos.includes(secili)) secili = null;
      if (secili === null && bos.length) secili = bos[0];
      saatlerKutu.replaceChildren(...(bos.length ? bos.map((b) => el('button', {
        class: 'cip', type: 'button', 'aria-pressed': String(b === secili), onclick: () => { secili = b; yenile(); }
      }, saatDk(b))) : [el('p', { class: 'bolum-not', text: 'Bu süreye boş saat kalmadı. Süreyi kısalt.' })]));
      ozet.replaceChildren(...(secili !== null ? [el('b', { text: `${saatDk(secili)}–${saatDk(secili + sure)}` }), ` · ${sureYaz(sure)}`] : []));
      koy.disabled = secili === null;
    };
    koy.addEventListener('click', async () => {
      if (secili === null) return;
      const bas = saatDk(secili), bit = saatDk(secili + sure);
      if (oge.tur === 'crm') return crmAl(oge.i, { bas, bit });
      sayfaKapat();
      if (await duzenle(oge.g, { bas, bit })) bildir(`${bas}–${bit} saatine kondu${D.takvimAyna ? ' · takvimde' : ''}`);
      if (sonra) sonra();
    });
    yenile();
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: baslik }),
      el('p', { class: 'ara-baslik', text: 'Ne kadar sürer?' }), surelerKutu,
      el('p', { class: 'ara-baslik', text: 'Ne zaman?' }), saatlerKutu,
      ozet, koy,
      secenek(sonra ? 'Şimdilik saatsiz bırak' : 'Vazgeç', () => { sayfaKapat(); if (sonra) sonra(); }, null, 'sade'));
  }

  /** Boş saate dokununca: bu saate ne koyalım? Önce yapılacaklarım (öncelik sırasıyla, tek dokunuş),
      sonra geçmişten kalanlar, en altta yeni yaz ve CRM. Her seferinde yeniden yazmak gerekmesin. */
  function saateKoySayfasi(gun, dk) {
    const bas = saatDk(dk);
    const adaylar = oncelikSirala(gunGorevleri(gun).filter((g) => !g.bas && !g.bitti && !g.gecici));
    const eskiler = gun === bugun() ? oncelikSirala(kalanlar().filter((g) => !g.bas)) : [];
    const crm = gun === bugun() ? crmBekleyen().slice(0, 6) : [];
    const isSecenegi = (g) => secenek(g.baslik, () => koy(varsayilanSure(g.dk), async (b, e2) => {
      if (g.gun !== gun) await tasi(g, gun);
      if (await duzenle(g, { bas: b, bit: e2 })) bildir(`${b}–${e2} saatine kondu`);
    }), [g.ust ? 'Bugünün 3’ü' : g.kadran ? KADRAN[g.kadran].kisa : null, g.dk ? `${g.dk} dk` : null].filter(Boolean).join(' · ') || null);
    const yaz = el('input', { type: 'text', maxlength: '300', placeholder: 'Yeni iş yaz…', enterkeyhint: 'done', 'aria-label': 'Yeni iş' });
    const form = el('form', { class: 'duzen' }, yaz);
    const koy = async (sure, fn) => {
      const s = Math.min(sure, 24 * 60 - dk);
      const bit = saatDk(dk + s);
      sayfaKapat();
      await fn(bas, bit);
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = yaz.value.trim().replace(/\|/g, '/');
      if (!v) return yaz.focus();
      koy(60, async (b, e2) => { const g = await ekleSunucu(`${b}-${e2} ${v}`, gun); if (g) bildir(`${b}–${e2} saatine kondu`); });
    });
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: `${bas}’a ne koyalım?` }),
      el('p', { class: 'sayfa-soru', text: adaylar.length || eskiler.length ? 'Listenden birine dokun. Süreyi sonra değiştirebilirsin.' : 'Yeni bir iş yaz.' }),
      adaylar.length ? el('p', { class: 'ara-baslik', text: 'Yapılacaklar' }) : null,
      adaylar.map(isSecenegi),
      eskiler.length ? el('p', { class: 'ara-baslik', text: 'Geçmişten kalan' }) : null,
      eskiler.map(isSecenegi),
      el('p', { class: 'ara-baslik', text: 'Ya da yeni yaz' }),
      form,
      crm.length ? el('p', { class: 'ara-baslik', text: 'CRM’den' }) : null,
      crm.map((i) => secenek(i.baslik, () => koy(varsayilanSure(i.dk), (b, e2) => crmAl(i, { bas: b, bit: e2 })), i.dk ? `${i.dk} dk` : null)),
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
    setTimeout(() => { if (!adaylar.length && !eskiler.length && !crm.length) yaz.focus(); }, 50);
  }

  /** Bugünün 3'üne aday seç: günün açık işleri + CRM. */
  function ustSecSayfasi(gun) {
    const adaylar = gunGorevleri(gun).filter((g) => !g.ust && !g.bitti && !g.gecici);
    const crm = gun === bugun() ? crmBekleyen().slice(0, 8) : [];
    const yaz = el('input', { type: 'text', maxlength: '300', placeholder: 'Ya da yeni yaz…', enterkeyhint: 'done', 'aria-label': 'Yeni önemli iş' });
    const form = el('form', { class: 'duzen' }, yaz);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = yaz.value.trim();
      if (!v) return yaz.focus();
      sayfaKapat();
      const g = await ekleSunucu(v, gun);
      if (g) await ustYap(g, true);
    });
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'Bugünün en önemli işi' }),
      el('p', { class: 'sayfa-soru', text: 'Gün bittiğinde “bunu yaptım” demek istediğin iş.' }),
      form,
      adaylar.length ? el('p', { class: 'ara-baslik', text: 'Listende' }) : null,
      adaylar.map((g) => secenek(g.baslik, () => { sayfaKapat(); ustYap(g, true); }, g.bas ? `${g.bas}` : null)),
      crm.length ? el('p', { class: 'ara-baslik', text: 'CRM’den' }) : null,
      crm.map((i) => secenek(i.baslik, () => crmAl(i, { ust: true }), i.gecikti ? 'gecikti' : null)),
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  /* ======================= derin odak ======================= */

  // Açık seans telefonda saklanır: sayfa kapanıp açılsa da sayaç kaldığı yerden devam eder.
  function acikOdak() {
    try { return JSON.parse(depoOku('dc_odak') || 'null'); } catch { return null; }
  }

  let odakEkrani = null, odakZamanlayici = null, ekranKilidi = null;

  const ODAK_TUR_DK = 90;
  function odakBaslat(g) {
    sayfaKapat();
    const an = suAnDk();
    let hedef;
    if (g.bas && dkSaat(g.bas) <= an && an < dkSaat(g.bit)) hedef = dkSaat(g.bit) - an;   // bloğun sonuna kadar
    else if (g.bas) hedef = dkSaat(g.bit) - dkSaat(g.bas);
    else hedef = g.dk || 50;
    // Tek tur en çok 90 dk: "4 saat 12 dk" gibi dev bir sayaç odağı bozar. Uzun iş = art arda turlar.
    hedef = Math.min(ODAK_TUR_DK, hedef);
    // Toplantıyla çakışmasın: sıradaki görüşmeden 5 dk önce biter.
    const toplanti = gunToplantilari(bugun()).filter((x) => x.b > an).sort((x, y) => x.b - y.b)[0];
    if (toplanti && toplanti.b - an - 5 < hedef) hedef = toplanti.b - an - 5;
    const o = { baslangic: Date.now(), hedefDk: Math.max(5, hedef), baslik: g.baslik, gorevId: g.id, gun: bugun(),
      toplanti: toplanti && toplanti.b - an - 5 <= hedef ? saatDk(toplanti.b) : null };
    depoYaz('dc_odak', JSON.stringify(o));
    odakGoster(o);
    odakBildir(o);
  }

  /** Sunucuya "odaktayım" de: uygulama kapısı bunu sorar. Hedef + 30 dk sonra kendiliğinden düşer. */
  function odakBildir(o) {
    const bitis = o ? new Date(o.baslangic + (o.hedefDk + 30) * 60e3).toISOString() : null;
    D.odak = o ? { bas: new Date(o.baslangic).toISOString(), bitis, baslik: o.baslik } : null;
    islem({ islem: 'odak', bitis, baslik: o ? o.baslik : '' }, !o).catch(() => {});
  }

  async function ekranAcikKalsin() {
    try { if ('wakeLock' in navigator && !document.hidden) ekranKilidi = await navigator.wakeLock.request('screen'); } catch { /* izin yok */ }
  }

  function odakGoster(o, kapidan) {
    if (odakEkrani) odakEkrani.remove();
    const kalan = el('p', { class: 'odak-sayac', 'aria-live': 'off' });
    const alt = el('p', { class: 'odak-alt' });
    const halka = el('i');
    odakEkrani = el('div', { class: 'odak', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Derin odak' },
      el('div', { class: 'odak-ic' },
        el('p', { class: 'goz', text: 'Derin odak' }),
        el('h2', { class: 'odak-baslik', text: o.baslik }),
        kalan, el('span', { class: 'odak-cubuk' }, halka), alt,
        el('p', { class: 'odak-kural', text: o.toplanti ? `Telefonu bırak. ${o.toplanti} toplantısından 5 dk önce biter.` : 'Telefonu bırak. Tek iş. Bitince bas.' }),
        el('div', { class: 'odak-dugmeler' },
          kilitliDugme('birincil', 'Bitir', 20, () => odakBitir(false)),
          dagildimDugmesi(),
          kapidan ? kilitliDugme('sade-beyaz', `Yine de aç: ${kapidan.ad}`, 30, () => uygulamayaGec(kapidan)) : null)));
    document.body.append(odakEkrani);
    if (ekleCubugu) ekleCubugu.hidden = true;
    const tik = () => {
      const gecen = (Date.now() - o.baslangic) / 1000;
      const hedefSn = o.hedefDk * 60;
      const fark = Math.round(hedefSn - gecen);
      const m = Math.floor(Math.abs(fark) / 60), s = Math.abs(fark) % 60;
      const yazi = `${fark < 0 ? '+' : ''}${m}:${String(s).padStart(2, '0')}`;
      kalan.textContent = yazi;
      kalan.classList.toggle('asti', fark < 0);
      halka.style.transform = `scaleX(${Math.min(1, gecen / hedefSn)})`;
      alt.textContent = fark < 0 ? `Hedef ${o.hedefDk} dk doldu — istersen devam et` : `${o.hedefDk} dk hedef · ${sureYaz(Math.floor(gecen / 60))} geçti`;
      document.title = `${yazi} · DeepCore`;
      if (fark === 0 && navigator.vibrate) navigator.vibrate([120, 80, 120]);
    };
    tik();
    clearInterval(odakZamanlayici);
    odakZamanlayici = setInterval(tik, 1000);
    ekranAcikKalsin();
  }

  /** Odak ekranının düğmeleri hemen basılamaz (kurucunun isteği): "Bitir" 20 sn, "Dağıldım, bırak"
      30 sn sonra etkinleşir; ilk dürtüyle çıkılmaz. Süre dolunca tek dokunuş yeter. */
  function kilitliDugme(sinif, metin, sn, is) {
    const d = el('button', { class: sinif, type: 'button', disabled: true, onclick: is });
    let kalan = sn;
    d.textContent = `${metin} · ${kalan} sn`;
    const sayac = setInterval(() => {
      if (!d.isConnected) return clearInterval(sayac);
      kalan--;
      if (kalan > 0) { d.textContent = `${metin} · ${kalan} sn`; return; }
      clearInterval(sayac);
      d.disabled = false;
      d.textContent = metin;
    }, 1000);
    return d;
  }
  // Bilinen uygulamaların açılış adresi. Listede olmayan uygulama elle açılır.
  const UYGULAMA_ADRESI = {
    instagram: 'instagram://app', youtube: 'youtube://', twitter: 'twitter://', tiktok: 'snssdk1233://', whatsapp: 'whatsapp://',
    facebook: 'fb://', telegram: 'tg://', linkedin: 'linkedin://', reddit: 'reddit://', netflix: 'nflx://'
  };

  /** Odaktayken engelli uygulama açılınca kapı buraya getirir. 30 sn sonra geçilebilir; kapı o uygulama için 10 dk susar. */
  async function uygulamayaGec(u) {
    const r = await islem({ islem: 'kapiIzni', uygulama: u.id });
    if (!r.ok) return hataBildir(r);
    bildir(`${u.ad} 10 dakika açık`);
    if (UYGULAMA_ADRESI[u.id]) location.href = UYGULAMA_ADRESI[u.id];
  }

  /** Alarm kapanınca: şu ana en yakın saat bloğu (±15 dk ya da içinde olduğumuz). */
  function alarmBlogu() {
    const an = suAnDk();
    return gunGorevleri(bugun())
      .filter((g) => !g.bitti && g.bas && g.bit && (Math.abs(dkSaat(g.bas) - an) <= 15 || (dkSaat(g.bas) <= an && an < dkSaat(g.bit))))
      .sort((a, b) => Math.abs(dkSaat(a.bas) - an) - Math.abs(dkSaat(b.bas) - an))[0] || null;
  }

  function dagildimDugmesi() { return kilitliDugme('sade-beyaz', 'Dağıldım, bırak', 30, () => odakBitir(true)); }

  async function odakBitir(dagildi) {
    const o = acikOdak();
    clearInterval(odakZamanlayici);
    odakZamanlayici = null;
    try { await ekranKilidi?.release(); } catch { /* yoksay */ }
    ekranKilidi = null;
    depoYaz('dc_odak', null);
    odakBildir(null);
    document.title = 'DeepCore';
    if (odakEkrani) { odakEkrani.remove(); odakEkrani = null; }
    if (ekleCubugu) ekleCubugu.hidden = false;
    if (!o) return ciz();
    const dk = Math.floor((Date.now() - o.baslangic) / 60000);
    if (dk < 1) { ciz(); return bildir('1 dakikadan kısa — kaydedilmedi'); }
    const r = await islem({ islem: 'seansKaydet', gun: o.gun, dk, baslik: o.baslik, gorevId: o.gorevId || null, kesildi: dagildi });
    if (r.ok && r.v.seans) { D.seanslar.push(r.v.seans); D.guncellendi = null; }
    ciz();
    if (!r.ok) return hataBildir(r);
    const g = o.gorevId && bul(o.gorevId);
    if (!dagildi) {
      const bugunDerin = derinDk([bugun()]);
      sayfaAc(
        el('p', { class: 'sayfa-baslik', text: `${sureYaz(dk)} derin iş kaydedildi.` }),
        el('p', { class: 'sayfa-soru', text: `${g ? g.baslik + ' · ' : ''}bugün toplam ${sureYaz(bugunDerin)}` }),
        g && !g.bitti ? secenek('Bitti, işaretle', () => { sayfaKapat(); isaretle(g); }) : null,
        secenek('Bir tur daha', () => odakBaslat(g && !g.bitti ? g : { id: null, baslik: o.baslik, dk: ODAK_TUR_DK }), `${ODAK_TUR_DK} dk`),
        secenek('Mola ver', sayfaKapat, null, 'sade'));
    } else {
      bildir(`${sureYaz(dk)} derin iş kaydedildi`);
    }
  }

  /* ======================= alt sayfalar ======================= */

  let acikSayfa = null;

  function sayfaAc(...icerik) {
    sayfaKapat();
    document.querySelectorAll('dialog.sayfa').forEach((x) => x.remove());
    const d = el('dialog', { class: 'sayfa' }, el('div', { class: 'sayfa-ic' }, el('div', { class: 'tutamac', 'aria-hidden': 'true' }), ...icerik));
    d.addEventListener('click', (e) => { if (e.target === d) sayfaKapat(); });
    d.addEventListener('close', () => { d.remove(); if (acikSayfa === d) acikSayfa = null; });
    document.body.append(d);
    acikSayfa = d;
    d.showModal();
    return d;
  }

  /** Kapanış olayına güvenmez: diyalog anında kapanır VE DOM'dan çıkar. */
  function sayfaKapat() {
    const d = acikSayfa;
    if (!d) return;
    acikSayfa = null;
    if (d.open) d.close();
    d.remove();
  }

  function secenek(metin, is, ek, sinif) {
    return el('button', { class: 'secenek' + (sinif ? ' ' + sinif : ''), type: 'button', onclick: is }, el('span', { text: metin }), ek ? el('small', { text: ek }) : null);
  }
  function bag(metin, href, ek) {
    return el('a', { class: 'secenek', href, target: href.startsWith('/') ? null : '_blank', rel: 'noopener noreferrer', style: 'text-decoration:none' },
      el('span', { text: metin }), ek ? el('small', { text: ek }) : null);
  }

  /* ======================= önem / aciliyet ======================= */

  const KADRAN = {
    1: { ad: 'Acil + önemli', alt: 'Bugün yap', kisa: 'Acil + önemli', rozet: 'Acil · önemli' },
    2: { ad: 'Önemli', alt: 'Saate koy', kisa: 'Önemli', rozet: 'Önemli' },
    3: { ad: 'Acil, önemsiz', alt: 'Hızlı hallet', kisa: 'Hızlı hallet', rozet: 'Hızlı' },
    4: { ad: 'İkisi de değil', alt: 'Sil', kisa: 'Gereksiz', rozet: null }
  };

  /** Kafadakileri tek tek sınıflandır: her iş için 4 kutudan birine dokun, sıradaki gelir. */
  function matrisSayfasi(idler) {
    const kalan = idler.slice();
    const sonraki = () => {
      let g = null;
      while (kalan.length && !g) {
        const x = bul(kalan.shift());
        if (x && !x.bitti && !x.gecici) g = x;
      }
      if (!g) { sayfaKapat(); return bildir('Hepsi sınıflandı ✓'); }
      const sec = async (k) => {
        if (k === 4) { sayfaKapat(); sil(g); return setTimeout(sonraki, 50); }
        const ok = await duzenle(g, { kadran: k });
        if (!ok) return sayfaKapat();
        if (k === 1) {
          if (!g.ust && ustler(g.gun).length < 3) await ustYap(g, true);
          else if (!g.ust) bildir('Bugünün 3’ü dolu — Yapılacaklar’ın en üstünde');
          return sonraki();
        }
        if (k === 2) return yerlestirSayfasi({ tur: 'gorev', g }, sonraki);
        return sonraki();
      };
      const kutu = (k) => el('button', { class: 'kadran kadran-' + k + (g.oneri === k ? ' onerilen' : ''), type: 'button', onclick: () => sec(k) },
        el('b', { text: KADRAN[k].ad }), el('span', { text: g.oneri === k ? 'Öneri · ' + KADRAN[k].alt : KADRAN[k].alt }));
      const bekleyenOneri = [g, ...kalan.map(bul)].filter((x) => x && x.oneri && !x.kadran && !x.bitti);
      const hepsiniOnayla = async () => {
        sayfaKapat();
        let n = 0;
        for (const x of bekleyenOneri) {
          if (x.oneri === 4) continue;                   // silmeyi toplu yapma: tek tek karar ver
          const k = x.oneri;
          if (!(await duzenle(x, { kadran: k }))) break;
          if (k === 1 && !x.ust && ustler(x.gun).length < 3) await ustYap(x, true);
          n++;
        }
        bildir(`${n} öneri onaylandı`);
      };
      sayfaAc(
        el('p', { class: 'sayfa-baslik', text: g.baslik }),
        el('p', { class: 'sayfa-soru', text: kalan.length ? `Bu iş ne? · ${kalan.length} iş daha` : 'Bu iş ne?' }),
        el('div', { class: 'matris' },
          el('div', { class: 'matris-eksen', 'aria-hidden': 'true' }, el('span', { text: 'Acil' }), el('span', { text: 'Acil değil' })),
          kutu(1), kutu(2), kutu(3), kutu(4)),
        bekleyenOneri.length > 1 ? secenek(`Önerilerin hepsini onayla · ${bekleyenOneri.length}`, hepsiniOnayla) : null,
        secenek('Sonra bakarım', () => sonraki(), null, 'sade'),
        secenek('Bitir', sayfaKapat, null, 'sade'));
    };
    sonraki();
  }

  function gorevSayfasi(g) {
    if (g.gecici) return;
    const b = bugun();
    const yarin = gunEkle(b, 1);
    const crmId = crmIsareti(g);
    const crmAdres = crmId && crmIsi(crmId)?.adres;
    const not = notGoster(g.not);
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: g.baslik }),
      not ? el('p', { class: 'sayfa-soru', text: not }) : null,
      g.bekliyor && g.ham && g.ham !== g.baslik ? el('p', { class: 'sayfa-soru', text: g.ham }) : null,
      !g.bitti ? secenek('Odaklan', () => odakBaslat(g), g.bas ? `${g.bas}–${g.bit}` : (g.dk ? `${g.dk} dk` : '50 dk')) : null,
      secenek(g.bitti ? 'Geri al' : 'Bitti', () => { sayfaKapat(); isaretle(g); }),
      secenek(g.ust ? 'Bugünün 3’ünden çıkar' : 'Bugünün 3’üne koy', () => { sayfaKapat(); ustYap(g, !g.ust); }),
      !g.bitti ? secenek('Önemli mi, acil mi?', () => matrisSayfasi([g.id]), g.kadran ? KADRAN[g.kadran].kisa : null) : null,
      secenek(g.bas ? 'Saati değiştir' : 'Saate koy', () => yerlestirSayfasi({ tur: 'gorev', g }), g.bas ? `${g.bas}–${g.bit}` : null),
      g.bas ? secenek('Saati kaldır', () => { sayfaKapat(); duzenle(g, { bas: null, bit: null }); }) : null,
      g.gun !== b ? secenek('Bugüne al', () => { sayfaKapat(); tasi(g, b); }) : null,
      g.gun !== yarin ? secenek('Yarına at', () => { sayfaKapat(); tasi(g, yarin); }) : null,
      secenek('Başka güne…', () => gunSecSayfasi(g)),
      haftaHedefi(haftaBasi(g.gun))?.hedefler.length ? secenek('Haftanın hedefine bağla', () => hedefBagSayfasi(g), g.hedef ? `Hedef ${g.hedef}` : null) : null,
      secenek('Düzenle', () => duzenleSayfasi(g)),
      crmAdres ? bag('CRM’de aç', crmAdres) : null,
      secenek('Sil', () => { sayfaKapat(); sil(g); }, null, 'tehlike'),
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function crmSayfasi(i) {
    const TUR = { takip: 'Müşteri takibi', dogrula: 'Doğrulaman bekleniyor', is: 'Sana verilen görev', oneri: 'Sana önerilen görev' };
    const ek = [TUR[i.tur], i.proje, i.gecikti ? 'gecikti' : null].filter(Boolean).join(' · ');
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: i.baslik }),
      el('p', { class: 'sayfa-soru', text: ek }),
      secenek('Bugüne al', () => crmAl(i, {})),
      secenek('Bugünün 3’üne koy', () => crmAl(i, { ust: true })),
      secenek('Saate koy', () => yerlestirSayfasi({ tur: 'crm', i }), i.dk ? `${i.dk} dk` : null),
      i.adres ? bag('CRM’de aç', i.adres) : null,
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function toplantiSayfasi(t, b, e) {
    const k = t.kisi || {};
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: toplantiAdi(t) }),
      el('p', { class: 'sayfa-soru', text: [`${saatDk(b)}–${saatDk(e)}`, t.kaynak === 'randevu' ? 'Karttan randevu' : null, k.firma].filter(Boolean).join(' · ') }),
      t.meet ? bag('Meet’e katıl', t.meet) : null,
      t.crmAdres ? bag('CRM kartını aç', t.crmAdres) : null,
      bag('Toplantılar ekranında aç', '/toplanti/'),
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function gunSecSayfasi(g) {
    const bas = haftaBasi(bugun());
    const izgara = (ilk) => {
      const z = el('div', { class: 'gun-izgara' });
      for (let i = 0; i < 7; i++) {
        const gun = gunEkle(ilk, i);
        const d = tarih(gun);
        z.append(el('button', {
          type: 'button', class: gun === bugun() ? 'bugun' : null, 'aria-current': gun === g.gun ? 'true' : null,
          'aria-label': gunBasligi(gun), onclick: () => { sayfaKapat(); tasi(g, gun); }
        }, GUN_KISA[d.getDay()], el('b', { text: String(d.getDate()) })));
      }
      return z;
    };
    sayfaAc(el('p', { class: 'sayfa-baslik', text: g.baslik }),
      el('p', { class: 'ara-baslik', text: 'Bu hafta' }), izgara(bas),
      el('p', { class: 'ara-baslik', text: 'Gelecek hafta' }), izgara(gunEkle(bas, 7)),
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function duzenleSayfasi(g) {
    const isaret = crmIsareti(g);
    const baslik = el('input', { id: 'd-baslik', type: 'text', maxlength: '300', value: g.baslik, required: true });
    const not = el('textarea', { id: 'd-not', maxlength: '3900', placeholder: 'Not…' });
    not.value = notGoster(g.not);
    const form = el('form', { class: 'duzen' },
      el('label', { for: 'd-baslik', text: 'Başlık' }), baslik,
      el('label', { for: 'd-not', text: 'Not' }), not,
      el('button', { class: 'birincil', type: 'submit' }, 'Kaydet'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const b = baslik.value.trim();
      if (!b) return baslik.focus();
      sayfaKapat();
      const n = not.value.trim();
      duzenle(g, { baslik: b, not: isaret ? `${n}${n ? ' ' : ''}⟨crm:${isaret}⟩` : n });
    });
    sayfaAc(form, secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  /** Haftayı kur — 1) geçen haftaya kısa bakış  2) en çok 3 hedef  3) işleri günlere dağıt. */
  function haftaKurSayfasi() {
    const bas = kurulacakHafta();
    const h = haftaHedefi(bas);
    const once = gunEkle(bas, -7);
    const onceki = haftaHedefi(once);
    const onceGunler = Array.from({ length: 7 }, (_, i) => gunEkle(once, i)).filter((x) => x <= bugun());
    const onceIsler = D.gorevler.filter((g) => onceGunler.includes(g.gun));
    const onceAlis = onceGunler.reduce((t, x) => t + Object.values(aliskanliklar(x)).filter(Boolean).length, 0);
    const bakis = onceIsler.length || onceAlis || onceki
      ? el('div', { class: 'gecen-hafta' },
        el('p', { class: 'ara-baslik', text: 'Geçen hafta' }),
        onceki && onceki.hedefler.length ? el('ol', { class: 'gecen-hedefler' }, onceki.hedefler.map((m, i) => {
          const l = onceIsler.filter((g) => g.hedef === i + 1);
          return el('li', {}, el('span', { text: m }), l.length ? el('small', { text: ` · ${l.filter((g) => g.bitti).length}/${l.length}` }) : null);
        })) : null,
        el('p', { class: 'gecen-ozet' },
          el('span', {}, el('b', { text: `${onceIsler.filter((g) => g.bitti).length}/${onceIsler.length}` }), ' iş'),
          el('span', {}, el('b', { text: (derinDk(onceGunler) / 60).toFixed(1).replace('.', ',') }), ' sa derin'),
          el('span', {}, el('b', { text: String(onceAlis) }), ' alışkanlık')),
        el('p', { class: 'aciklama', text: 'Ne işe yaradı, ne yaramadı? Bir dakika düşün, sonra yaz.' }))
      : null;
    const girdiler = [0, 1, 2].map((i) => el('input', {
      type: 'text', maxlength: '200', enterkeyhint: i < 2 ? 'next' : 'done', id: 'hk-' + i,
      placeholder: ['En önemli hedef', 'İkinci hedef', 'Üçüncü (boş kalabilir)'][i], value: (h && h.hedefler[i]) || ''
    }));
    girdiler.forEach((g, i) => g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && i < 2) { e.preventDefault(); girdiler[i + 1].focus(); }
    }));
    const form = el('form', { class: 'duzen' },
      girdiler.flatMap((g, i) => [el('label', { for: 'hk-' + i, text: `${i + 1}. hedef` }), g]),
      el('button', { class: 'birincil', type: 'submit' }, 'Kaydet, işleri dağıt'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hedefler = girdiler.map((g) => g.value.replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (!hedefler.length) return girdiler[0].focus();
      sayfaKapat();
      const eski = D.hedefHaftalar.slice();
      D.hedefHaftalar = D.hedefHaftalar.filter((x) => x.bas !== bas).concat({ bas, hedefler, kuruldu: bugun() });
      ciz();
      const r = await islem({ islem: 'haftaKur', bas, hedefler });
      if (!r.ok) { D.hedefHaftalar = eski; ciz(); return hataBildir(r); }
      D.hedefHaftalar = D.hedefHaftalar.filter((x) => x.bas !== bas).concat(r.v.hafta);
      D.guncellendi = null;
      ciz();
      dagitSayfasi(bas);
    });
    const d = tarih(bas);
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'Haftayı kur' }),
      el('p', { class: 'sayfa-soru', text: `${d.getDate()} ${AY[d.getMonth()]} haftası. Bu hafta neyi bitirirsen iyi geçmiş olur?` }),
      bakis, form,
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  /** Hedeflere bağlı işleri haftanın günlerine dağıt: hedef seç → gün seç → yaz. */
  function dagitSayfasi(bas) {
    const h = haftaHedefi(bas);
    if (!h) return;
    const gunler = Array.from({ length: 7 }, (_, i) => gunEkle(bas, i)).filter((x) => x >= bugun());
    let gun = gunler[0];
    let hedef = 1;
    const yaz = el('input', { type: 'text', maxlength: '300', placeholder: 'İş yaz, Enter’a bas…', enterkeyhint: 'done', 'aria-label': 'Yeni iş' });
    const hedefKutu = el('div', { class: 'cipler' });
    const gunKutu = el('div', { class: 'cipler' });
    const liste = el('div', { class: 'dagit-liste' });
    const yenile = () => {
      hedefKutu.replaceChildren(...h.hedefler.map((m, i) => el('button', {
        class: 'cip hedef-cip', type: 'button', 'aria-pressed': String(hedef === i + 1), title: m,
        onclick: () => { hedef = hedef === i + 1 ? null : i + 1; yenile(); }
      }, el('b', { text: String(i + 1) }), ' ', m)));
      gunKutu.replaceChildren(...gunler.map((x) => el('button', {
        class: 'cip', type: 'button', 'aria-pressed': String(x === gun), 'aria-label': gunBasligi(x), onclick: () => { gun = x; yenile(); }
      }, `${GUN_KISA[tarih(x).getDay()]} ${tarih(x).getDate()}`)));
      const isler = D.gorevler.filter((g) => g.hedef && gunler.includes(g.gun)).sort((a, b) => a.gun.localeCompare(b.gun));
      liste.replaceChildren(...isler.map((g) => el('p', { class: 'dagit-satir' },
        el('span', { class: 'dagit-gun', text: GUN_KISA[tarih(g.gun).getDay()] }),
        el('span', { class: 'dagit-baslik', text: g.baslik }),
        el('span', { class: 'rozet hedef', text: String(g.hedef) }))));
    };
    const form = el('form', { class: 'duzen' }, yaz);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const v = yaz.value.trim();
      if (!v) return yaz.focus();
      yaz.value = '';
      const r = await islem({ islem: 'ekle', gun, metin: v, hedef: hedef || undefined });
      if (!r.ok || !r.v.gorev) { yaz.value = v; return hataBildir(r); }
      D.gorevler.push(r.v.gorev);
      D.guncellendi = null;
      yenile();
      yaz.focus();
    });
    yenile();
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'İşleri günlere dağıt' }),
      el('p', { class: 'sayfa-soru', text: 'Hedefi ve günü seç, işi yaz. Saatini o gün koyarsın.' }),
      el('p', { class: 'ara-baslik', text: 'Hedef' }), hedefKutu,
      el('p', { class: 'ara-baslik', text: 'Gün' }), gunKutu,
      el('p', { class: 'ara-baslik', text: 'İş' }), form,
      liste,
      secenek('Bitti', () => { sayfaKapat(); ciz(); bildir('Hafta kuruldu ✓'); }, null, 'sade'));
  }

  function hedefBagSayfasi(g) {
    const h = haftaHedefi(haftaBasi(g.gun));
    if (!h) return;
    const bagla = async (n) => {
      sayfaKapat();
      const eski = g.hedef;
      if (n) g.hedef = n; else delete g.hedef;
      ciz();
      const r = await islem({ islem: 'duzenle', id: g.id, hedef: n });
      if (!r.ok) { g.hedef = eski; ciz(); return hataBildir(r); }
      if (!n) delete g.hedef;
      Object.assign(g, r.v.gorev);
      D.guncellendi = null;
      ciz();
    };
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: g.baslik }),
      el('p', { class: 'sayfa-soru', text: 'Bu iş hangi hedefe hizmet ediyor?' }),
      h.hedefler.map((m, i) => secenek(`${i + 1}. ${m}`, () => bagla(i + 1), g.hedef === i + 1 ? '✓' : null)),
      g.hedef ? secenek('Bağı kaldır', () => bagla(null)) : null,
      secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function kapanisSayfasi() {
    const maddeler = ['Bugünün listesine son kez baktım', 'Kalanları yarına ya da başka güne attım', 'Yarının 3’ünü ve saatlerini çizdim'];
    const kutular = maddeler.map((m, i) => el('input', { type: 'checkbox', id: 'k-' + i }));
    const tamam = el('button', { class: 'birincil', type: 'button', disabled: true, style: 'width:100%' }, 'Kapanış tamam');
    kutular.forEach((k) => k.addEventListener('change', () => { tamam.disabled = !kutular.every((x) => x.checked); }));
    tamam.addEventListener('click', async () => {
      sayfaKapat();
      const gun = D.secili;
      D.kapanislar.push(gun);
      ciz();
      const r = await islem({ islem: 'kapanis', gun });
      if (!r.ok) { D.kapanislar = D.kapanislar.filter((x) => x !== gun); ciz(); return hataBildir(r); }
      bildir('Gün kapandı. İş bitti, kafa boş.');
    });
    const acikSayi = gunGorevleri(D.secili).filter((g) => !g.bitti).length;
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'Günü kapat' }),
      acikSayi ? secenek(`Açık ${acikSayi} işi yarına at`, async () => {
        const yarin = gunEkle(D.secili, 1);
        for (const g of gunGorevleri(D.secili).filter((x) => !x.bitti)) await tasi(g, yarin);
        kapanisSayfasi();
      }) : null,
      el('div', { class: 'kontrol' }, maddeler.map((m, i) => el('label', { for: 'k-' + i }, kutular[i], el('span', { text: m })))),
      tamam, secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function hedefSayfasi() {
    const girdi = el('input', { id: 'h-saat', type: 'number', min: '0', max: '80', step: '1', inputmode: 'numeric', value: String(D.ayarlar.haftalikDerinHedef) });
    const form = el('form', { class: 'duzen' },
      el('label', { for: 'h-saat', text: 'Haftalık derin iş hedefi (saat)' }), girdi,
      el('p', { class: 'aciklama', text: 'Yalnız Odaklan ile geçen süre sayılır.' }),
      el('button', { class: 'birincil', type: 'submit' }, 'Kaydet'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saat = Math.max(0, Math.min(80, Math.round(Number(girdi.value))));
      sayfaKapat();
      const eski = D.ayarlar.haftalikDerinHedef;
      D.ayarlar.haftalikDerinHedef = saat;
      ciz();
      const r = await islem({ islem: 'hedef', saat });
      if (!r.ok) { D.ayarlar.haftalikDerinHedef = eski; ciz(); hataBildir(r); }
    });
    sayfaAc(form, secenek('Vazgeç', sayfaKapat, null, 'sade'));
  }

  function menuAc() {
    const crm = crmKoku();
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'DeepCore' }),
      secenek('Haftayı kur', haftaKurSayfasi, '3 hedef · günlere dağıt'),
      secenek('Yenile', async () => { sayfaKapat(); await Promise.all([senkron(true), disYukle()]); bildir('Güncel'); }),
      bag('Günün dersi', '/ders/', 'izle · uygula'),
      bag('Network', '/network/', 'kimi hatırla · ne sor'),
      bag('Toplantılar', '/toplanti/', 'takvim'),
      crm ? bag('Nexus CRM', crm + '/merkez/benim', 'işlerim') : null,
      bag('Dijital kart', '/', 'randevu linki'),
      secenek('Engelli uygulamalar', kapiSayfasi, engelliOzeti()),
      secenek('iPhone kestirmeleri', kestirmeSayfasi, 'Nextus · alarm'),
      secenek('Haftalık derin hedef', hedefSayfasi, `${D.ayarlar.haftalikDerinHedef} sa`),
      secenek('Şifre', sifreSayfasi, 'gör · değiştir'),
      secenek('Yedeği indir', () => { sayfaKapat(); yedekIndir(); }, 'JSON'),
      secenek('Çıkış yap', async () => { sayfaKapat(); await silmeyiGonder(); await istek('/cikis', {}); navigator.serviceWorker?.controller?.postMessage('veriyi-sil'); girisGoster('Çıkış yapıldı.'); }, null, 'tehlike'),
      secenek('Kapat', sayfaKapat, null, 'sade'));
  }

  /** Şifreyi gör, kopyala, değiştir. Şifre yalnız bu sayfa açıkken bellekte durur, cihaza yazılmaz. */
  async function sifreSayfasi() {
    sayfaKapat();
    const r = await istek('/sifre');
    if (!r.ok) {
      if (r.durum !== 401) bildir(r.durum === 0 ? 'Bağlantı yok — şifre gösterilemedi' : 'Şifre alınamadı — tekrar dene');
      return;
    }
    let gorunur = false;
    const deger = el('span', { class: 'sifre-deger', text: '••••••••' });
    const goster = secenek('Göster', () => {
      gorunur = !gorunur;
      deger.textContent = gorunur ? r.v.sifre : '••••••••';
      goster.firstChild.textContent = gorunur ? 'Gizle' : 'Göster';
    });
    goster.append(deger);
    const kopyala = secenek('Kopyala', async () => {
      try { await navigator.clipboard.writeText(r.v.sifre); bildir('Kopyalandı'); }
      catch { prompt('Kopyala:', r.v.sifre); }
    });

    const kullanici = el('input', { type: 'text', name: 'kullanici', autocomplete: 'username', value: 'deepcore', readonly: true, tabindex: '-1', class: 'gorunmez', 'aria-hidden': 'true' });
    const yeni = el('input', { id: 's-yeni', type: 'password', name: 'yeni', autocomplete: 'new-password', maxlength: '128', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
    const yazilan = el('button', { type: 'button', class: 'sifre-goz', 'aria-pressed': 'false', onclick: () => {
      const acik = yeni.type === 'password';
      yeni.type = acik ? 'text' : 'password';
      yazilan.textContent = acik ? 'Gizle' : 'Göster';
      yazilan.setAttribute('aria-pressed', String(acik));
    } }, 'Göster');
    const hata = el('p', { class: 'hata', role: 'alert' });
    const dugme = el('button', { class: 'birincil', type: 'submit' }, 'Değiştir');
    const form = el('form', { class: 'duzen', autocomplete: 'on' }, kullanici,
      el('label', { for: 's-yeni', text: 'Yeni şifre' }),
      el('div', { class: 'sifre-satir' }, yeni, yazilan),
      el('p', { class: 'aciklama', text: 'En az 8 karakter. Diğer cihazlar yeni şifreyi bir kez sorar.' }),
      r.v.kalici ? null : el('p', { class: 'aciklama', text: 'Dikkat: sunucu diski kalıcı değil. Yeniden yayında Coolify’daki eski şifreye döner.' }),
      hata, dugme);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      hata.textContent = '';
      if (yeni.value.length < 8) { hata.textContent = 'En az 8 karakter olmalı.'; return yeni.focus(); }
      if (yeni.value !== yeni.value.trim()) { hata.textContent = 'Başında ya da sonunda boşluk var.'; return yeni.focus(); }
      dugme.disabled = true;
      const c = await istek('/sifre', { yeni: yeni.value });
      dugme.disabled = false;
      if (c.ok) { sayfaKapat(); return bildir('Şifre değişti'); }
      if (c.durum === 401) return;
      hata.textContent = c.durum === 0 ? 'Bağlantı yok, şifre değişmedi.'
        : c.durum === 503 ? 'Sunucu şu an yazamıyor, şifre değişmedi.'
        : c.v.sebep === 'bosluk' ? 'Şifrede görünmeyen bir karakter var.'
        : 'Şifre değişmedi. Tekrar dene.';
    });
    sayfaAc(el('p', { class: 'sayfa-baslik', text: 'Şifre' }), goster, kopyala, form, secenek('Kapat', sayfaKapat, null, 'sade'));
  }

  /* ======================= engelli uygulamalar ======================= */

  const KAPI_KIPI = { kapali: 'Açık', odak: 'Odakta engelli', ders: 'Odakta + ders bitene kadar' };

  function engelliOzeti() {
    const l = D.kapi.filter((u) => u.kip !== 'kapali');
    return l.length === 1 ? l[0].ad : l.length ? `${l.length} uygulama` : 'yok';
  }

  function kopyaSecenegi(ad, deger) {
    return secenek(ad, async () => {
      try { await navigator.clipboard.writeText(deger); bildir('Kopyalandı'); }
      catch { prompt('Kopyala:', deger); }
    }, 'Kopyala');
  }

  /** Liste: hangi uygulama ne zaman engelli. Dokununca o uygulamanın sayfası açılır. */
  function kapiSayfasi() {
    const satir = (u) => {
      const s = secenek(u.ad, () => uygulamaSayfasi(u.id), u.kip === 'kapali' ? 'Açık' : u.sorulan ? KAPI_KIPI[u.kip] : 'Telefona bağla');
      if (u.kip !== 'kapali') s.classList.add(u.sorulan ? 'engelli' : 'baglanacak');
      return s;
    };
    const ad = el('input', { id: 'k-ad', type: 'text', maxlength: '40', autocomplete: 'off', placeholder: 'Örn. Trendyol' });
    const hata = el('p', { class: 'hata', role: 'alert' });
    const form = el('form', { class: 'duzen' }, el('label', { for: 'k-ad', text: 'Başka uygulama' }), ad, hata,
      el('button', { class: 'birincil', type: 'submit' }, 'Listeye ekle'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!ad.value.trim()) return ad.focus();
      const r = await islem({ islem: 'kapiEkle', ad: ad.value });
      if (r.ok) { D.kapi = r.v.kapi; return uygulamaSayfasi(r.v.id); }
      if (r.durum === 401) return;
      hata.textContent = r.v.sebep === 'var' ? 'Bu uygulama listede var.' : r.v.sebep === 'dolu' ? 'Liste dolu. Önce birini sil.'
        : r.v.sebep === 'ad' ? 'Adında harf ya da rakam olmalı.' : 'Eklenemedi. Tekrar dene.';
    });
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'Engelli uygulamalar' }),
      el('p', { class: 'sayfa-soru', text: 'Engelli uygulamayı açınca telefon seni DeepCore’a getirir.' }),
      ...D.kapi.map(satir), form, secenek('Kapat', sayfaKapat, null, 'sade'));
  }

  function uygulamaSayfasi(id) {
    const u = D.kapi.find((x) => x.id === id);
    if (!u) return kapiSayfasi();
    const kip = (deger, metin) => {
      const s = secenek(metin, async () => {
        const r = await islem({ islem: 'kapiKip', uygulama: id, kip: deger });
        if (!r.ok) return hataBildir(r);
        D.kapi = r.v.kapi;
        uygulamaSayfasi(id);
      }, u.kip === deger ? '✓' : null);
      s.setAttribute('aria-pressed', String(u.kip === deger));
      return s;
    };
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: u.ad }),
      el('p', { class: 'sayfa-soru', text: u.sorulan ? `Telefona bağlı. Son açılış: ${u.sorulan === bugun() ? 'bugün' : u.sorulan.split('-').reverse().join('.')}` : 'Telefona henüz bağlı değil. Aşağıdan bağla.' }),
      kip('kapali', 'Açık (engelleme yok)'),
      kip('odak', 'Odakta engelle'),
      kip('ders', 'Odakta + ders bitene kadar'),
      el('p', { class: 'ara-baslik', text: 'Telefona bağla (bir kez)' }),
      kopyaSecenegi('Uygulama kodu', id),
      secenek('Ortak kestirme “DeepCore kapı”', kapiKurulumSayfasi, 'Nasıl kurulur?'),
      el('ol', { class: 'adimlar' }, [
        'Önce “DeepCore kapı” kestirmesini kur. Bütün uygulamalar için bir tane yeter.',
        `Kestirmeler → Otomasyon → + → Uygulama → ${u.ad} → Açıldığında → Hemen Çalıştır.`,
        `“Metin” ekle → uygulama kodunu yapıştır: ${id}`,
        'Altına “Kestirmeyi Çalıştır” ekle → DeepCore kapı. Girdisi “Metin” olmalı.',
        `${u.ad} uygulamasını bir kez aç. Bu sayfada “Telefona bağlı” yazar.`
      ].map((x) => el('li', { text: x }))),
      u.ozel ? secenek('Listeden sil', async () => {
        const r = await islem({ islem: 'kapiSil', uygulama: id });
        if (!r.ok) return hataBildir(r);
        D.kapi = r.v.kapi;
        kapiSayfasi();
      }, null, 'tehlike') : null,
      secenek('Geri', kapiSayfasi, null, 'sade'));
  }

  /** Bütün uygulamaların otomasyonunun çağırdığı tek kestirme. */
  async function kapiKurulumSayfasi() {
    const r = await istek('/kestirme');
    if (!r.ok) return hataBildir(r);
    if (!r.v.anahtar) return bildir('Sunucuda KAFA_ANAHTAR tanımlı değil');
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'DeepCore kapı' }),
      el('p', { class: 'sayfa-soru', text: 'Bir kez kurulur, bütün uygulamalar bunu kullanır.' }),
      kopyaSecenegi('Adres', location.origin + '/api/ders/kapi?uygulama='),
      kopyaSecenegi('Anahtar', 'Bearer ' + r.v.anahtar),
      el('ol', { class: 'adimlar' }, [
        'Kestirmeler → + → adını “DeepCore kapı” yap.',
        '“URL’nin İçeriğini Al” ekle → adresi yapıştır → sonuna “Kestirme Girdisi” değişkenini ekle.',
        'Başlıklar → Anahtar “Authorization”, Değer: kopyaladığın anahtar.',
        '“Eğer” ekle → URL’nin İçeriği · şu değildir · hayir',
        'Eğer’in içine “URL’leri Aç” ekle → URL olarak “URL’nin İçeriği”ni seç. Bitti.'
      ].map((x) => el('li', { text: x }))),
      secenek('Geri', kapiSayfasi, null, 'sade'));
  }

  /** iPhone Kestirmeler kurulumu: adres ve anahtar tek dokunuşla kopyalanır, adımlar altında. */
  async function kestirmeSayfasi() {
    sayfaKapat();
    const r = await istek('/kestirme');
    if (!r.ok) return hataBildir(r);
    if (!r.v.anahtar) {
      return sayfaAc(el('p', { class: 'sayfa-baslik', text: 'iPhone kestirmeleri' }),
        el('p', { class: 'sayfa-soru', text: 'Sunucuda KAFA_ANAHTAR tanımlı değil.' }), secenek('Kapat', sayfaKapat, null, 'sade'));
    }
    const kok = location.origin;
    const kopya = (ad, deger) => secenek(ad, async () => {
      try { await navigator.clipboard.writeText(deger); bildir('Kopyalandı'); }
      catch { prompt('Kopyala:', deger); }
    }, 'Kopyala');
    const adimlar = (...m) => el('ol', { class: 'adimlar' }, m.map((x) => el('li', { text: x })));
    sayfaAc(
      el('p', { class: 'sayfa-baslik', text: 'iPhone kestirmeleri' }),
      el('p', { class: 'sayfa-soru', text: 'Kestirmeler uygulamasında bir kez kur. Kopyala, oraya yapıştır.' }),

      el('p', { class: 'ara-baslik', text: '1 · Nextus (kafama at, network notu, su, kreatin, kalori)' }),
      kopya('Adres', kok + '/api/plan/nextus'),
      kopya('Anahtar', r.v.anahtar),
      adimlar(
        'Ekip için kurduğun “Nextus” kestirmesine basılı tut → Çoğalt → adını “DeepCore” yap.',
        'İlk Metin adımına bu anahtarı, ikinci Metin adımına bu adresi yapıştır. Başka değişiklik yok.',
        'Ana Ekrana Ekle. Menü sunucudan gelir; yeni seçenekler kendiliğinden görünür.',
        'Bu kopyayı kimseyle paylaşma: içinde senin anahtarın var.'),

      el('p', { class: 'ara-baslik', text: '2 · Uygulama kapısı (Instagram, YouTube, X…)' }),
      secenek('Engelli uygulamalar', kapiSayfasi, engelliOzeti()),

      el('p', { class: 'ara-baslik', text: '3 · Plan alarmları (blok saatinde çalar)' }),
      kopya('Adres', kok + '/api/plan/alarmlar'),
      kopya('Alarm kapanınca açılacak', kok + '/plan/?alarm=1'),
      adimlar(
        'Otomasyon → + → Günün Saati → 07:00 · Her Gün → Hemen Çalıştır.',
        '“URL’nin İçeriğini Al” → alarm adresi → Başlıklar: “Authorization” = anahtar.',
        '“Her Biri İçin Tekrarla” → içine “Sözlük Değerini Al”: anahtar “saat”, sözlük “Tekrarlanan Öge”.',
        'Altına “Alarm Oluştur”: zaman = Sözlük Değeri, etiket “Plan”.',
        'İkinci otomasyon: + → Alarm → Durdurulduğunda → Herhangi → Hemen Çalıştır → “URL’leri Aç”: açılacak adres.',
        'Gün içinde blok eklersen kestirmeyi bir kez daha çalıştır: yalnız yeni blokları kurar.'),
      secenek('Kapat', sayfaKapat, null, 'sade'));
  }

  function yedekIndir() {
    const veri = JSON.stringify({ indirildi: new Date().toISOString(), haftalar: D.haftalar, gorevler: D.gorevler, seanslar: D.seanslar, kapanislar: D.kapanislar }, null, 2);
    const url = URL.createObjectURL(new Blob([veri], { type: 'application/json' }));
    const a = el('a', { href: url, download: `deepcore-plan-${bugun()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /* ======================= bildirim ======================= */

  const bildirimKutusu = el('div', { class: 'bildirim', role: 'status', 'aria-live': 'polite' });
  document.body.append(bildirimKutusu);
  let bildirimZamani = null;

  function bildir(metin, dugme, is, sure = 2400) {
    clearTimeout(bildirimZamani);
    bildirimKutusu.replaceChildren(...[
      el('span', { text: metin }),
      dugme ? el('button', { type: 'button', onclick: () => { is(); bildirimKutusu.classList.remove('acik'); } }, dugme) : null
    ].filter(Boolean));
    bildirimKutusu.classList.add('acik');
    bildirimZamani = setTimeout(() => bildirimKutusu.classList.remove('acik'), sure);
  }

  /* ======================= ana ekrana ekle ======================= */

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); kurulumOlayi = e; if (senkronZamanlayici) ciz(); });

  function kurulumIpucu() {
    const bagimsiz = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (bagimsiz || depoOku('dc_ipucu') === 'gec') return null;
    const kapat = () => { depoYaz('dc_ipucu', 'gec'); ciz(); };
    if (kurulumOlayi) {
      return el('div', { class: 'serit-uyari', style: 'margin-top:18px' },
        el('p', {}, 'Ana ekrana ekle', el('small', { text: 'Uygulama gibi tek dokunuşla açılır.' })),
        el('button', { type: 'button', onclick: async () => { kurulumOlayi.prompt(); await kurulumOlayi.userChoice.catch(() => null); kurulumOlayi = null; kapat(); } }, 'Ekle'));
    }
    if (!/iPhone|iPad|iPod/.test(navigator.userAgent)) return null;
    return el('div', { class: 'serit-uyari', style: 'margin-top:18px' },
      el('p', {}, 'Ana ekrana ekle', el('small', { text: 'Safari’de Paylaş → Ana Ekrana Ekle.' })),
      el('button', { type: 'button', onclick: kapat }, 'Tamam'));
  }

  /* ======================= giriş ve durum ekranları ======================= */

  function girisGoster(mesaj) {
    senkronDurdur();
    sayfaKapat();
    clearTimeout(bildirimZamani);
    bildirimKutusu.classList.remove('acik');
    bildirimKutusu.replaceChildren();
    if (ekleCubugu) { ekleCubugu.remove(); ekleCubugu = null; }
    const kullanici = el('input', { type: 'text', name: 'kullanici', autocomplete: 'username', value: 'deepcore', readonly: true, tabindex: '-1', class: 'gorunmez', 'aria-hidden': 'true' });
    const sifre = el('input', { type: 'password', name: 'sifre', autocomplete: 'current-password', required: true, enterkeyhint: 'go', 'aria-label': 'Şifre', placeholder: 'Şifre' });
    const hata = el('p', { class: 'hata', role: 'alert' });
    const dugme = el('button', { class: 'birincil', type: 'submit' }, 'Giriş');
    const form = el('form', { autocomplete: 'on' },
      el('h1', { text: 'DeepCore' }),
      el('p', { text: mesaj || 'Şifreni yaz. Bu cihaz 6 ay hatırlar.' }),
      kullanici, sifre, hata, dugme);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!sifre.value) return sifre.focus();
      dugme.disabled = true;
      hata.textContent = '';
      const r = await istek('/giris', { sifre: sifre.value });
      dugme.disabled = false;
      if (r.ok) { sifre.value = ''; return baslat(); }
      if (r.durum === 429) hata.textContent = `Çok fazla yanlış deneme. ${r.v.dakika || 15} dakika sonra tekrar dene.`;
      else if (r.durum === 401) hata.textContent = 'Şifre yanlış.';
      else if (r.durum === 503) hata.textContent = 'Plan sunucuda henüz kurulmadı.';
      else hata.textContent = 'Bağlantı kurulamadı. Tekrar dene.';
      sifre.select();
    });
    kok.setAttribute('aria-busy', 'false');
    kok.replaceChildren(el('section', { class: 'giris' }, form));
    sifre.focus();
  }

  function durumEkrani(baslik, ...aciklama) {
    senkronDurdur();
    kok.setAttribute('aria-busy', 'false');
    kok.replaceChildren(el('section', { class: 'giris' },
      el('div', { class: 'durum-ekrani' }, el('h1', { text: baslik }), el('p', {}, ...aciklama),
        el('button', { class: 'birincil', type: 'button', onclick: baslat }, 'Tekrar dene'))));
  }

  /* ======================= eşitleme ======================= */

  // Yeni sürüm yayına çıkınca telefonda eski ekran kalmasın: açık sayfa/odak yokken kendini yeniler.
  let yuklenenSurum = null;
  function yeniSurumMu(v) {
    if (!v.surum || D.cevrimdisi) return false;
    if (!yuklenenSurum) { yuklenenSurum = v.surum; return false; }
    if (v.surum === yuklenenSurum || acikSayfa || odakEkrani || bekleyenIslem || D.bekleyenSil) return false;
    if (ekleGirdi && ekleGirdi.value) return false;            // yazarken bölme
    if (Date.now() - Number(depoOku('dc_yenilendi') || 0) < 5 * 60e3) return false;   // yayın sırasında gidip gelmesin
    depoYaz('dc_yenilendi', String(Date.now()));
    location.reload();
    return true;
  }

  async function senkron(zorla) {
    if (!zorla && (bekleyenIslem || D.bekleyenSil || document.hidden || acikSayfa || odakEkrani)) return;
    if (!zorla && Date.now() - disZamani > 5 * 60e3) disYukle();
    const r = await istek('');
    if (!r.ok) return;
    if (D.cevrimdisi !== r.cevrimdisi) { D.cevrimdisi = r.cevrimdisi; zorla = true; }
    if (yeniSurumMu(r.v)) return;
    if (!zorla && r.v.guncellendi && r.v.guncellendi === D.guncellendi) {
      if (D.secili === bugun()) ciz();                 // "Şimdi" kartı ve şimdi çizgisi saatle değişir
      return;
    }
    if (!zorla && (bekleyenIslem || D.bekleyenSil)) return;
    veriAl(r.v);
    ciz();
  }

  function senkronBaslat() { senkronDurdur(); senkronZamanlayici = setInterval(() => senkron(false), 60e3); }
  function senkronDurdur() { clearInterval(senkronZamanlayici); senkronZamanlayici = null; }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) silmeyiGonder(true);
    else {
      if (odakEkrani) ekranAcikKalsin();
      if (senkronZamanlayici) { senkron(false); if (Date.now() - disZamani > 60e3) disYukle(); }
    }
  });
  addEventListener('pagehide', () => silmeyiGonder(true));
  addEventListener('online', () => { if (senkronZamanlayici) { senkron(true); disYukle(); } });
  addEventListener('offline', () => { if (senkronZamanlayici) senkron(false); });

  let sonBugun = bugun();
  setInterval(() => {
    const b = bugun();
    if (b !== sonBugun) { if (D.secili === sonBugun) D.secili = b; sonBugun = b; if (senkronZamanlayici && !odakEkrani) { ciz(); disYukle(); } }
  }, 30e3);

  /* ======================= jestler ======================= */

  let dokunma = null;
  kok.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { dokunma = null; return; }
    dokunma = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  kok.addEventListener('touchend', (e) => {
    if (!dokunma || !senkronZamanlayici) return;
    const dx = e.changedTouches[0].clientX - dokunma.x;
    const dy = e.changedTouches[0].clientY - dokunma.y;
    const hizli = Date.now() - dokunma.t < 600;
    dokunma = null;
    if (hizli && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.8) gunSec(gunEkle(D.secili, dx < 0 ? 1 : -1));
  }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (!senkronZamanlayici || acikSayfa || odakEkrani || e.altKey || e.ctrlKey || e.metaKey) return;
    const h = e.target;
    if (h && (h.tagName === 'INPUT' || h.tagName === 'TEXTAREA' || h.isContentEditable)) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); gunSec(gunEkle(D.secili, -1)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); gunSec(gunEkle(D.secili, 1)); }
    else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); ekleGirdi?.focus(); }
  });

  /* ======================= başlat ======================= */

  async function baslat() {
    kok.setAttribute('aria-busy', 'true');
    const r = await istek('');
    if (r.ok) {
      D.cevrimdisi = r.cevrimdisi;
      if (!r.cevrimdisi && r.v.surum) yuklenenSurum = r.v.surum;
      veriAl(r.v);
      ciz();
      senkronBaslat();
      const q = new URLSearchParams(location.search);
      const kapidan = D.kapi.find((u) => u.id === q.get('kapi'));   // engelli uygulama açıldı (odaktayken)
      const alarmdan = q.has('alarm');                     // alarm kapandı → o bloğun odağı
      const odakIstenen = q.get('odak');                   // Telegram "Şimdi başla"
      if (q.get('hafta') === 'kur') haftaKurSayfasi();     // ana ekran kısayolu
      if (q.toString()) history.replaceState(null, '', location.pathname);
      disYukle();
      let o = acikOdak();
      if (!o && D.odak) {                              // odak başka yerde (ana ekran uygulaması) başladı
        const bas = Date.parse(D.odak.bas), bitis = Date.parse(D.odak.bitis);
        o = { baslangic: bas, hedefDk: Math.max(5, Math.round((bitis - bas) / 60e3) - 30), baslik: D.odak.baslik, gorevId: null, gun: bugun() };
        depoYaz('dc_odak', JSON.stringify(o));
      }
      if (o) { odakGoster(o, kapidan); return; }        // yarım kalan odak seansı geri gelir
      if (odakIstenen) {
        const g = bul(odakIstenen);
        if (g && !g.bitti) odakBaslat(g); else bildir('Bu iş bitmiş ya da silinmiş');
      } else if (alarmdan) {
        const g = alarmBlogu();
        if (g) odakBaslat(g); else bildir('Şu an saati gelen blok yok');
      }
      return;
    }
    if (r.durum === 401) return;
    if (r.durum === 503 && r.v.sebep === 'kurulmadi') {
      return durumEkrani('Kurulmadı', 'Sunucuda ', el('code', { text: 'PLAN_SIFRE' }), ' tanımlı değil.');
    }
    if (r.durum === 503 && r.v.sebep === 'depolama') {
      return durumEkrani('Kayıt yapılamıyor', 'Sunucu veri klasörüne yazamıyor. Coolify → Storages → ', el('code', { text: '/app/veri' }), ' birimini kontrol et.');
    }
    return durumEkrani('Bağlanılamadı', 'İnternet bağlantını kontrol et.');
  }

  // Çevrimdışı yardımcı: ağ yokken son planı gösterir (site/plan/sw.js).
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => { navigator.serviceWorker.register('/plan/sw.js', { scope: '/plan/' }).catch(() => {}); });
  }

  baslat();
})();
