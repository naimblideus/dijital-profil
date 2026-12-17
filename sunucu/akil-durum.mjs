/* Sunucudaki akıl işçisinin durumu (sunucu/akil-isci.mjs yazar, plan ve network sırası okur).
   Ayrı dosya: plan.mjs ↔ hatirlatici.mjs döngüsel içe aktarmaya girmesin diye. */

export const akilIsci = { acik: false, saglikli: true };

/** Sıra sunucuda mı işleniyor? Öyleyse bilgisayar sırayı ona bırakır; sunucunun girişi düşerse bilgisayar devralır. */
export const akilSunucuda = () => akilIsci.acik && akilIsci.saglikli;
