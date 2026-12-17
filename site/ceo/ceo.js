/* Komuta — naim.nextusservis.com/ceo
   Şirketin tek ekranı: şimdi bakılacaklar, birimler ve kişiler, işler, dijital çalışanlar, Claude kullanımı, satış.
   Veri /api/ceo/durum'dan gelir (Merkez + bilgisayar). /plan ile aynı giriş. Veri ASLA innerHTML'e girmez. */

function el(etiket, ozellik, ...cocuklar) {
  const e = document.createElement(etiket);
  if (ozellik) {
    for (const [k, v] of Object.entries(ozellik)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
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
const SVG = 'http://www.w3.org/2000/svg';
function sv(etiket, ozellik, ...cocuklar) {
  const e = document.createElementNS(SVG, etiket);
  for (const [k, v] of Object.entries(ozellik || {})) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  for (const c of cocuklar.flat()) if (c) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

const kok = document.getElementById('uygulama');
let D = null;
let sekme = (location.hash.slice(1) || 'ozet');
let isFiltre = 'geciken';
let acikBirim = null;

const SEKMELER = [['ozet', 'Özet'], ['ekip', 'Ekip ve birimler'], ['isler', 'İşler'], ['ajanlar', 'Dijital çalışanlar'], ['claude', 'Claude kullanımı'], ['satis', 'Satış ve ürünler']];

async function istek(yol, govde) {
  try {
    const c = await fetch(yol, {
      method: govde ? 'POST' : 'GET',
      headers: govde ? { 'Content-Type': 'application/json' } : undefined,
      body: govde ? JSON.stringify(govde) : undefined,
      credentials: 'same-origin', cache: 'no-store'
    });
    let v = null;
    try { v = await c.json(); } catch { /* boş */ }
    if (c.status === 401 && yol !== '/api/plan/giris') girisGoster(D ? 'Oturumun kapandı. Şifreni tekrar yaz.' : undefined);
    return { ok: c.ok, durum: c.status, v: v || {} };
  } catch {
    return { ok: false, durum: 0, v: {} };
  }
}

/* ======================= biçim ======================= */

const sayiB = (n) => new Intl.NumberFormat('tr-TR').format(n || 0);
function tokenB(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + ' Mr';
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' M';
  if (n >= 1e3) return Math.round(n / 1e3) + ' B';
  return String(n || 0);
}
function onceB(iso) {
  if (!iso) return '—';
  const ms = Date.now() - Date.parse(iso);
  const dk = Math.round(ms / 60000);
  if (dk < 1) return 'şimdi';
  if (dk < 60) return dk + ' dk önce';
  const sa = Math.round(dk / 60);
  if (sa < 24) return sa + ' sa önce';
  return Math.round(sa / 24) + ' gün önce';
}
function sonraB(iso) {
  if (!iso) return '—';
  const dk = Math.round((Date.parse(iso) - Date.now()) / 60000);
  if (dk < 0) return onceB(iso);
  if (dk < 60) return dk + ' dk sonra';
  const sa = Math.round(dk / 60);
  if (sa < 24) return sa + ' sa sonra';
  return Math.round(sa / 24) + ' gün sonra';
}
const tarihB = (iso) => (iso ? new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'Europe/Istanbul' }) : '—');
const gunB = (gun) => new Date(gun + 'T12:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' });

let bildirimZamani = 0;
function bildir(metin) {
  let b = document.querySelector('.bildirim');
  if (!b) { b = el('div', { class: 'bildirim', role: 'status' }); document.body.append(b); }
  b.textContent = metin;
  b.classList.add('acik');
  clearTimeout(bildirimZamani);
  bildirimZamani = setTimeout(() => b.classList.remove('acik'), 3200);
}

const M = () => (D && D.merkez && D.merkez.durum === 'tamam' ? D.merkez : (D && D.merkez && D.merkez.bayat ? D.merkez : null));
const kisiAdi = (id) => { const m = M(); const k = m && m.kisiler.find((x) => x.id === id); return k ? k.ad : '—'; };
const projeAdi = (kod) => { const m = M(); const p = m && m.projeler.find((x) => x.kod === kod || x.urun === kod); return p ? p.ad : (kod || '—'); };

/* ======================= çerçeve ======================= */

function ciz() {
  kok.setAttribute('aria-busy', 'false');
  const m = D.merkez || {};
  const y = D.yerel;
  const merkezCip = m.durum === 'tamam' ? el('span', { class: 'cip ' + (m.bayat ? 'uyari' : 'iyi') }, 'Merkez · ' + onceB(m.zaman))
    : el('span', { class: 'cip kotu' }, m.durum === 'kapali' ? 'Merkez bağlı değil' : m.durum === 'anahtar' ? 'Merkez anahtarı reddedildi' : "Merkez'e ulaşılamadı");
  const yerelYas = y ? Date.now() - Date.parse(y.zaman) : Infinity;
  const pcCip = el('span', { class: 'cip ' + (!y ? 'kotu' : yerelYas < 30 * 60000 ? 'iyi' : 'uyari') }, y ? 'Bilgisayar · ' + onceB(y.zaman) : 'Bilgisayar · veri yok');
  const yenile = el('button', { class: 'cip sade', type: 'button', onclick: () => yukle(true) }, 'Yenile');

  const ust = el('header', { class: 'c-ust' },
    el('div', null,
      el('p', { class: 'goz', text: new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Istanbul' }) }),
      el('h1', { text: 'Komuta' })),
    el('div', { class: 'c-durumlar' }, merkezCip, pcCip, yenile,
      D.adresler && D.adresler.merkez ? el('a', { class: 'cip sade', href: D.adresler.merkez, target: '_blank', rel: 'noopener' }, 'Merkez ↗') : null,
      el('a', { class: 'cip sade', href: '/plan/' }, 'Plan'),
      el('a', { class: 'cip sade', href: '/network/' }, 'Network')));

  const kritik = (D.darbogaz || []).filter((d) => d.seviye === 3).length;
  const sekmeler = el('nav', { class: 'sekmeler', role: 'tablist', 'aria-label': 'Bölümler' },
    SEKMELER.map(([id, ad]) => el('button', {
      class: 'sekme', role: 'tab', type: 'button', 'aria-selected': String(sekme === id),
      onclick: () => { sekme = id; history.replaceState(null, '', '#' + id); ciz(); }
    }, ad, id === 'ozet' && kritik ? el('span', { class: 'etiket-k kotu rozet' }, String(kritik)) : null)));

  const govde = { ozet: ozetCiz, ekip: ekipCiz, isler: islerCiz, ajanlar: ajanlarCiz, claude: claudeCiz, satis: satisCiz }[sekme] || ozetCiz;
  kok.replaceChildren(ust, sekmeler, ...[govde()].flat().filter(Boolean));
}

function merkezYok() {
  const m = D.merkez || {};
  const metin = m.durum === 'kapali'
    ? "Merkez'e bağlanmak için sunucuya MERKEZ_MCP_ANAHTAR eklenmeli: Merkez → Anahtarlar'dan kendi adına YONETICI rolünde anahtar aç, Coolify'da ortam değişkenine yaz, yeniden dağıt."
    : m.durum === 'anahtar' ? 'MERKEZ_MCP_ANAHTAR reddedildi: anahtar iptal edilmiş ya da yanlış. Yenisini aç.'
      : "Merkez'e şu an ulaşılamıyor. Biraz sonra Yenile.";
  return el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Merkez' }), el('p', { class: 'kart-alt', text: metin }));
}

function eylemDugmesi(e) {
  if (!e) return null;
  if (e.tur === 'baglanti') return el('a', { class: 'dugme', href: e.adres, target: '_blank', rel: 'noopener' }, e.ad + ' ↗');
  if (e.tur === 'sekme') {
    return el('button', { class: 'dugme', type: 'button', onclick: () => { sekme = e.sekme; if (e.filtre) isFiltre = e.filtre; history.replaceState(null, '', '#' + e.sekme); ciz(); window.scrollTo(0, 0); } }, 'Aç');
  }
  return null;
}

/* ======================= özet ======================= */

function ozetCiz() {
  const m = M();
  const y = D.yerel;
  const kutu = (deger, ad, sinif, git) => el(git ? 'button' : 'div', {
    class: 'sayi-kutu ' + (sinif || ''), type: git ? 'button' : null,
    onclick: git ? () => { sekme = git[0]; if (git[1]) isFiltre = git[1]; ciz(); } : null
  }, el('b', { text: deger }), el('span', { text: ad }));

  const bugun = y && y.claude.gunler.length ? y.claude.gunler[y.claude.gunler.length - 1] : null;
  const sayilar = el('section', { class: 'sayilar', 'aria-label': 'Sayılar' },
    m ? [
      kutu(sayiB(m.sayilar.yapiliyor + m.sayilar.verildi), 'Kişide açık iş', '', ['isler', 'YAPILIYOR']),
      kutu(sayiB(m.sayilar.geciken), 'Teslimi geçen', m.sayilar.geciken ? 'kotu' : '', ['isler', 'geciken']),
      kutu(sayiB(m.sayilar.teslim), 'Doğrulama bekliyor', m.sayilar.teslim ? 'uyari' : '', ['isler', 'TESLIM']),
      kutu(sayiB(m.sayilar.oneri), 'Öneri kuyruğu', m.sayilar.oneri > 20 ? 'uyari' : '', ['isler', 'ONERI']),
      kutu(sayiB(m.kisiler.filter((k) => k.rol !== 'YONETICI' && !k.molada && k.acik === 0).length) + '/' + sayiB(m.kisiler.filter((k) => k.rol !== 'YONETICI').length), 'Boşta / ekip', '', ['ekip'])
    ] : null,
    y ? kutu(tokenB(bugun && bugun.gun === new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10) ? bugun.cikis : 0), 'Bugün Claude çıktı token', '', ['claude']) : null,
    y ? kutu(sayiB(y.claude.oturum.calisiyor) + ' / ' + sayiB(y.claude.oturum.bekliyor), 'Claude çalışan / seni bekleyen', y.claude.oturum.bekliyor ? 'uyari' : '', ['ajanlar']) : null);

  const bak = el('section', { class: 'kart' },
    el('h2', { class: 'kart-baslik', text: 'Şimdi bak' }),
    D.darbogaz.length
      ? el('ul', { class: 'bak' }, D.darbogaz.map((d) => el('li', { class: 's' + d.seviye },
        el('div', { class: 'bak-metin' },
          el('p', { class: 'bak-baslik' }, el('span', { class: 'seviye', text: d.seviye === 3 ? 'Kritik' : d.seviye === 2 ? 'Dikkat' : 'Bilgi' }), d.baslik),
          d.ayrinti ? el('p', { class: 'bak-ayrinti', text: d.ayrinti }) : null),
        el('div', null, eylemDugmesi(d.eylem)))))
      : el('p', { class: 'bos', text: 'Şu an göze batan bir şey yok.' }));

  const yan = [];
  if (m && m.buGece) {
    yan.push(el('section', { class: 'kart' },
      el('h2', { class: 'kart-baslik', text: 'Usta Akıl · ' + m.buGece.baslik }),
      el('ul', { class: 'gece' }, m.buGece.satirlar.map((s) => el('li', { text: s }))),
      m.sirketGuncelleme ? el('p', { class: 'kart-alt', text: 'Şirket belgesi ' + onceB(m.sirketGuncelleme) + ' güncellendi.' }) : null));
  }
  yan.push(el('section', { class: 'kart' },
    el('h2', { class: 'kart-baslik', text: 'Ekibe yaz' }),
    el('p', { class: 'kart-alt', text: "Ekibin Telegram sohbetine Merkez üzerinden mesaj (saatte en çok 20). Göndermeden önce metni görürsün." }),
    el('div', null, el('button', { class: 'dugme ana', type: 'button', onclick: () => telegramPenceresi('') }, 'Mesaj yaz'))));
  if (m && m.projeBasi.length) {
    const enCok = Math.max(...m.projeBasi.map((p) => p.sayi), 1);
    yan.push(el('section', { class: 'kart' },
      el('h2', { class: 'kart-baslik', text: 'Proje başına açık iş (öneri dahil)' }),
      m.projeBasi.slice(0, 10).map((p) => el('div', null,
        el('div', { class: 'birim-ust' }, el('span', { text: p.ad }), el('b', { text: sayiB(p.sayi) })),
        el('div', { class: 'cubuk' }, el('i', { 'data-oran': p.sayi / enCok }))))));
  }
  const s = [sayilar, el('div', { class: 'iki-sutun' }, el('div', { class: 'yan-sutun' }, bak, !m ? merkezYok() : null), el('div', { class: 'yan-sutun' }, yan))];
  requestAnimationFrame(oranlariUygula);
  return s;
}

/** CSP satır içi stil yasak: genişlikler JS'den verilir. */
function oranlariUygula() {
  for (const i of document.querySelectorAll('[data-oran]')) i.style.width = Math.max(2, Math.round(Number(i.dataset.oran) * 100)) + '%';
}

/* ======================= ekip ======================= */

function ekipCiz() {
  const m = M();
  if (!m) return merkezYok();
  const birimKart = (b) => {
    const acik = acikBirim === b.id;
    const egitimOran = b.kisi ? b.egitimBitti / b.kisi : 0;
    return el('section', {
      class: 'kart birim', role: 'button', tabindex: '0', 'aria-expanded': String(acik),
      onclick: () => { acikBirim = acik ? null : b.id; ciz(); },
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); acikBirim = acik ? null : b.id; ciz(); } }
    },
    el('div', { class: 'birim-ust' }, el('h3', { class: 'birim-ad', text: b.ad }),
      el('span', { class: 'birim-no', text: b.tur === 'birim' ? 'Hat ' + b.no : b.tur === 'teknik' ? 'Teknik' : '' })),
    el('p', { class: 'kart-alt', text: (b.lider ? 'Lider: ' + b.lider + ' · ' : '') + b.kisi + ' kişi' + (b.saat ? ' · haftada ' + b.saat + ' sa' : '') + (b.molada ? ' · ' + b.molada + ' molada' : '') }),
    el('div', { class: 'mini' },
      el('div', null, el('b', { text: b.acik }), el('span', { text: 'açık iş' })),
      el('div', { class: b.geciken ? 'kotu' : '' }, el('b', { text: b.geciken }), el('span', { text: 'geciken' })),
      el('div', { class: b.teslimde ? 'uyari' : '' }, el('b', { text: b.teslimde }), el('span', { text: 'teslimde' })),
      el('div', { class: b.bosta && b.bosta * 2 >= b.kisi ? 'uyari' : '' }, el('b', { text: b.bosta }), el('span', { text: 'boşta' }))),
    el('div', null,
      el('div', { class: 'birim-ust' }, el('span', { class: 'kart-alt', text: 'Eğitim yolu bitti' }), el('span', { class: 'kart-alt', text: b.egitimBitti + '/' + b.kisi })),
      el('div', { class: 'cubuk' }, el('i', { 'data-oran': egitimOran }))),
    b.adimlar.length ? el('div', { class: 'adimlar' }, b.adimlar.map((a) => el('span', { class: 'adim', text: a.ad + ' · ' + a.n }))) : null);
  };
  const birimler = m.birimler.filter((b) => b.tur === 'birim');
  const teknik = m.birimler.filter((b) => b.tur !== 'birim');
  const secili = m.birimler.find((b) => b.id === acikBirim);
  const parcalar = [
    el('h2', { class: 'kart-baslik', text: 'Satış ve operasyon — 7 hat' }),
    el('div', { class: 'izgara' }, birimler.map(birimKart)),
    secili && secili.tur === 'birim' ? kisiTablosu(secili, m) : null,
    el('h2', { class: 'kart-baslik', text: 'Teknik ekip — ürün başına' }),
    el('div', { class: 'izgara' }, teknik.map(birimKart)),
    secili && secili.tur !== 'birim' ? kisiTablosu(secili, m) : null
  ];
  requestAnimationFrame(oranlariUygula);
  return parcalar;
}

