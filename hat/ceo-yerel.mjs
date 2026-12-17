/* CEO ekranının bilgisayar tarafı: bu bilgisayarda olup bitenin sayıları → naim.nextusservis.com/ceo.
   YALNIZ OKUR, yalnız sayı ve ad gönderir; konuşma, istem, dosya içeriği, komut gitmez.

     Claude Code   ~/.claude/projects/**.jsonl → son 30 gün, gün/model/proje başına token ve mesaj.
                   Aynı yanıt birden çok satıra yazılır (her içerik parçası): mesaj kimliği + istek kimliğiyle
                   bir kez sayılır. Dosyalar yalnız sona eklenir: her turda yalnız yeni baytlar okunur.
     Masaüstü      Claude uygulamasının oturum kayıtları → çalışan/bekleyen/PR/okunmadı sayısı (oturum-durumu.mjs)
                   + cevabını bekleyen oturumların başlığı (plana da giden liste).
     Hatlar        Windows Görev Zamanlayıcı'da adı Nextus ya da Claude ile başlayan görevler: durum, son çalışma, çıkış kodu.

   Plan Aklı (hat/plan-akil.mjs) birkaç dakikada bir ceoGonder'i çağırır. Elle:
     node hat/ceo-yerel.mjs            topla ve göster (göndermez)
     node hat/ceo-yerel.mjs --gonder   topla ve gönder (PLAN_ANAHTAR) */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { oturumSayilari, oturumlariTopla } from './oturum-durumu.mjs';

const GUN_MS = 86400e3;
const PENCERE_GUN = 30;
const PARCA = 8 << 20;
const KULLANIM = Buffer.from('"usage"');
const ISTANBUL_MS = 3 * 3600e3;               // Türkiye 2016'dan beri sabit UTC+3

/** Zaman damgası → İstanbul günü (YYYY-AA-GG). */
export const istanbulGunu = (t) => new Date(t + ISTANBUL_MS).toISOString().slice(0, 10);

/** "claude-opus-5-5" → "Opus 5.5"; tanınmayan ad olduğu gibi. */
export function modelAdi(m) {
  const s = String(m || '');
  let x = s.match(/^claude-([a-z]+)-(\d+)-(\d{1,2})(?:-\d{8})?$/);
  if (x) return x[1][0].toUpperCase() + x[1].slice(1) + ' ' + x[2] + '.' + x[3];
  x = s.match(/^claude-([a-z]+)-(\d+)(?:-\d{8})?$/);
  if (x) return x[1][0].toUpperCase() + x[1].slice(1) + ' ' + x[2];
  x = s.match(/^claude-(\d+)-(\d+)-([a-z]+)/);
  if (x) return x[3][0].toUpperCase() + x[3].slice(1) + ' ' + x[1] + '.' + x[2];
  return s.slice(0, 60);
}

/** Proje klasörünün adı ("C--Projeler-dijital-profil--claude-worktrees-x") → "dijital-profil". */
export function projeEtiketi(klasor, ev = os.homedir()) {
  let s = String(klasor).replace(/--claude-worktrees-.*$/, '').replace(/-+$/, '');
  if (/-Temp-claude-|AppData-Local-Temp|scratch-workspaces/i.test(s)) return 'geçici (scratch)';
  const evAdi = ev.replace(/[:\\/ .]/g, '-');
  if (s === evAdi) return '~';
  if (s.startsWith(evAdi + '-')) s = '~/' + s.slice(evAdi.length + 1);
  else s = s.replace(/^[A-Za-z]--/, '').replace(/^Projeler-/, '');
  return s.slice(0, 80) || '?';
}

/* ======================= Claude Code kullanımı ======================= */

const dosyalar = new Map();      // yol → { ofset, artik: Buffer, idler: Set, kova: Map(gun|model → sayılar), son, proje, oturum }

function* jsonlDosyalari(kok, derinlik = 0) {
  let ogeler;
  try { ogeler = fs.readdirSync(kok, { withFileTypes: true }); } catch { return; }
  for (const o of ogeler) {
    const yol = path.join(kok, o.name);
    if (o.isDirectory() && derinlik < 4) yield* jsonlDosyalari(yol, derinlik + 1);
    else if (o.isFile() && o.name.endsWith('.jsonl')) yield yol;
  }
}

function satirIsle(metin, k, sinir) {
  let o;
  try { o = JSON.parse(metin); } catch { return; }
  if (!o || o.type !== 'assistant' || !o.message || !o.message.usage) return;
  const m = o.message;
  if (!m.model || m.model === '<synthetic>') return;
  const t = Date.parse(o.timestamp);
  if (!Number.isFinite(t) || t < sinir) return;
  const kimlik = (m.id || '') + ':' + (o.requestId || '');
  if (kimlik !== ':') {
    if (k.idler.has(kimlik)) return;
    k.idler.add(kimlik);
  }
  const u = m.usage;
  const anahtar = istanbulGunu(t) + '|' + m.model;
  const x = k.kova.get(anahtar) || { giris: 0, cikis: 0, yazma: 0, okuma: 0, mesaj: 0 };
  x.giris += u.input_tokens || 0;
  x.cikis += u.output_tokens || 0;
  x.yazma += u.cache_creation_input_tokens || 0;
  x.okuma += u.cache_read_input_tokens || 0;
  x.mesaj++;
  k.kova.set(anahtar, x);
  if (t > k.son) k.son = t;
}

