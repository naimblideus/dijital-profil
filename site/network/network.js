/* Network — naim.nextusservis.com/network
   Kişisel ilişki hafızası. Ana ekran: not bırak, bugün kime dokunacağını gör, kişiyi bul.
   Kişi ekranı: görüşmeden önce bakılacak her şey en üstte (sorulacaklar), sonra ne önemsediği.
   /plan ile aynı giriş. Veri ASLA innerHTML'e girmez. */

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

const kok = document.getElementById('uygulama');
let D = null;                      // { bugun, liste, kisiler, kutu, bekleyen }
let arama = '';
let taslak = '';                   // ana ekrandaki not, yeniden çizimde kaybolmasın

const ALANLAR = [
  ['deger', 'Değer verdikleri'],
  ['ilgi', 'İlgi alanları'],
  ['hedef', 'Hedefleri'],
  ['oncelik', 'Şu an öncelikleri'],
  ['hayat', 'Hayatındaki önemli ayrıntılar']
];
const YAKINLIK = { yakin: 'Yakın', tanidik: 'Tanıdık', yeni: 'Yeni tanıştık' };
const RITIM = { yakin: 30, tanidik: 90, yeni: 45 };

async function istek(yol, govde) {
  try {
    const c = await fetch((yol.startsWith('/api/') ? '' : '/api/network') + yol, {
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

/* ======================= yardımcılar ======================= */

function sade(s) {
  return String(s || '').toLocaleLowerCase('tr-TR')
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i').replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}

/** Ekranı değiştirir; boş bölümler (null) ve iç içe listeler düzleşir. */
const goster = (...parcalar) => kok.replaceChildren(...parcalar.flat(2).filter(Boolean));

const kisiBul = (id) => D.kisiler.find((k) => k.id === id);
function kisiGuncelle(k) {
  if (!k) return;
  const i = D.kisiler.findIndex((x) => x.id === k.id);
  if (i >= 0) D.kisiler[i] = k; else D.kisiler.push(k);
}

let bildirimZamani = 0;
function bildir(metin) {
  let b = document.querySelector('.bildirim');
  if (!b) { b = el('div', { class: 'bildirim', role: 'status' }); document.body.append(b); }
  b.textContent = metin;
  b.classList.add('acik');
  clearTimeout(bildirimZamani);
  bildirimZamani = setTimeout(() => b.classList.remove('acik'), 2600);
}

function gunYaz(gun) {
  if (!gun) return '';
  const fark = Math.round((Date.parse(D.bugun + 'T12:00:00Z') - Date.parse(gun + 'T12:00:00Z')) / 86400e3);
  if (fark === 0) return 'bugün';
  if (fark === 1) return 'dün';
  if (fark > 1 && fark < 60) return `${fark} gün önce`;
  return new Date(gun + 'T12:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: fark > 300 ? 'numeric' : undefined });
}

function git(hash) { if (location.hash === hash) ciz(); else location.hash = hash; window.scrollTo(0, 0); }

/** Sesle yazma: tarayıcı destekliyorsa mikrofon düğmesi; yoksa klavyedeki mikrofon yeter.
    tek = true: kısa söz (ad) — alanı değiştirir, bir cümle sonra kendiliğinden durur. */
function mikrofon(alan, tek = false) {
  const T = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!T) return null;
  let tanima = null;
  const etiket = tek ? 'Söyle' : 'Konuş';
  const d = el('button', { class: 'mikrofon', type: 'button', 'aria-label': tek ? 'Adı sesle söyle' : 'Sesle yaz', 'aria-pressed': 'false' }, etiket);
  d.addEventListener('click', () => {
    if (tanima) { tanima.stop(); return; }
    tanima = new T();
    tanima.lang = 'tr-TR';
    tanima.continuous = !tek;
    tanima.interimResults = false;
    const bas = !tek && alan.value ? alan.value.replace(/\s*$/, ' ') : '';
    let eklenen = '';
    tanima.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) eklenen += e.results[i][0].transcript + ' ';
      const v = eklenen.trim();
      alan.value = bas + (tek ? v.replace(/[.,!?]+$/, '') : v);
      alan.dispatchEvent(new Event('input'));
    };
    tanima.onend = () => { tanima = null; d.textContent = etiket; d.setAttribute('aria-pressed', 'false'); };
    tanima.onerror = () => { bildir('Mikrofon açılamadı. Klavyedeki mikrofonu kullan.'); };
    tanima.start();
    d.textContent = 'Bitir';
    d.setAttribute('aria-pressed', 'true');
  });
  return d;
}

/** Söylenen ya da yazılan adı rehberdeki kişilerle eşleştirir. "tezcan", "Tezcan abi", "ali osman"
    gibi eksik ya da hitaplı söyleyişler de bulunur: her kelime, adın ya da şirketin bir kelimesinin başıdır.
    Hitaplar (abi, bey, hanım…) yok sayılır. En iyi eşleşmeler önce. */
const HITAP = new Set(['abi', 'abla', 'bey', 'hanim', 'hoca', 'hocam', 'dr', 'prof', 'sayin', 'amca', 'teyze', 'kardes', 'reis', 'baskan', 'abim']);
export function eslesenler(kisiler, soz) {
  const kelimeler = sade(soz).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((k) => k && !HITAP.has(k));
  if (!kelimeler.length) return [];
  const sonuc = [];
  for (const k of kisiler) {
    const ad = sade(k.ad).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
    const sirket = sade(k.sirket).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(Boolean);
    let puan = 0;
    let hepsi = true;
    for (const w of kelimeler) {
      if (ad.includes(w)) puan += 10;
      else if (ad.some((x) => x.startsWith(w))) puan += w.length >= 3 ? 6 : 2;
      else if (sirket.some((x) => x.startsWith(w)) && w.length >= 3) puan += 3;
      else { hepsi = false; break; }
    }
    if (!hepsi) continue;
    if (ad.join(' ') === kelimeler.join(' ')) puan += 50;                 // tam ad
    if (ad[0] && ad[0].startsWith(kelimeler[0])) puan += 4;               // ilk adla başlıyor
    sonuc.push({ k, puan });
  }
  return sonuc.sort((a, b) => b.puan - a.puan || a.k.ad.localeCompare(b.k.ad, 'tr')).map((x) => x.k);
}

/** Tarayıcının rehber seçicisi (Android Chrome; iPhone'da ayarlardan açılırsa). Yoksa düğme çıkmaz. */
const rehberSecici = () => ('contacts' in navigator && 'select' in navigator.contacts) ? navigator.contacts : null;

/* ======================= ana ekran ======================= */

function notKarti() {
  let secili = null;               // listeden seçilen kişi
  let rehberden = null;            // telefon rehberinden seçilen, listede olmayan kişi { ad, telefon, eposta }
  const kim = el('input', { id: 'not-kim', autocomplete: 'off', autocapitalize: 'words', maxlength: '120', placeholder: 'Kim? Adını yaz ya da söyle', enterkeyhint: 'next', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'kim-oneri' });
  const oneriler = el('div', { id: 'kim-oneri', class: 'kim-oneri', role: 'listbox' });
  const secim = el('p', { class: 'kim-secim', 'aria-live': 'polite' });
  const yazi = el('textarea', { id: 'not-yazi', rows: '4', maxlength: '4000', placeholder: 'Ne konuştunuz? Ne önemsediğini, ailesini, hedeflerini, aklında kalanı anlat.' });
  yazi.value = taslak;
  yazi.addEventListener('input', () => { taslak = yazi.value; });
  const hata = el('p', { class: 'hata', role: 'alert' });
  const dugme = el('button', { class: 'birincil', type: 'submit' }, 'Hafızaya ekle');

  function sec(k) {
    secili = k; rehberden = null;
    kim.value = k.ad;
    oneriler.replaceChildren();
    kim.setAttribute('aria-expanded', 'false');
    secim.replaceChildren(el('b', { text: '✓ ' + k.ad }), [k.unvan, k.sirket].filter(Boolean).join(' · ') ? ' · ' + [k.unvan, k.sirket].filter(Boolean).join(' · ') : '');
    hata.textContent = '';
  }

  function guncelle() {
    secili = null;
    secim.replaceChildren();
    const soz = kim.value.trim();
    if (rehberden && sade(rehberden.ad) !== sade(soz)) rehberden = null;
    const bulunan = soz ? eslesenler(D.kisiler, soz) : [];
    // Tek ve kesin eşleşme (tam ad, ya da sesle söylenip tek kişi çıkan) kendiliğinden seçilir.
    if (bulunan.length === 1 && (sade(bulunan[0].ad) === sade(soz) || kim.dataset.ses === '1')) { delete kim.dataset.ses; return sec(bulunan[0]); }
    delete kim.dataset.ses;
    oneriler.replaceChildren(...bulunan.slice(0, 5).map((k) => el('button', { class: 'kim-aday', type: 'button', role: 'option', onclick: () => sec(k) },
      el('span', { class: 'satir-ad', text: k.ad }),
      el('span', { class: 'satir-alt', text: [k.sirket, k.sonTemas ? 'son: ' + gunYaz(k.sonTemas) : null].filter(Boolean).join(' · ') || ' ' }))));
    kim.setAttribute('aria-expanded', String(bulunan.length > 0));
    if (soz && !bulunan.length) secim.textContent = rehberden ? `Rehberden: ${rehberden.ad} · yeni kişi olarak eklenecek` : `“${soz}” listede yok · yeni kişi olarak açılacak`;
  }
  kim.addEventListener('input', guncelle);

  const sesDugmesi = mikrofon(kim, true);
  if (sesDugmesi) sesDugmesi.addEventListener('click', () => { kim.dataset.ses = '1'; });

  const rehber = rehberSecici();
  const rehberDugme = rehber ? el('button', { class: 'mikrofon', type: 'button', onclick: async () => {
    try {
      const [c] = await rehber.select(['name', 'tel', 'email'], { multiple: false });
      if (!c || !c.name || !c.name[0]) return;
      const ad = c.name[0].trim();
      const tel = (c.tel && c.tel[0]) || '';
      const var_ = D.kisiler.find((k) => sade(k.ad) === sade(ad) || (tel && k.telefon && k.telefon.replace(/\D/g, '').slice(-10) === tel.replace(/\D/g, '').slice(-10)));
      if (var_) return sec(var_);
      kim.value = ad;
      rehberden = { ad, telefon: tel, eposta: (c.email && c.email[0]) || '' };
      guncelle();
    } catch { /* vazgeçildi */ }
  } }, 'Rehber') : null;

  const form = el('form', { class: 'kart n-not' },
    el('label', { for: 'not-yazi', class: 'kart-baslik', text: 'Biriyle görüştün mü?' }),
    el('div', { class: 'kim-satir' }, kim, sesDugmesi, rehberDugme),
    oneriler, secim, yazi,
    el('div', { class: 'not-alt' }, el('p', { class: 'ipucu', text: 'Klavyedeki mikrofona dokunup anlatabilirsin.' }), mikrofon(yazi)),
    hata, dugme);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const metin = yazi.value.trim();
    if (!metin) { hata.textContent = 'Önce birkaç cümle yaz ya da anlat.'; return yazi.focus(); }
    const ad = kim.value.trim();
    let k = secili || (ad ? D.kisiler.find((x) => sade(x.ad) === sade(ad)) : null);
    if (!k && ad) {
      const bulunan = eslesenler(D.kisiler, ad);
      if (bulunan.length === 1) k = bulunan[0];
      else if (bulunan.length > 1 && !rehberden) { hata.textContent = `“${ad}” birden çok kişiyle eşleşiyor. Listeden birini seç.`; return kim.focus(); }
    }
    dugme.disabled = true;
    hata.textContent = '';
    // Rehberden seçilen yeni kişi telefonuyla birlikte açılır; notu doğrudan ona düşer.
    if (!k && rehberden) {
      const r = await istek('/kisi', { ad: rehberden.ad, telefon: rehberden.telefon, eposta: rehberden.eposta, yakinlik: 'yeni' });
      if (r.ok) { k = r.v.kisi; kisiGuncelle(k); }
    }
    // Adı yazılmış ama listede yoksa: adı notun başına ekle, Claude yeni kişi olarak açsın.
    const r = await istek('/not', { kisiId: k ? k.id : undefined, metin: !k && ad ? `${ad}: ${metin}` : metin });
    dugme.disabled = false;
    if (!r.ok) { if (r.durum !== 401) hata.textContent = 'Kaydedilemedi. Tekrar dene.'; return; }
    taslak = '';
    bildir(k ? `${k.ad} hafızasına eklendi. Birazdan ayrıştırılır.` : `Not alındı. ${ad ? ad + ' yeni kişi olarak açılacak.' : 'Kime ait olduğu birazdan bulunur.'}`);
    await yenile();
  });
  return form;
}

function bugunKarti() {
  if (!D.liste.length) return null;
  return el('section', { class: 'kart' },
    el('p', { class: 'kart-baslik', text: 'Bugün dokun' }),
    el('ul', { class: 'satirlar' }, D.liste.map((x) => el('li', null,
      el('button', { class: 'satir', type: 'button', onclick: () => git('#k/' + x.id) },
        el('span', { class: 'satir-ad', text: x.ad }),
        el('span', { class: 'satir-alt', text: x.sebep }))))));
}

function kutuKarti() {
  const sahipsiz = D.kutu.filter((n) => !n.bekliyor);
  const bekleyen = D.kutu.filter((n) => n.bekliyor).length;
  if (!sahipsiz.length && !bekleyen) return null;
  return el('section', { class: 'kart' },
    el('p', { class: 'kart-baslik', text: 'Kime ait?' }),
    bekleyen ? el('p', { class: 'ipucu', text: `${bekleyen} not kime ait olduğu bulunmayı bekliyor.` }) : null,
    sahipsiz.map((n) => {
      const sec = el('select', { 'aria-label': 'Kişi seç' }, el('option', { value: '', text: 'Kişi seç…' }),
        [...D.kisiler].sort((a, b) => a.ad.localeCompare(b.ad, 'tr')).map((k) => el('option', { value: k.id, text: k.ad })));
      sec.addEventListener('change', async () => {
        if (!sec.value) return;
        const r = await istek('/kutu-bagla', { id: n.id, kisiId: sec.value });
        if (r.ok) { bildir('Bağlandı.'); await yenile(); }
      });
      return el('div', { class: 'kutu-not' }, el('p', { text: n.metin }), el('div', { class: 'kutu-alt' }, sec,
        el('button', { class: 'sade-dugme', type: 'button', onclick: async () => { await istek('/not-sil', { id: n.id }); await yenile(); } }, 'Sil')));
    }));
}

function kisiListesi() {
  const girdi = el('input', { type: 'search', value: arama, placeholder: 'Ad, şirket ya da ilgi alanı (ör. maraton)', 'aria-label': 'Kişilerde ara', enterkeyhint: 'search' });
  const liste = el('div', { class: 'gruplar' });
  function doldur() {
    const q2 = sade(arama);
    const s = D.kisiler.filter((k) => !q2 || sade([k.ad, k.sirket, k.unvan, k.sektor, ...ALANLAR.flatMap(([a]) => k.hafiza[a].map((m) => m.metin))].join(' ')).includes(q2));
    liste.replaceChildren(...(s.length ? Object.keys(YAKINLIK).map((y) => {
      const grup = s.filter((k) => k.yakinlik === y).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
      if (!grup.length) return null;
      return el('div', { class: 'grup' }, el('p', { class: 'grup-baslik', text: `${YAKINLIK[y]} · ${grup.length}` }),
        el('ul', { class: 'satirlar' }, grup.map((k) => el('li', null, el('button', { class: 'satir', type: 'button', onclick: () => git('#k/' + k.id) },
          el('span', { class: 'satir-ad', text: k.ad }),
          el('span', { class: 'satir-alt', text: [k.sirket, k.sonTemas ? 'son: ' + gunYaz(k.sonTemas) : null].filter(Boolean).join(' · ') }))))));
    }).filter(Boolean) : [el('p', { class: 'ipucu', text: D.kisiler.length ? 'Eşleşen kişi yok.' : 'Henüz kimse yok. Kişi ekle ya da rehberini içe al.' })]));
  }
  girdi.addEventListener('input', () => { arama = girdi.value; doldur(); });
  doldur();
  return el('section', { class: 'kart' },
    el('p', { class: 'kart-baslik', text: `Kişiler · ${D.kisiler.length}` }), girdi, liste,
    el('div', { class: 'iki-dugme' },
      el('button', { class: 'ikincil', type: 'button', onclick: () => git('#yeni') }, 'Kişi ekle'),
      rehberDugmesi()));
}

function anaEkran() {
  goster(
    el('header', { class: 'n-ust' }, el('h1', { text: 'Network' }), el('a', { href: '/plan/', text: 'Plan' })),
    D.bekleyen ? el('p', { class: 'ipucu', text: `${D.bekleyen} not ayrıştırılmayı bekliyor (bilgisayar açıkken birkaç dakika sürer).` }) : null,
    notKarti(), bugunKarti(), kutuKarti(), kisiListesi());
}

/* ======================= rehber (.vcf) ======================= */

/** iPhone Kişiler → paylaş → .vcf. Yalnız ad, şirket, unvan, ilk telefon, ilk e-posta, doğum günü alınır. */
function vcfCoz(metin) {
  const satirlar = metin.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const kisiler = [];
  let k = null;
  const deger = (s) => s.slice(s.indexOf(':') + 1).replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/gi, ' ').trim();
  for (const s of satirlar) {
    const ad = s.slice(0, s.indexOf(':')).split(';')[0].replace(/^item\d+\./i, '').toUpperCase();
    if (s.toUpperCase() === 'BEGIN:VCARD') k = {};
    else if (s.toUpperCase() === 'END:VCARD') {
      if (k && !k.ad && k.n) k.ad = k.n;
      if (k && k.ad) kisiler.push({ ad: k.ad, sirket: k.sirket || '', unvan: k.unvan || '', telefon: k.telefon || '', eposta: k.eposta || '', dogum: k.dogum || null });
      k = null;
    } else if (k) {
      if (ad === 'FN') k.ad = deger(s);
      else if (ad === 'N') { const p = deger(s).split(';'); k.n = [p[1], p[0]].filter(Boolean).join(' ').trim(); }
      else if (ad === 'ORG' && !k.sirket) k.sirket = deger(s).split(';')[0].trim();
      else if (ad === 'TITLE' && !k.unvan) k.unvan = deger(s);
      else if (ad === 'TEL' && !k.telefon) k.telefon = deger(s);
      else if (ad === 'EMAIL' && !k.eposta) k.eposta = deger(s);
      else if (ad === 'BDAY') { const m = /(\d{2})-?(\d{2})$/.exec(deger(s).slice(0, 10)); if (m) k.dogum = `${m[1]}-${m[2]}`; }
    }
  }
  return kisiler;
}