function kisiTablosu(b, m) {
  const kisiler = b.kisiler.map((id) => m.kisiler.find((k) => k.id === id)).filter(Boolean)
    .sort((x, y) => y.geciken - x.geciken || y.acik - x.acik || x.ad.localeCompare(y.ad, 'tr'));
  return el('section', { class: 'kart' },
    el('h2', { class: 'kart-baslik', text: b.ad + ' — kişiler' }),
    el('div', { class: 'tablo-kap' }, el('table', { class: 'tablo' },
      el('thead', null, el('tr', null, ['Kişi', 'Açık', 'Geciken', 'Teslimde', 'Doğrulayacak', 'Eğitimde sıradaki', 'Son hareket'].map((h, i) => el('th', { class: i && i < 5 ? 'sag' : null, text: h })))),
      el('tbody', null, kisiler.map((k) => el('tr', null,
        el('td', null, el('b', { text: k.ad }), k.lider ? el('span', { class: 'etiket-k iyi', text: 'lider' }) : null, k.molada ? el('span', { class: 'etiket-k', text: 'molada' }) : null,
          el('div', { class: 'soluk', text: [k.rol, k.urun ? projeAdi(k.urun) : null, k.saat ? 'haftada ' + k.saat + ' sa' : null].filter(Boolean).join(' · ') })),
        el('td', { class: 'sag', text: k.acik }),
        el('td', { class: 'sag' }, k.geciken ? el('span', { class: 'etiket-k kotu', text: k.geciken }) : '0'),
        el('td', { class: 'sag', text: k.teslimde }),
        el('td', { class: 'sag', text: k.dogrulayacak }),
        el('td', { text: k.egitim ? (k.egitim.bitti || !k.egitim.siradaki ? 'Bitti' : adimAdi(k.egitim.siradaki)) : '—' }),
        el('td', { class: 'soluk', text: onceB(k.sonHareket) })))))));
}