/** Dosyanın yeni baytlarını okur; yarım kalan son satır bir sonraki tura saklanır. */
function dosyaIsle(yol, k, boyut, sinir) {
  const fd = fs.openSync(yol, 'r');
  try {
    const tampon = Buffer.allocUnsafe(PARCA);
    let konum = k.ofset;
    let artik = k.artik;
    while (konum < boyut) {
      const n = fs.readSync(fd, tampon, 0, Math.min(PARCA, boyut - konum), konum);
      if (n <= 0) break;
      konum += n;
      const parca = artik.length ? Buffer.concat([artik, tampon.subarray(0, n)]) : tampon.subarray(0, n);
      let bas = 0;
      let kullanim = parca.indexOf(KULLANIM, 0);
      for (;;) {
        const son = parca.indexOf(10, bas);
        if (son < 0) break;
        if (kullanim >= 0 && kullanim < bas) kullanim = parca.indexOf(KULLANIM, bas);
        if (kullanim >= 0 && kullanim < son) satirIsle(parca.toString('utf8', bas, son), k, sinir);
        bas = son + 1;
        if (kullanim < 0) break;                       // bu parçada kullanım satırı kalmadı
      }
      if (kullanim < 0) {
        const sonSatir = parca.lastIndexOf(10);
        bas = sonSatir >= 0 ? Math.max(bas, sonSatir + 1) : bas;
      }
      artik = Buffer.from(parca.subarray(bas));
    }
    k.ofset = konum;
    k.artik = artik;
  } finally {
    fs.closeSync(fd);
  }
}