function rehberDugmesi() {
  const dosya = el('input', { type: 'file', accept: '.vcf,text/vcard,text/x-vcard', class: 'gorunmez', 'aria-hidden': 'true', tabindex: '-1' });
  const d = el('button', { class: 'ikincil', type: 'button', onclick: () => dosya.click() }, 'Rehberden al');
  dosya.addEventListener('change', async () => {
    const f = dosya.files && dosya.files[0];
    dosya.value = '';
    if (!f) return;
    const kisiler = vcfCoz(await f.text());
    if (!kisiler.length) return bildir('Dosyada kişi bulunamadı.');
    d.disabled = true;
    let eklenen = 0, guncellenen = 0;
    for (let i = 0; i < kisiler.length; i += 400) {
      const r = await istek('/rehber', { kisiler: kisiler.slice(i, i + 400) });
      if (!r.ok) { d.disabled = false; return bildir('İçe alınamadı. Tekrar dene.'); }
      eklenen += r.v.eklenen; guncellenen += r.v.guncellenen;
    }
    d.disabled = false;
    bildir(`${eklenen} kişi eklendi${guncellenen ? `, ${guncellenen} kişi güncellendi` : ''}.`);
    await yenile();
  });
  return [d, dosya];
}

/* ======================= kişi ekranı ======================= */