const ADIM = { TELEGRAM: "Telegram'ı bağlamadı", DINLEME: 'Dinleme', EZBER: 'Ezber', PROVA: 'Prova', CANLI_PROVA: 'Canlı prova', GERCEK_ARAMA: 'Gerçek arama', SATIS_EHLIYETI: 'Satış ehliyeti', URUN_DEMO: 'Ürün demosu', ILK_TARAMALAR: 'İlk taramalar', ILK_IS: 'İlk iş' };
const adimAdi = (k) => (k.startsWith('DERS:') ? 'Ders: ' + k.slice(5).replace(/-/g, ' ') : ADIM[k] || k);

/* ======================= işler ======================= */

const FILTRELER = [
  ['geciken', 'Geciken', (g) => g.gecikti],
  ['TESLIM', 'Doğrulama bekleyen', (g) => g.durum === 'TESLIM'],
  ['YAPILIYOR', 'Yapılıyor', (g) => g.durum === 'YAPILIYOR'],
  ['VERILDI', 'Verildi', (g) => g.durum === 'VERILDI'],
  ['bayat', '7+ gün kıpırdamayan', (g) => g.durum === 'YAPILIYOR' && g.bekleGun >= 7],
  ['BACKLOG', 'Verilmeyi bekleyen', (g) => g.durum === 'BACKLOG'],
  ['ONERI', 'Öneri', (g) => g.durum === 'ONERI']
];
const DURUM_AD = { ONERI: 'Öneri', BACKLOG: 'Bekliyor', VERILDI: 'Verildi', YAPILIYOR: 'Yapılıyor', TESLIM: 'Teslim' };

