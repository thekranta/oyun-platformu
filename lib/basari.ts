/**
 * Paneller ve raporlar için tek "doğruluk" hesabı: doğru ÷ (doğru + hata).
 * Ölçülemeyen oyunda null döner; çağıran taraf sayı uydurmaz, "veri yok" gösterir.
 */
import { normalizeOyunTuru } from './normalizeOyunTuru';

export interface OlculenOyun {
    oyun_turu: string;
    correct_answers?: number | null;
    hata_sayisi?: number | null;
    hamle_sayisi?: number | null;
}

/**
 * Yüzde gösterilmeyen oyunlar: hata saymayan serbest/yaratıcı/hikâye oyunları ile hamle-hata anlamı
 * "deneme başına doğru/yanlış" olmayanlar. Yeni bir hatasız oyun eklenirse basari.test.ts uyarır.
 */
export const DOGRULUK_DISI = [
    'adalet-hikayesi', 'adim-adim', 'aile-sepeti', 'boyama-kitabi', 'cizimi-canlandir', 'cizim-sayfalari',
    'damga-sanati', 'kum-boyasi', 'mandala', 'minik-muze', 'nokta-boyama', 'rakam-yazma', 'renk-atolyesi',
    'sevgi-hikayesi', 'simetri-cizim', 'yaratici-cizim', 'yarisini-tamamla', 'yuz-yap',
    'kodlama-oyunu', 'mutfak-dedektifi', 'renkli-baglantalar', 'gruplama', 'siralama', 'sihirli-siseler', 'en-sayalim',
];

/** 10 soruluk, yanlışta aynı soruda kalan ve doğru sayısını ayrıca kaydetmeyen oyunlar. */
const ON_SORULUK = ['onluk-cerceve', 'sayi-komsulari', 'tarti-dengesi'];

const uyar = (ad: string, liste: string[]) => liste.some((k) => ad === k || ad.startsWith(k + '-'));

/** 0-100 ya da ölçülemiyorsa null. */
export function dogrulukYuzdesi(g: OlculenOyun): number | null {
    const ad = normalizeOyunTuru(g.oyun_turu);
    if (uyar(ad, DOGRULUK_DISI)) return null;
    const hata = g.hata_sayisi;
    if (hata === null || hata === undefined || hata < 0) return null;

    let dogru = g.correct_answers ?? null;
    if (dogru === null) {
        if (uyar(ad, ON_SORULUK)) dogru = 10;
        // Diğerlerinde hamle = deneme sayısı.
        else if (g.hamle_sayisi && g.hamle_sayisi >= hata) dogru = g.hamle_sayisi - hata;
    }
    if (dogru === null || dogru + hata <= 0) return null;
    return Math.round((dogru / (dogru + hata)) * 100);
}

/** Ölçülebilen oyunların ortalaması; hiçbiri ölçülemiyorsa null. */
export function ortalamaDogruluk(oyunlar: OlculenOyun[]): number | null {
    const d = oyunlar.map(dogrulukYuzdesi).filter((v): v is number => v !== null);
    return d.length ? Math.round(d.reduce((a, b) => a + b, 0) / d.length) : null;
}