/** Son 30 günün Claude Code kullanımı: gün, model, proje başına. */
export function claudeKullanimi({ kok = path.join(os.homedir(), '.claude', 'projects'), simdi = Date.now(), ev = os.homedir() } = {}) {
  const sinir = simdi - PENCERE_GUN * GUN_MS;
  const ilkGun = istanbulGunu(sinir + GUN_MS);
  const canli = new Set();
  let projeKlasorleri = [];
  try { projeKlasorleri = fs.readdirSync(kok, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { /* yok */ }
  for (const pk of projeKlasorleri) {
    const proje = projeEtiketi(pk, ev);
    for (const yol of jsonlDosyalari(path.join(kok, pk))) {
      let st;
      try { st = fs.statSync(yol); } catch { continue; }
      if (st.mtimeMs < sinir) continue;
      canli.add(yol);
      const goreli = path.relative(path.join(kok, pk), yol).split(path.sep);
      let k = dosyalar.get(yol);
      if (!k || st.size < k.ofset) {
        k = { ofset: 0, artik: Buffer.alloc(0), idler: new Set(), kova: new Map(), son: 0, proje, oturum: goreli[0].replace(/\.jsonl$/, '') };
        dosyalar.set(yol, k);
      }
      if (st.size > k.ofset) {
        try { dosyaIsle(yol, k, st.size, sinir); } catch { /* kilitli ya da silindi: sonraki tur */ }
      }
    }
  }
  for (const y of dosyalar.keys()) if (!canli.has(y)) dosyalar.delete(y);

  const gunler = new Map();
  const modeller = new Map();
  const projeler = new Map();
  const ekle = (hedef, x) => { hedef.giris += x.giris; hedef.cikis += x.cikis; hedef.yazma += x.yazma; hedef.okuma += x.okuma; hedef.mesaj += x.mesaj; };
  const bos = () => ({ giris: 0, cikis: 0, yazma: 0, okuma: 0, mesaj: 0 });
  for (const k of dosyalar.values()) {
    for (const [anahtar, x] of k.kova) {
      const [gun, model] = anahtar.split('|');
      if (gun < ilkGun) continue;
      const g = gunler.get(gun) || { gun, ...bos(), oturumlar: new Set() };
      ekle(g, x); g.oturumlar.add(k.proje + '/' + k.oturum); gunler.set(gun, g);
      const ad = modelAdi(model);
      const m = modeller.get(ad) || { model: ad, ...bos() };
      ekle(m, x); modeller.set(ad, m);
      const p = projeler.get(k.proje) || { ad: k.proje, ...bos(), oturumlar: new Set(), son: 0 };
      ekle(p, x); p.oturumlar.add(k.oturum); p.son = Math.max(p.son, k.son); projeler.set(k.proje, p);
    }
  }
  return {
    gunler: [...gunler.values()].sort((a, b) => a.gun.localeCompare(b.gun)).map(({ oturumlar, ...g }) => ({ ...g, oturum: oturumlar.size })),
    modeller: [...modeller.values()].sort((a, b) => b.cikis - a.cikis),
    projeler: [...projeler.values()].sort((a, b) => b.cikis - a.cikis).slice(0, 30)
      .map(({ oturumlar, son, ...p }) => ({ ...p, oturum: oturumlar.size, son: son ? new Date(son).toISOString() : null }))
  };
}

/* ======================= Windows hatları ======================= */

const HAT_BETIGI = `
$ErrorActionPreference = 'SilentlyContinue'
$l = @(Get-ScheduledTask | Where-Object { $_.TaskName -match '^(Nextus|Claude)' } | ForEach-Object {
  $i = Get-ScheduledTaskInfo -TaskName $_.TaskName -TaskPath $_.TaskPath
  [pscustomobject]@{
    ad = $_.TaskName
    durum = [string]$_.State
    son = $(if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $i.LastRunTime.ToUniversalTime().ToString('o') } else { $null })
    sonuc = [int64]$i.LastTaskResult
    sonraki = $(if ($i.NextRunTime -and $i.NextRunTime.Year -gt 2000) { $i.NextRunTime.ToUniversalTime().ToString('o') } else { $null })
  }
})
ConvertTo-Json -InputObject $l -Compress`;

const DURUM = { Running: 'calisiyor', Ready: 'hazir', Queued: 'hazir', Disabled: 'kapali' };

/** Görev Zamanlayıcı'daki Nextus/Claude görevleri. Windows dışında ya da hata olursa boş liste. */
export function hatlariOku() {
  if (process.platform !== 'win32') return [];
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', HAT_BETIGI],
    { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  if (r.status !== 0 || !r.stdout) return [];
  let v;
  try { v = JSON.parse(r.stdout.trim() || '[]'); } catch { return []; }
  return (Array.isArray(v) ? v : [v]).filter((h) => h && h.ad).map((h) => ({
    ad: String(h.ad).slice(0, 80),
    durum: DURUM[h.durum] || 'bilinmiyor',
    son: h.son || null,
    sonuc: Number.isSafeInteger(h.sonuc) ? h.sonuc : null,
    sonraki: h.sonraki || null
  })).sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
}

/* ======================= topla, gönder ======================= */

export function ceoYerelTopla(simdi = Date.now()) {
  let oturum = { toplam: 0, calisiyor: 0, bekliyor: 0, pr: 0, okunmadi: 0 };
  let bekleyenler = [];
  try { oturum = oturumSayilari(simdi); } catch { /* biçim değişti */ }
  try { bekleyenler = oturumlariTopla(simdi).filter((o) => o.durum === 'bekliyor').slice(0, 12).map(({ baslik, durum }) => ({ baslik, durum })); } catch { /* yok */ }
  return {
    makine: os.hostname().slice(0, 60),
    claude: { ...claudeKullanimi({ simdi }), oturum, bekleyenler },
    hatlar: hatlariOku()
  };
}

export async function ceoGonder(anahtar, adres = (process.env.PLAN_ADRES || 'https://naim.nextusservis.com').replace(/\/+$/, '')) {
  const v = ceoYerelTopla();
  const y = await fetch(adres + '/api/ceo/yerel', {
    method: 'POST', headers: { Authorization: 'Bearer ' + anahtar, 'Content-Type': 'application/json' },
    body: JSON.stringify(v), signal: AbortSignal.timeout(30_000)
  });
  if (!y.ok) throw new Error('ceo ' + y.status);
  return v;
}

/* ======================= elle ======================= */

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bas = Date.now();
  if (process.argv.includes('--gonder')) {
    const dosya = process.env.PLAN_ANAHTAR_DOSYA || path.join(os.homedir(), 'Desktop', 'Gizli - Şifreler ve Anahtarlar', 'Plan-canli-ortam.env');
    const k = process.env.PLAN_ANAHTAR
      || (fs.readFileSync(dosya, 'utf8').split(/\r?\n/).find((s) => s.startsWith('PLAN_ANAHTAR=')) || '').slice('PLAN_ANAHTAR='.length).trim();
    const v = await ceoGonder(k);
    console.log('gönderildi ·', v.claude.gunler.length, 'gün ·', v.hatlar.length, 'hat ·', Date.now() - bas, 'ms');
  } else {
    const v = ceoYerelTopla();
    const bin = (n) => (n / 1000).toFixed(0) + 'K';
    console.log('süre', Date.now() - bas, 'ms ·', dosyalar.size, 'dosya');
    for (const g of v.claude.gunler.slice(-7)) console.log(g.gun, 'çıktı', bin(g.cikis), 'mesaj', g.mesaj, 'oturum', g.oturum);
    for (const m of v.claude.modeller) console.log(m.model.padEnd(14), 'çıktı', bin(m.cikis), 'mesaj', m.mesaj);
    for (const p of v.claude.projeler.slice(0, 8)) console.log(p.ad.padEnd(28), 'çıktı', bin(p.cikis), 'oturum', p.oturum);
    console.log('oturum', JSON.stringify(v.claude.oturum));
    for (const h of v.hatlar) console.log(h.durum.padEnd(10), String(h.sonuc).padEnd(8), h.ad);
  }
}