function islerCiz() {
  const m = M();
  if (!m) return merkezYok();
  const f = FILTRELER.find((x) => x[0] === isFiltre) || FILTRELER[0];
  const liste = m.gorevler.filter(f[2]).sort((a, b) => (b.gecikmeGun ?? -1) - (a.gecikmeGun ?? -1) || a.oncelik - b.oncelik || (b.bekleGun || 0) - (a.bekleGun || 0));
  const suzgec = el('div', { class: 'suzgec', role: 'group', 'aria-label': 'Süzgeç' }, FILTRELER.map(([id, ad, fn]) =>
    el('button', { type: 'button', 'aria-pressed': String(id === f[0]), onclick: () => { isFiltre = id; ciz(); } }, ad + ' · ' + m.gorevler.filter(fn).length)));
  const not = f[0] === 'ONERI'
    ? el('p', { class: 'kart-alt' }, `Kuyrukta ${m.sayilar.oneri} öneri var (burada en yeni ${liste.length}). Onay Merkez ekranında; onaylanan iş "Verilmeyi bekleyen"e düşer ve buradan kişiye verilir.`)
    : f[0] === 'TESLIM' ? el('p', { class: 'kart-alt', text: "Doğrulama Merkez'de yapılır; eksikse buradan gerekçesiyle geri çevirebilirsin." }) : null;

  const eylem = (g) => {
    if (g.durum === 'BACKLOG') return el('button', { class: 'dugme ana', type: 'button', onclick: () => gorevVerPenceresi(g) }, 'Ver');
    if (g.durum === 'TESLIM') {
      return el('div', { class: 'eylemler' },
        D.adresler.benim ? el('a', { class: 'dugme', href: D.adresler.benim, target: '_blank', rel: 'noopener' }, 'Doğrula ↗') : null,
        el('button', { class: 'dugme tehlike', type: 'button', onclick: () => geriCevirPenceresi(g) }, 'Geri çevir'));
    }
    if (g.durum === 'ONERI' && D.adresler.merkez) return el('a', { class: 'dugme', href: D.adresler.merkez, target: '_blank', rel: 'noopener' }, 'Onayla ↗');
    if (g.gecikti || (g.durum === 'YAPILIYOR' && g.bekleGun >= 7)) {
      return el('button', { class: 'dugme', type: 'button', onclick: () => telegramPenceresi(durtmeMetni(g)) }, 'Dürt');
    }
    return null;
  };

  return [suzgec, el('section', { class: 'kart' }, not,
    liste.length ? el('div', { class: 'tablo-kap' }, el('table', { class: 'tablo' },
      el('thead', null, el('tr', null, ['#', 'İş', 'Kim', 'Proje', 'Teslim', 'Son hareket', ''].map((h) => el('th', { text: h })))),
      el('tbody', null, liste.map((g) => el('tr', null,
        el('td', { class: 'soluk', text: '#' + g.id }),
        el('td', { class: 'gorev-baslik' }, g.baslik,
          el('div', { class: 'soluk' }, el('span', { class: 'etiket-k ' + (g.oncelik === 1 ? 'uyari' : ''), text: DURUM_AD[g.durum] + (g.oncelik === 1 ? ' · öncelikli' : '') }),
            g.tahminDk ? ' ' + Math.round(g.tahminDk / 60 * 10) / 10 + ' sa tahmin' : '', g.kaynak === 'AI' ? ' · akıl önerdi' : '')),
        el('td', null, g.kimAd || el('span', { class: 'soluk', text: g.onerilenAd ? 'önerilen: ' + g.onerilenAd : 'kimse' }),
          g.dogrulayanAd ? el('div', { class: 'soluk', text: 'doğrulayan: ' + g.dogrulayanAd }) : null),
        el('td', { class: 'soluk', text: projeAdi(g.proje) }),
        el('td', null, g.gecikti ? el('span', { class: 'etiket-k kotu', text: g.gecikmeGun + ' gün geçti' }) : el('span', { class: 'soluk', text: tarihB(g.teslim) })),
        el('td', { class: 'soluk', text: onceB(g.guncelleme) }),
        el('td', null, eylem(g))))))) : el('p', { class: 'bos', text: 'Bu süzgeçte iş yok.' }))];
}

const durtmeMetni = (g) => `${g.kimAd || 'Ekip'}: #${g.id} "${g.baslik}" ${g.gecikti ? `teslim tarihini ${g.gecikmeGun} gün geçti` : `${g.bekleGun} gündür ilerlemedi`}. Nerede duruyor, neye takıldın? Merkez'de güncelle ya da bugün teslim et.`;

/* ======================= pencereler ======================= */

