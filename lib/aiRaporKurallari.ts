/** Yapay zekâ yorumlarının panellerde gösterilme kuralları: metin DOĞRU oyuna ve DOĞRU çocuğa ait ve tam olmalı. */
import { DEFAULT_MAARIF, getMaarif } from '../constants/maarifMap';
import { splitAnalysis } from './aiAudience';
import { getMaarifInfo } from './maarifInfo';

interface YorumluSkor {
    yapay_zeka_yorumu?: string | null;
    onay_durumu?: string | null;
}

const onayli = (s: YorumluSkor | undefined): string | null =>
    s && s.onay_durumu === 'onaylandi' && s.yapay_zeka_yorumu ? s.yapay_zeka_yorumu : null;

/** Oyun seçiliyse YALNIZ o oyunun onaylı yorumu; seçim yoksa en yeni onaylı yorum. */
export function gosterilecekYorum(skorlar: YorumluSkor[], secili: number | null): string | null {
    return onayli(secili !== null ? skorlar[secili] : skorlar.find((s) => onayli(s) !== null));
}

/**
 * Çocuğun adıyla kayıt bulunamayınca e-postadaki kayıtlara düşmek yalnız hesapta TEK çocuk varsa güvenlidir.
 * profilSayisi: child_profiles satır sayısı; tablo yoksa 0, okunamadıysa null.
 */
export function epostaYedegiGuvenli(profilSayisi: number | null, satirlar: { ogrenci_adi?: string | null }[]): boolean {
    if (profilSayisi === null || profilSayisi > 1) return false;
    const adlar = new Set(satirlar.map((s) => (s.ogrenci_adi ?? '').trim().toLocaleLowerCase('tr-TR')));
    return adlar.size <= 1;
}

/**
 * Rapor istemine giren oyun adı ve Maarif karşılığı. Kod ve metin platformun kaydından gelir, modele tahmin ettirilmez.
 * Kaydı olmayan oyunda Maarif alanı hiç gönderilmez (varsayılan MAB.2 iddiası yapılmaz).
 */
export function istemOyunBilgisi(oyunTuru: string): { oyun_adi: string; alan?: string; maarif_kodu?: string; ogrenme_ciktisi?: string } {
    const kayit = getMaarif(oyunTuru);
    if (kayit.displayName === oyunTuru && kayit.ciktiAciklama === DEFAULT_MAARIF.ciktiAciklama) {
        return { oyun_adi: oyunTuru };
    }
    const bilgi = getMaarifInfo(oyunTuru);
    if (bilgi.ek) return { oyun_adi: kayit.displayName, alan: bilgi.alan };
    return {
        oyun_adi: kayit.displayName,
        alan: bilgi.alan,
        ...(bilgi.code ? { maarif_kodu: bilgi.code } : {}),
        ogrenme_ciktisi: bilgi.text,
    };
}

/** Kümülatif rapor iki bölümü ve imzayı taşımıyorsa yarım/bozuktur: kaydedilmez ve gösterilmez. */
export function raporTam(metin: string | null | undefined): boolean {
    const p = splitAnalysis(metin);
    return p.marked && !!p.academic && !!p.parent && /ChildhoodTech Ekibi/i.test(p.parent);
}


/**
 * Elimizde yalnız oyun adı, doğruluk, hata ve süre var; çocuğun duygusu/isteği/tercihi ölçülmüyor.
 * Hem veli raporu hem öğretmen özeti isteminde bulunur (testle korunur).
 */
export const GOZLEM_KURALI =
    'GÖZLEM KURALI: Çocuğun duygusunu, isteğini, keyfini ya da tercihini veriden ÇIKARMA ("keyif aldı", "sevdi", "hoşlanıyor", "ilgisi var", "isteksiz", "sıkıldı" gibi ifadeler YASAK). ' +
    'Elinde yalnız oyun adı, doğruluk, hata ve süre var; yalnız ne oynadığını ve sonucunu anlat ("... oyununu hatasız tamamladı", "... oyununda 3 hata yaptı").';