function sorulacakKarti(k) {
  const acik = k.sorulacak.filter((s) => !s.tamam);
  const girdi = el('input', { maxlength: '300', placeholder: 'Bir dahaki sefere sor…', 'aria-label': 'Sorulacak ekle', enterkeyhint: 'done' });
  const form = el('form', { class: 'n-ekle' }, girdi, el('button', { type: 'submit' }, 'Ekle'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!girdi.value.trim()) return;
    const r = await istek('/sorulacak', { kisiId: k.id, metin: girdi.value });
    if (r.ok) { kisiGuncelle(r.v.kisi); ciz(); }
  });
  return el('section', { class: 'kart vurgu' },
    el('p', { class: 'kart-baslik', text: 'Görüşmeden önce' }),
    acik.length ? el('ul', { class: 'maddeler' }, acik.map((s) => el('li', null,
      el('button', { class: 'n-tik', type: 'button', 'aria-label': 'Sordum', onclick: async () => {
        const r = await istek('/sorulacak', { kisiId: k.id, tamam: s.id });
        if (r.ok) { kisiGuncelle(r.v.kisi); ciz(); bildir('İşaretlendi.'); }
      } }),
      el('span', { text: s.metin }), s.gun ? el('small', { text: s.gun <= D.bugun ? ' · şimdi' : ' · ' + new Date(s.gun + 'T12:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' }) }) : null)))
      : el('p', { class: 'ipucu', text: 'Sorulacak bir şey yok. Notlardan otomatik çıkar ya da kendin ekle.' }),
    form);
}