function pencere(baslik, icerik, onay, onayAd) {
  const hata = el('p', { class: 'hata', role: 'alert' });
  const kapat = () => perde.remove();
  const tamam = el('button', { class: 'dugme ana', type: 'submit' }, onayAd);
  const form = el('form', { class: 'pencere', role: 'dialog', 'aria-modal': 'true', 'aria-label': baslik },
    el('h2', { text: baslik }), icerik, hata,
    el('div', { class: 'pencere-alt' }, el('button', { class: 'dugme', type: 'button', onclick: kapat }, 'Vazgeç'), tamam));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    hata.textContent = '';
    tamam.disabled = true;
    const r = await onay();
    tamam.disabled = false;
    if (r === true) kapat();
    else hata.textContent = r || 'Olmadı. Tekrar dene.';
  });
  const perde = el('div', { class: 'perde', onclick: (e) => { if (e.target === perde) kapat(); } }, form);
  document.body.append(perde);
  const ilk = form.querySelector('select, textarea, input');
  if (ilk) ilk.focus();
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { kapat(); document.removeEventListener('keydown', esc); } });
}

function sonucMetni(r) {
  if (r.ok) return true;
  if (r.durum === 503 && r.v.sebep === 'merkez-kapali') return 'Merkez bağlı değil.';
  if (r.v.mesaj) return 'Merkez: ' + r.v.mesaj;
  if (r.durum === 0) return 'Bağlantı kurulamadı.';
  return 'Olmadı (' + (r.v.sebep || r.durum) + ').';
}

function gorevVerPenceresi(g) {
  const m = M();
  const uygun = m.kisiler.filter((k) => !k.molada && (g.teknik ? k.rol === 'TEKNIK' : k.rol !== 'TEKNIK'))
    .sort((a, b) => (a.urun === g.proje ? -1 : 0) - (b.urun === g.proje ? -1 : 0) || a.acik - b.acik || a.ad.localeCompare(b.ad, 'tr'));
  const secenek = (k) => el('option', { value: k.id }, `${k.ad} — ${k.acik} açık iş${k.urun ? ' · ' + projeAdi(k.urun) : ''}${k.birim ? ' · hat ' + k.birim : ''}`);
  const kim = el('select', { required: true }, el('option', { value: '' }, 'Seç…'), uygun.map(secenek));
  const dogrulayan = el('select', { required: true }, m.kisiler.filter((k) => k.rol === 'YONETICI' || k.lider).map((k) => el('option', { value: k.id, selected: k.id === m.kurucuId }, k.ad)));
  const teslim = el('input', { type: 'date', value: new Date(Date.now() + 3 * 3600e3 + 3 * 86400e3).toISOString().slice(0, 10) });
  const once = uygun.find((k) => k.id === g.kimId) || uygun.find((k) => k.ad === g.onerilenAd);
  if (once) kim.value = once.id;
  pencere('#' + g.id + ' işi ver', [
    el('p', { class: 'kart-alt', text: g.baslik }),
    el('label', null, 'Kim yapacak', kim),
    el('label', null, 'Kim doğrulayacak', dogrulayan),
    el('label', null, 'Teslim', teslim)
  ], async () => {
    if (!kim.value) return 'Kişi seç.';
    const r = await istek('/api/ceo/gorev-ver', { id: g.id, kimId: kim.value, dogrulayanId: dogrulayan.value, teslimTarihi: teslim.value || null });
    const s = sonucMetni(r);
    if (s === true) { bildir('Verildi: ' + kisiAdi(kim.value)); yukle(true); }
    return s;
  }, 'Ver');
}

function geriCevirPenceresi(g) {
  const not = el('textarea', { required: true, maxlength: '1000', placeholder: 'Neyi eksik buldun, ne bekliyorsun?' });
  pencere('#' + g.id + ' teslimi geri çevir', [
    el('p', { class: 'kart-alt', text: g.baslik + (g.kimAd ? ' — ' + g.kimAd : '') }),
    el('label', null, 'Neden', not)
  ], async () => {
    if (not.value.trim().length < 3) return 'Nedenini yaz.';
    const r = await istek('/api/ceo/geri-cevir', { id: g.id, not: not.value.trim() });
    const s = sonucMetni(r);
    if (s === true) { bildir('Geri çevrildi'); yukle(true); }
    return s;
  }, 'Geri çevir');
}

function telegramPenceresi(taslak) {
  const metin = el('textarea', { required: true, maxlength: '1000' });
  metin.value = taslak;
  pencere('Ekibin Telegram sohbetine yaz', [
    el('p', { class: 'kart-alt', text: 'Mesaj ekibin ortak sohbetine gider; herkes görür.' }),
    el('label', null, 'Mesaj', metin)
  ], async () => {
    if (metin.value.trim().length < 2) return 'Mesajı yaz.';
    const r = await istek('/api/ceo/telegram', { metin: metin.value.trim() });
    const s = sonucMetni(r);
    if (s === true) bildir('Gönderildi');
    return s;
  }, 'Gönder');
}

/* ======================= dijital çalışanlar ======================= */

const HAT_DURUM = { calisiyor: ['Çalışıyor', 'iyi'], hazir: ['Sırasını bekliyor', ''], kapali: ['Kapalı', ''], bilinmiyor: ['?', ''] };
const HAT_KOD = { 0: 'Tamam', 267009: 'Çalışıyor', 267011: 'Hiç çalışmadı', 267014: 'Durduruldu', 2147946720: 'Zaten çalışıyor' };

