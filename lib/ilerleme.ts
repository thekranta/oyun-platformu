/**
 * "İlerleme" ve "Birlikte pratik" satırları: yalnız kayıtlı hata sayılarından, kurallarla.
 * Aynı oyun + aynı zorluk en az 3 kez oynanmadıysa hiçbir şey söylenmez.
 */
import { dogrulukYuzdesi, OlculenOyun } from './basari';
import { normalizeOyunTuru } from './normalizeOyunTuru';

export interface IlerlemeGirdi extends OlculenOyun {
    created_at: string;
    zorluk_seviyesi?: number | null;
}

export interface OyunBulgusu<T extends IlerlemeGirdi = IlerlemeGirdi> {
    oyun: string;
    /** Bulgunun dayandığı oynayışlar, eskiden yeniye. */
    kayitlar: T[];
}

const EN_AZ = 3;

export function ilerlemeBul<T extends IlerlemeGirdi>(oyunlar: T[]): { ilerleme: OyunBulgusu<T> | null; pratik: OyunBulgusu<T> | null } {
    const gruplar = new Map<string, T[]>();
    for (const g of oyunlar) {
        if (dogrulukYuzdesi(g) === null) continue;
        const anahtar = `${normalizeOyunTuru(g.oyun_turu)}|${g.zorluk_seviyesi ?? ''}`;
        if (!gruplar.has(anahtar)) gruplar.set(anahtar, []);
        gruplar.get(anahtar)!.push(g);
    }

    let ilerleme: (OyunBulgusu<T> & { puan: number }) | null = null;
    let pratik: (OyunBulgusu<T> & { puan: number }) | null = null;
    for (const liste of gruplar.values()) {
        if (liste.length < EN_AZ) continue;
        const sirali = [...liste].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
        const oyun = normalizeOyunTuru(sirali[0].oyun_turu);
        const ilk = sirali[0].hata_sayisi!;
        const son = sirali[sirali.length - 1].hata_sayisi!;
        // En az 2 hata azalmış ve son oynayış ortadakilerden de kötü değil (tek şanslı tur sayılmasın).
        const kazanc = ilk - son;
        if (kazanc >= 2 && son <= sirali[sirali.length - 2].hata_sayisi! && (!ilerleme || kazanc > ilerleme.puan)) {
            ilerleme = { oyun, kayitlar: sirali, puan: kazanc };
        }
        // Son 3 oynayışın en az 2'sinde denemelerin yarısından azı doğru.
        const son3 = sirali.slice(-3);
        const zor = son3.filter((g) => dogrulukYuzdesi(g)! < 50).length;
        if (zor >= 2 && (!pratik || zor > pratik.puan)) pratik = { oyun, kayitlar: son3, puan: zor };
    }
    if (ilerleme && pratik && ilerleme.oyun === pratik.oyun) ilerleme = null;
    return { ilerleme, pratik };
}