function alanKarti(k, alan, baslik) {
  const maddeler = k.hafiza[alan];
  const girdi = el('input', { maxlength: '400', placeholder: 'Ekle…', 'aria-label': baslik + ' ekle', enterkeyhint: 'done' });
  const form = el('form', { class: 'n-ekle' }, girdi, el('button', { type: 'submit' }, 'Ekle'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!girdi.value.trim()) return;
    const r = await istek('/madde', { kisiId: k.id, alan, metin: girdi.value });
    if (r.ok) { kisiGuncelle(r.v.kisi); ciz(); }
  });
  return el('section', { class: 'kart' },
    el('p', { class: 'kart-baslik', text: baslik }),
    maddeler.length ? el('ul', { class: 'maddeler' }, maddeler.map((m) => el('li', { class: m.ozel ? 'ozel' : null },
      el('span', { text: m.metin }),
      el('span', { class: 'madde-dugmeler' },
        el('button', { class: 'kucuk', type: 'button', 'aria-pressed': String(m.ozel), title: 'Özel: sabah mesajında ve özetlerde görünmez', onclick: async () => {
          const r = await istek('/madde', { kisiId: k.id, alan, ozelId: m.id });
          if (r.ok) { kisiGuncelle(r.v.kisi); ciz(); }
        } }, m.ozel ? 'özel' : 'özel?'),
        el('button', { class: 'kucuk', type: 'button', 'aria-label': 'Sil', onclick: async () => {
          const r = await istek('/madde', { kisiId: k.id, alan, sil: m.id });
          if (r.ok) { kisiGuncelle(r.v.kisi); ciz(); }
        } }, 'sil')))))
      : null,
    form);
}