function ajanlarCiz() {
  const m = M();
  const y = D.yerel;
  const parcalar = [];
  if (m && m.karne) {
    const k = m.karne;
    parcalar.push(el('section', { class: 'kart' },
      el('h2', { class: 'kart-baslik', text: 'Usta Akıl (bulut, her gece)' }),
      el('div', { class: 'sayilar' },
        el('div', { class: 'sayi-kutu' }, el('b', { text: k.oneri }), el('span', { text: `öneri (son ${k.gun} gün)` })),
        el('div', { class: 'sayi-kutu' }, el('b', { text: k.onaylanan }), el('span', { text: 'onaylandı' })),
        el('div', { class: 'sayi-kutu ' + (k.bekleyen > 20 ? 'uyari' : '') }, el('b', { text: k.bekleyen }), el('span', { text: 'onayını bekliyor' })),
        el('div', { class: 'sayi-kutu' }, el('b', { text: k.iptal }), el('span', { text: 'iptal' }))),
      el('p', { class: 'kart-alt', text: k.bekleyen > k.onaylanan
        ? `Aklın önerilerinin çoğu karar bekliyor: kabul oranı ${k.kabulYuzde ?? '—'}% ama yalnız kararlanan önerilerden hesaplanıyor. Darboğaz akıl değil, onay.`
        : `Kararlanan önerilerde kabul oranı ${k.kabulYuzde ?? '—'}%.` }),
      m.buGece ? el('ul', { class: 'gece' }, m.buGece.satirlar.map((s) => el('li', { text: s }))) : null));
  }
  if (y) {
    parcalar.push(el('section', { class: 'kart' },
      el('h2', { class: 'kart-baslik', text: 'Bilgisayardaki hatlar (Görev Zamanlayıcı)' }),
      el('p', { class: 'kart-alt', text: (y.makine ? y.makine + ' · ' : '') + 'son sinyal ' + onceB(y.zaman) }),
      y.hatlar.length ? el('div', { class: 'tablo-kap' }, el('table', { class: 'tablo' },
        el('thead', null, el('tr', null, ['Hat', 'Durum', 'Son çalışma', 'Sonuç', 'Sıradaki'].map((h) => el('th', { text: h })))),
        el('tbody', null, y.hatlar.map((h) => {
          const [ad, sinif] = HAT_DURUM[h.durum] || HAT_DURUM.bilinmiyor;
          const kotu = h.durum === 'hazir' && h.sonuc !== null && !(h.sonuc in HAT_KOD);
          return el('tr', null,
            el('td', null, el('b', { text: h.ad })),
            el('td', null, el('span', { class: 'etiket-k ' + sinif, text: ad })),
            el('td', { class: 'soluk', text: onceB(h.son) }),
            el('td', null, h.sonuc === null ? '—' : el('span', { class: 'etiket-k ' + (kotu ? 'kotu' : ''), text: HAT_KOD[h.sonuc] || 'Hata ' + h.sonuc })),
            el('td', { class: 'soluk', text: h.durum === 'kapali' ? '—' : sonraB(h.sonraki) }));
        })))) : el('p', { class: 'bos', text: 'Görev Zamanlayıcı okunamadı.' })));
    const o = y.claude.oturum;
    parcalar.push(el('section', { class: 'kart' },
      el('h2', { class: 'kart-baslik', text: 'Claude oturumların (masaüstü, son 14 gün)' }),
      el('div', { class: 'sayilar' },
        el('div', { class: 'sayi-kutu' }, el('b', { text: o.calisiyor }), el('span', { text: 'şu an çalışıyor' })),
        el('div', { class: 'sayi-kutu ' + (o.bekliyor ? 'uyari' : '') }, el('b', { text: o.bekliyor }), el('span', { text: 'cevabını bekliyor' })),
        el('div', { class: 'sayi-kutu' }, el('b', { text: o.pr }), el('span', { text: 'açık PR' })),
        el('div', { class: 'sayi-kutu' }, el('b', { text: o.okunmadi }), el('span', { text: 'bitti, bakmadın' })),
        el('div', { class: 'sayi-kutu' }, el('b', { text: o.toplam }), el('span', { text: 'toplam oturum' }))),
      y.claude.bekleyenler.length ? el('ul', { class: 'gece' }, y.claude.bekleyenler.map((b) => el('li', { text: '⏳ ' + b.baslik }))) : null));
  } else {
    parcalar.push(el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Bilgisayar' }),
      el('p', { class: 'kart-alt', text: 'Bilgisayardan henüz veri gelmedi. Plan Aklı yeniden başlayınca (Görev Zamanlayıcı → Nextus Plan Akli → Sonlandır, Çalıştır) 5 dakikada bir gelir.' })));
  }
  if (m) {
    parcalar.push(el('section', { class: 'kart' },
      el('h2', { class: 'kart-baslik', text: 'Ekibin yapay zekâ oturumları (Merkez’e kaydedilen)' }),
      el('p', { class: 'kart-alt', text: `Son 7 günde ${m.yz.hafta.reduce((t, k) => t + k.oturum, 0)} oturum · ${m.yz.okunmadi} tanesini akıl henüz okumadı.` }),
      m.yz.hafta.length ? el('div', { class: 'adimlar' }, m.yz.hafta.map((k) => el('span', { class: 'adim', text: k.kisi + ' · ' + k.oturum }))) : el('p', { class: 'bos', text: 'Son 7 günde ekipten kayıt yok.' }),
      el('div', { class: 'tablo-kap' }, el('table', { class: 'tablo' },
        el('tbody', null, m.yz.liste.slice(0, 12).map((o) => el('tr', null,
          el('td', { class: 'soluk', text: tarihB(o.tarih) }),
          el('td', null, el('b', { text: o.kisi }), el('div', { class: 'soluk', text: o.arac + (o.durum === 'YENI' ? ' · okunmadı' : '') })),
          el('td', { class: 'gorev-baslik', text: o.baslik }),
          el('td', { class: 'sag soluk', text: o.mesaj + ' mesaj' }))))))));
  }
  return parcalar;
}

/* ======================= Claude ======================= */

