import { epostaYedegiGuvenli, gosterilecekYorum, istemOyunBilgisi, raporTam } from './aiRaporKurallari';

const tam = 'Akademik.\n\n---\n\n## BÖLÜM 2: VELİ BİLGİLENDİRME NOTU\n\nDeğerli Velimiz,\nNot.\n\nSaygılarımızla,\nChildhoodTech Ekibi';

describe('aiRaporKurallari', () => {
    it('seçili oyunun yorumu yoksa başka oyunun yorumu gösterilmez', () => {
        const skorlar = [
            { yapay_zeka_yorumu: 'beklemede', onay_durumu: 'beklemede' },
            { yapay_zeka_yorumu: 'onaylı', onay_durumu: 'onaylandi' },
        ];
        expect(gosterilecekYorum(skorlar, 0)).toBeNull();
        expect(gosterilecekYorum(skorlar, 1)).toBe('onaylı');
        expect(gosterilecekYorum(skorlar, null)).toBe('onaylı');
    });

    it('birden çok çocuklu hesapta e-posta yedeği kullanılmaz', () => {
        expect(epostaYedegiGuvenli(2, [{ ogrenci_adi: 'Ada' }])).toBe(false);
        expect(epostaYedegiGuvenli(null, [{ ogrenci_adi: 'Ada' }])).toBe(false);
        expect(epostaYedegiGuvenli(1, [{ ogrenci_adi: 'Ada' }, { ogrenci_adi: 'Can' }])).toBe(false);
        expect(epostaYedegiGuvenli(1, [{ ogrenci_adi: 'Ada' }, { ogrenci_adi: 'ada ' }])).toBe(true);
    });

    it('isteme giren Maarif kodu platform kaydından gelir, bilinmeyen oyuna kod verilmez', () => {
        expect(istemOyunBilgisi('diziyi-tamamla')).toMatchObject({ oyun_adi: 'Diziyi Tamamla', maarif_kodu: 'MAB.4' });
        expect(istemOyunBilgisi('yapboz').maarif_kodu).toBe('MAB.2');
        expect(istemOyunBilgisi('boyle-bir-oyun-yok')).toEqual({ oyun_adi: 'boyle-bir-oyun-yok' });
        expect(istemOyunBilgisi('hafiza-3')).not.toHaveProperty('maarif_kodu');
    });

    it('yarım rapor tam sayılmaz', () => {
        expect(raporTam(tam)).toBe(true);
        expect(raporTam(tam.replace('ChildhoodTech Ekibi', 'Chi'))).toBe(false);
        expect(raporTam('Yalnız akademik metin')).toBe(false);
    });
});