function notlarKarti(k) {
  if (!k.notlar.length) return null;
  return el('section', { class: 'kart' },
    el('p', { class: 'kart-baslik', text: 'Notlar' }),
    [...k.notlar].reverse().map((n) => el('article', { class: 'not-satir' },
      el('p', { class: 'not-ust' }, gunYaz(n.zaman.slice(0, 10)), n.bekliyor ? el('span', { class: 'etiket', text: 'ayrıştırılıyor' }) : null),
      el('p', { class: 'not-metin', text: n.metin }))));
}

function kisiEkrani(k) {
  const yazi = el('textarea', { rows: '3', maxlength: '4000', placeholder: `${k.ad} ile ne konuştunuz?`, 'aria-label': 'Not' });
  const notForm = el('form', { class: 'kart n-not' }, yazi,
    el('div', { class: 'not-alt' }, el('p', { class: 'ipucu', text: 'Kaydedince son görüşme bugün olur.' }), mikrofon(yazi)),
    el('button', { class: 'birincil', type: 'submit' }, 'Not ekle'));
  notForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!yazi.value.trim()) return yazi.focus();
    const r = await istek('/not', { kisiId: k.id, metin: yazi.value });
    if (r.ok) { kisiGuncelle(r.v.kisi); D.bekleyen++; ciz(); bildir('Eklendi. Birazdan ayrıştırılır.'); }
  });

  const tel = k.telefon ? k.telefon.replace(/[^\d+]/g, '') : '';
  const wa = tel ? tel.replace(/^\+/, '').replace(/^0/, '90') : '';
  const ritim = k.ritim ?? RITIM[k.yakinlik];
  goster(
    el('header', { class: 'n-ust' }, el('a', { href: '#', text: '‹ Network' }), el('a', { href: '#duzen/' + k.id, text: 'Düzenle' })),
    el('section', { class: 'kimlik' },
      el('h1', { text: k.ad }),
      el('p', { text: [k.unvan, k.sirket, k.sektor].filter(Boolean).join(' · ') || null }),
      el('p', { class: 'ipucu', text: [YAKINLIK[k.yakinlik], k.sonTemas ? 'son görüşme ' + gunYaz(k.sonTemas) : 'görüşme kaydı yok', ritim ? `${ritim} günde bir` : null].filter(Boolean).join(' · ') }),
      k.nerede ? el('p', { class: 'ipucu', text: 'Tanışma: ' + k.nerede }) : null,
      el('div', { class: 'eylemler' },
        tel ? el('a', { class: 'eylem', href: 'tel:' + tel, text: 'Ara' }) : null,
        wa ? el('a', { class: 'eylem', href: 'https://wa.me/' + wa, target: '_blank', rel: 'noopener noreferrer', text: 'WhatsApp' }) : null,
        el('button', { class: 'eylem', type: 'button', onclick: async () => {
          const r = await istek('/temas', { kisiId: k.id });
          if (r.ok) { kisiGuncelle(r.v.kisi); await yenile(); bildir('Son görüşme bugün.'); }
        } }, 'Bugün görüştük'))),
    sorulacakKarti(k),
    ALANLAR.map(([a, b]) => alanKarti(k, a, b)),
    notForm,
    notlarKarti(k));
}