function claudeCiz() {
  const y = D.yerel;
  if (!y) return el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Claude kullanımı' }), el('p', { class: 'kart-alt', text: 'Bilgisayardan henüz veri gelmedi. Plan Aklı yeni sürümle yeniden başlayınca 5 dakikada bir gelir.' }));
  const c = y.claude;
  const top = (l, k) => l.reduce((t, x) => t + x[k], 0);
  const son7 = c.gunler.slice(-7);
  const bugunGun = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const bugun = c.gunler.find((g) => g.gun === bugunGun);
  const sayilar = el('section', { class: 'sayilar' },
    el('div', { class: 'sayi-kutu' }, el('b', { text: tokenB(bugun ? bugun.cikis : 0) }), el('span', { text: 'bugün çıktı token' })),
    el('div', { class: 'sayi-kutu' }, el('b', { text: tokenB(top(son7, 'cikis')) }), el('span', { text: '7 gün çıktı token' })),
    el('div', { class: 'sayi-kutu' }, el('b', { text: tokenB(top(c.gunler, 'cikis')) }), el('span', { text: '30 gün çıktı token' })),
    el('div', { class: 'sayi-kutu' }, el('b', { text: tokenB(top(c.gunler, 'okuma') + top(c.gunler, 'yazma') + top(c.gunler, 'giris')) }), el('span', { text: '30 gün girdi (önbellek dahil)' })),
    el('div', { class: 'sayi-kutu' }, el('b', { text: sayiB(top(c.gunler, 'mesaj')) }), el('span', { text: '30 gün yanıt' })));

  const tablo = (baslik, satirlar, kolonlar) => el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: baslik }),
    el('div', { class: 'tablo-kap' }, el('table', { class: 'tablo' },
      el('thead', null, el('tr', null, kolonlar.map(([ad], i) => el('th', { class: i ? 'sag' : null, text: ad })))),
      el('tbody', null, satirlar.map((s) => el('tr', null, kolonlar.map(([, fn], i) => el('td', { class: i ? 'sag' : null, text: fn(s) }))))))));

  return [sayilar,
    el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Günlük çıktı token — son 30 gün' }), gunGrafigi(c.gunler, bugunGun),
      el('p', { class: 'kart-alt', text: 'Bu bilgisayardaki Claude Code (masaüstü, terminal, zamanlı görevler ve alt ajanlar) — ' + onceB(y.zaman) + ' sayıldı.' })),
    el('div', { class: 'iki-sutun' },
      tablo('Proje başına (30 gün)', c.projeler.slice(0, 15), [['Proje', (p) => p.ad], ['Çıktı', (p) => tokenB(p.cikis)], ['Yanıt', (p) => sayiB(p.mesaj)], ['Oturum', (p) => sayiB(p.oturum)], ['Son', (p) => onceB(p.son)]]),
      tablo('Model başına (30 gün)', c.modeller, [['Model', (m) => m.model], ['Çıktı', (m) => tokenB(m.cikis)], ['Önbellek okuma', (m) => tokenB(m.okuma)], ['Yanıt', (m) => sayiB(m.mesaj)]]))];
}

