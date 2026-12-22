/* Sunucudaki akıl işçisinin durumu (sunucu/akil-isci.mjs yazar, plan ve network sırası okur).
   Ayrı dosya: plan.mjs ↔ hatirlatici.mjs döngüsel içe aktarmaya girmesin diye. */

export const akilIsci = { acik: false, saglikli: true, hata: null, anahtar: null };

/** Sıra sunucuda mı işleniyor? Öyleyse bilgisayar sırayı ona bırakır; sunucunun girişi düşerse bilgisayar devralır. */
export const akilSunucuda = () => akilIsci.acik && akilIsci.saglikli;

/** Uzaktan teşhis için (yalnız yetkili görür): işçi açık mı, sağlıklı mı, Claude'un son hatası ne. */
export const akilOzeti = () => ({ acik: akilIsci.acik, saglikli: akilIsci.saglikli, hata: akilIsci.hata, anahtar: akilIsci.anahtar });