/* ======================= ekle / düzenle ======================= */

function duzenEkrani(k) {
  const v = k || { ad: '', sirket: '', unvan: '', sektor: '', telefon: '', eposta: '', nerede: '', yakinlik: 'yeni', ritim: null, dogum: null };
  const alan = (ad, etiket, ozellik = {}) => {
    const i = el('input', { id: 'f-' + ad, name: ad, value: v[ad] ?? '', ...ozellik });
    return [el('label', { for: 'f-' + ad, text: etiket }), i];
  };
  const yakinlik = el('select', { id: 'f-yakinlik', name: 'yakinlik' },
    Object.entries(YAKINLIK).map(([d, t]) => el('option', { value: d, text: t, selected: v.yakinlik === d })));
  const dogum = v.dogum ? v.dogum.split('-') : ['', ''];
  const hata = el('p', { class: 'hata', role: 'alert' });
  const form = el('form', { class: 'kart duzen-form' },
    alan('ad', 'Ad soyad', { required: true, maxlength: '120', autocomplete: 'off' }),
    alan('sirket', 'Şirket', { maxlength: '120' }),
    alan('unvan', 'Unvan', { maxlength: '120' }),
    alan('sektor', 'Sektör', { maxlength: '80' }),
    alan('telefon', 'Telefon', { type: 'tel', maxlength: '40' }),
    alan('eposta', 'E-posta', { type: 'email', maxlength: '120' }),
    alan('nerede', 'Nerede, nasıl tanıştınız?', { maxlength: '300' }),
    el('label', { for: 'f-yakinlik', text: 'Yakınlık' }), yakinlik,
    alan('ritim', 'Kaç günde bir aranmalı? (boş: ' + RITIM[v.yakinlik] + ', 0: hatırlatma yok)', { type: 'number', min: '0', max: '730', inputmode: 'numeric', value: v.ritim ?? '' }),
    el('label', { text: 'Doğum günü (gün / ay)' }),
    el('div', { class: 'dogum' },
      el('input', { name: 'dgun', type: 'number', min: '1', max: '31', inputmode: 'numeric', placeholder: 'Gün', 'aria-label': 'Gün', value: dogum[1] ? Number(dogum[1]) : '' }),
      el('input', { name: 'day', type: 'number', min: '1', max: '12', inputmode: 'numeric', placeholder: 'Ay', 'aria-label': 'Ay', value: dogum[0] ? Number(dogum[0]) : '' })),
    hata,
    el('button', { class: 'birincil', type: 'submit' }, k ? 'Kaydet' : 'Kişiyi ekle'),
    k ? el('button', { class: 'ikincil tehlike', type: 'button', onclick: async () => {
      if (!confirm(`${k.ad} ve bütün notları silinsin mi? Geri alınamaz.`)) return;
      const r = await istek('/sil', { id: k.id });
      if (r.ok) { await yenile(); git('#'); bildir('Silindi.'); }
    } }, 'Kişiyi sil') : null);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const g = Number(f.get('dgun')), a = Number(f.get('day'));
    const govde = {
      id: k ? k.id : undefined,
      ad: f.get('ad'), sirket: f.get('sirket'), unvan: f.get('unvan'), sektor: f.get('sektor'),
      telefon: f.get('telefon'), eposta: f.get('eposta'), nerede: f.get('nerede'), yakinlik: f.get('yakinlik'),
      ritim: f.get('ritim') === '' ? null : Number(f.get('ritim')),
      dogum: g && a ? `${String(a).padStart(2, '0')}-${String(g).padStart(2, '0')}` : null
    };
    const r = await istek('/kisi', govde);
    if (!r.ok) {
      hata.textContent = { ad: 'Ad gerekli.', ritim: 'Gün sayısı 0 ile 730 arasında olmalı.', dogum: 'Doğum günü geçersiz.' }[r.v.sebep] || 'Kaydedilemedi.';
      return;
    }
    kisiGuncelle(r.v.kisi);
    await yenile();
    git('#k/' + r.v.kisi.id);
  });
  goster(
    el('header', { class: 'n-ust' }, el('a', { href: k ? '#k/' + k.id : '#', text: '‹ Geri' })),
    el('h1', { class: 'duzen-baslik', text: k ? k.ad : 'Yeni kişi' }),
    form);
}