function gunGrafigi(gunler, bugunGun) {
  const G = 720, Y = 180, alt = 22, ust = 10;
  if (!gunler.length) return el('p', { class: 'bos', text: 'Veri yok.' });
  // 30 günün hepsi görünsün: boş gün sıfırdır.
  const hepsi = [];
  const son = Date.parse(bugunGun + 'T12:00:00Z');
  for (let i = 29; i >= 0; i--) {
    const gun = new Date(son - i * 86400e3).toISOString().slice(0, 10);
    hepsi.push(gunler.find((g) => g.gun === gun) || { gun, cikis: 0, mesaj: 0, oturum: 0 });
  }
  const enCok = Math.max(...hepsi.map((g) => g.cikis), 1);
  const adim = G / hepsi.length;
  const gen = Math.max(4, adim - 4);
  const kap = el('div', { class: 'grafik' });
  const ipucu = el('div', { class: 'ipucu-kutu', role: 'tooltip' });
  const svg = sv('svg', { viewBox: `0 0 ${G} ${Y}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Son 30 günün günlük çıktı token sayısı' },
    sv('line', { class: 'cizgi', x1: 0, x2: G, y1: Y - alt, y2: Y - alt }),
    sv('line', { class: 'cizgi', x1: 0, x2: G, y1: ust, y2: ust }),
    hepsi.map((g, i) => {
      const h = Math.round((g.cikis / enCok) * (Y - alt - ust));
      const x = i * adim + 2;
      const r = Math.min(4, gen / 2, h);
      const yUst = Y - alt - h;
      const yol = h > 0
        ? `M${x},${Y - alt} V${yUst + r} Q${x},${yUst} ${x + r},${yUst} H${x + gen - r} Q${x + gen},${yUst} ${x + gen},${yUst + r} V${Y - alt} Z`
        : '';
      const grup = sv('g', null,
        sv('rect', { class: 'hedef', x: i * adim, y: 0, width: adim, height: Y - alt }),
        yol ? sv('path', { class: 'cubuk-g' + (g.gun === bugunGun ? ' bugun' : ''), d: yol }) : null,
        i % 5 === 4 || i === 29 ? sv('text', { class: 'eksen', x: x + gen / 2, y: Y - 6, 'text-anchor': 'middle' }, gunB(g.gun)) : null);
      grup.addEventListener('mouseenter', () => {
        ipucu.textContent = `${gunB(g.gun)} · ${tokenB(g.cikis)} çıktı · ${sayiB(g.mesaj)} yanıt · ${sayiB(g.oturum)} oturum`;
        const k = kap.getBoundingClientRect();
        ipucu.style.left = ((i + 0.5) * adim / G) * k.width + 'px';
        ipucu.style.top = (Math.max(ust, Y - alt - h) / Y) * k.height - 6 + 'px';
        ipucu.classList.add('acik');
      });
      grup.addEventListener('mouseleave', () => ipucu.classList.remove('acik'));
      return grup;
    }),
    sv('text', { class: 'eksen', x: 4, y: ust + 12 }, tokenB(enCok)));
  kap.append(svg, ipucu);
  return kap;
}

/* ======================= satış ======================= */

const ASAMA = { YENI: 'Yeni', ILETISIMDE: 'İletişimde', DENEME: 'Deneme', AKTIF_DENEME: 'Aktif deneme', TEKLIF: 'Teklif', KAZANILDI: 'Kazanıldı' };

function satisCiz() {
  const m = M();
  if (!m) return merkezYok();
  const s = m.satis;
  const parcalar = [];
  if (s) {
    parcalar.push(el('section', { class: 'sayilar' },
      el('div', { class: 'sayi-kutu ' + (s.aktivite.toplam ? '' : 'kotu') }, el('b', { text: sayiB(s.aktivite.toplam) }), el('span', { text: `CRM aktivitesi (${s.gun} gün)` })),
      el('div', { class: 'sayi-kutu' }, el('b', { text: sayiB(s.randevu) }), el('span', { text: 'önümüzdeki 7 gün randevu' })),
      el('div', { class: 'sayi-kutu' }, el('b', { text: sayiB(s.kazanilan) }), el('span', { text: 'kazanılan' })),
      el('div', { class: 'sayi-kutu' }, el('b', { text: sayiB(s.kaybedilen) }), el('span', { text: 'kaybedilen' })),
      el('div', { class: 'sayi-kutu' }, el('b', { text: sayiB(s.firsat.reduce((t, f) => t + f.toplam, 0)) }), el('span', { text: 'açık fırsat' }))));
    const asamalar = [...new Set(s.firsat.flatMap((f) => Object.keys(f.asamalar)))]
      .sort((a, b) => Object.keys(ASAMA).indexOf(a) - Object.keys(ASAMA).indexOf(b));
    parcalar.push(el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Açık fırsatlar — ürün × aşama' }),
      el('div', { class: 'tablo-kap' }, el('table', { class: 'tablo' },
        el('thead', null, el('tr', null, el('th', { text: 'Ürün' }), asamalar.map((a) => el('th', { class: 'sag', text: ASAMA[a] || a })), el('th', { class: 'sag', text: 'Toplam' }))),
        el('tbody', null, s.firsat.sort((a, b) => b.toplam - a.toplam).map((f) => el('tr', null,
          el('td', null, el('b', { text: f.ad })),
          asamalar.map((a) => el('td', { class: 'sag', text: f.asamalar[a] ? sayiB(f.asamalar[a]) : '·' })),
          el('td', { class: 'sag', text: sayiB(f.toplam) }))))))));
    const turler = Object.entries(s.aktivite.tur).filter(([, n]) => n > 0);
    parcalar.push(el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: `Aktivite — son ${s.gun} gün` }),
      turler.length ? el('div', { class: 'adimlar' }, turler.map(([t, n]) => el('span', { class: 'adim', text: t.toLowerCase() + ' · ' + n }))) : el('p', { class: 'bos', text: 'CRM’e hiç arama, ziyaret, demo, mesaj yazılmamış.' }),
      s.aktivite.kisi.length ? el('div', { class: 'adimlar' }, s.aktivite.kisi.map((k) => el('span', { class: 'adim', text: k.ad + ' · ' + k.sayi }))) : null));
  }
  if (m.urun) {
    parcalar.push(el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Ürün nabzı ve müşteride dikkat' }),
      el('div', { class: 'adimlar' }, m.urun.nabiz.map((n) => el('span', { class: 'etiket-k ' + (n.durum === 'CANLI' ? 'iyi' : 'kotu'), text: projeAdi(n.urun) + ' · ' + (n.durum === 'CANLI' ? 'canlı' : n.durum) }))),
      m.urun.urunler.map((u) => el('div', null,
        el('p', { class: 'bak-baslik', text: `${u.ad} — ${u.firma} müşteri, ${u.dikkat} dikkat, ${u.sorun} açık ürün sorunu` }),
        u.dikkatli.map((f) => el('p', { class: 'bak-ayrinti', text: `${f.firma} (${f.asama}): ${f.sinyal} · ${onceB(f.tarih)}` }))))));
  }
  if (m.surumNotlari.length) {
    parcalar.push(el('section', { class: 'kart' }, el('h2', { class: 'kart-baslik', text: 'Son yayınlar' }),
      el('ul', { class: 'gece' }, m.surumNotlari.map((n) => el('li', { text: `${tarihB(n.tarih)} · ${projeAdi(n.proje)} — ${n.baslik}` })))));
  }
  return parcalar;
}

/* ======================= giriş, yükleme ======================= */

function girisGoster(mesajMetni) {
  const kullanici = el('input', { type: 'text', name: 'kullanici', autocomplete: 'username', value: 'deepcore', readonly: true, tabindex: '-1', class: 'gorunmez', 'aria-hidden': 'true' });
  const sifre = el('input', { type: 'password', name: 'sifre', autocomplete: 'current-password', required: true, 'aria-label': 'Şifre', placeholder: 'Şifre' });
  const hata = el('p', { class: 'hata', role: 'alert' });
  const dugme = el('button', { class: 'birincil', type: 'submit' }, 'Giriş');
  const form = el('form', { autocomplete: 'on' }, el('h1', { text: 'Komuta' }),
    el('p', { text: mesajMetni || 'DeepCore şifrenle gir.' }), kullanici, sifre, hata, dugme);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!sifre.value) return sifre.focus();
    dugme.disabled = true;
    const r = await istek('/api/plan/giris', { sifre: sifre.value });
    dugme.disabled = false;
    if (r.ok) { sifre.value = ''; return yukle(); }
    hata.textContent = r.durum === 429 ? `Çok fazla yanlış deneme. ${r.v.dakika || 15} dakika sonra tekrar dene.` : r.durum === 401 ? 'Şifre yanlış.' : 'Bağlantı kurulamadı.';
  });
  D = null;
  kok.setAttribute('aria-busy', 'false');
  kok.replaceChildren(el('section', { class: 'giris' }, form));
  sifre.focus();
}

async function yukle(tazele) {
  if (tazele) bildir('Yenileniyor…');
  const r = await istek('/api/ceo/durum' + (tazele ? '?tazele=1' : ''));
  if (r.durum === 401) return;
  if (!r.ok) {
    kok.setAttribute('aria-busy', 'false');
    kok.replaceChildren(el('p', { class: 'bekle', text: r.durum === 503 ? 'Plan girişi sunucuda kurulmamış.' : 'Yüklenemedi. Sayfayı yenile.' }));
    return;
  }
  D = r.v;
  ciz();
}

window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== sekme) { sekme = h; if (D) ciz(); } });
setInterval(() => { if (D && document.visibilityState === 'visible' && !document.querySelector('.perde')) yukle(); }, 120_000);
yukle();