/* ======================= yönlendirme ======================= */

function ciz() {
  if (!D) return;
  kok.setAttribute('aria-busy', 'false');
  const h = location.hash.slice(1);
  if (h === 'yeni') return duzenEkrani(null);
  const m = /^(k|duzen)\/(.+)$/.exec(h);
  const k = m && kisiBul(m[2]);
  if (m && k) return m[1] === 'k' ? kisiEkrani(k) : duzenEkrani(k);
  anaEkran();
}

window.addEventListener('hashchange', () => { ciz(); window.scrollTo(0, 0); });

async function yenile() {
  const r = await istek('/durum');
  if (r.ok) { D = r.v; ciz(); }
  return r;
}

/* ======================= giriş ve durum ======================= */

function girisGoster(mesajMetni) {
  const kullanici = el('input', { type: 'text', name: 'kullanici', autocomplete: 'username', value: 'deepcore', readonly: true, tabindex: '-1', class: 'gorunmez', 'aria-hidden': 'true' });
  const sifre = el('input', { type: 'password', name: 'sifre', autocomplete: 'current-password', required: true, enterkeyhint: 'go', 'aria-label': 'Şifre', placeholder: 'Şifre' });
  const hata = el('p', { class: 'hata', role: 'alert' });
  const dugme = el('button', { class: 'birincil', type: 'submit' }, 'Giriş');
  const form = el('form', { autocomplete: 'on' },
    el('h1', { text: 'Network' }),
    el('p', { text: mesajMetni || 'DeepCore şifrenle gir. Bu cihaz 6 ay hatırlar.' }),
    kullanici, sifre, hata, dugme);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!sifre.value) return sifre.focus();
    dugme.disabled = true;
    hata.textContent = '';
    const r = await istek('/api/plan/giris', { sifre: sifre.value });
    dugme.disabled = false;
    if (r.ok) { sifre.value = ''; return baslat(); }
    if (r.durum === 429) hata.textContent = `Çok fazla yanlış deneme. ${r.v.dakika || 15} dakika sonra tekrar dene.`;
    else if (r.durum === 401) hata.textContent = 'Şifre yanlış.';
    else if (r.durum === 503) hata.textContent = 'Giriş sunucuda henüz kurulmadı.';
    else hata.textContent = 'Bağlantı kurulamadı. Tekrar dene.';
    sifre.select();
  });
  D = null;
  kok.setAttribute('aria-busy', 'false');
  goster(el('section', { class: 'giris' }, form));
  sifre.focus();
}

function durumEkrani(baslik, aciklama) {
  kok.setAttribute('aria-busy', 'false');
  goster(el('section', { class: 'giris' },
    el('div', { class: 'durum-ekrani' }, el('h1', { text: baslik }), el('p', { text: aciklama }),
      el('button', { class: 'birincil', type: 'button', onclick: baslat }, 'Tekrar dene'))));
}

async function baslat() {
  kok.setAttribute('aria-busy', 'true');
  const r = await yenile();
  if (r.ok || r.durum === 401) return;
  if (r.durum === 503 && r.v.sebep === 'kurulmadi') return durumEkrani('Kurulmadı', 'Sunucuda PLAN_SIFRE tanımlı değil. Network DeepCore girişini kullanır.');
  return durumEkrani('Bağlanılamadı', 'İnternet bağlantını kontrol et.');
}

// Bilgisayar notu ayrıştırınca ekran kendiliğinden tazelensin (yalnız ana ekranda ve yazı yokken).
setInterval(() => {
  if (D && D.bekleyen && document.visibilityState === 'visible' && !location.hash.startsWith('#duzen') && !location.hash.startsWith('#yeni')
    && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) yenile();
}, 20_000);

baslat();
