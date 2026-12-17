import fs from 'fs';
import path from 'path';
import { DOGRULUK_DISI, dogrulukYuzdesi, ortalamaDogruluk } from './basari';
import { ilerlemeBul } from './ilerleme';

const g = (oyun_turu: string, over: object = {}) => ({ oyun_turu, ...over });

describe('dogrulukYuzdesi', () => {
    it('tur sayısından bağımsızdır: hatasız 8 tur %100, çok hatalı %35', () => {
        expect(dogrulukYuzdesi(g('agir-hafif', { correct_answers: 8, hata_sayisi: 0 }))).toBe(100);
        expect(dogrulukYuzdesi(g('agir-hafif', { correct_answers: 8, hata_sayisi: 15 }))).toBe(35);
    });
    it('doğru sayısı yoksa hamleden hesaplar, o da yoksa null', () => {
        expect(dogrulukYuzdesi(g('akilli-cikarma', { hamle_sayisi: 12, hata_sayisi: 3 }))).toBe(75);
        expect(dogrulukYuzdesi(g('akilli-cikarma', { hata_sayisi: 0 }))).toBeNull();
        expect(dogrulukYuzdesi(g('tarti-dengesi', { hamle_sayisi: 10, hata_sayisi: 10 }))).toBe(50);
    });
    it('serbest oyunlar sahte %100 üretmez', () => {
        expect(dogrulukYuzdesi(g('boyama-kitabi', { hamle_sayisi: 40, hata_sayisi: 0 }))).toBeNull();
        expect(dogrulukYuzdesi(g('rakam-yazma-2', { hamle_sayisi: 5, hata_sayisi: 0 }))).toBeNull();
        expect(ortalamaDogruluk([g('mandala', { hata_sayisi: 0 })])).toBeNull();
    });
    it('hatayı sabit 0 gönderen her oyun dışlama listesindedir', () => {
        const dir = path.join(__dirname, '..', 'components');
        for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.tsx'))) {
            const src = fs.readFileSync(path.join(dir, f), 'utf8');
            for (const m of src.matchAll(/onGameEnd(?:\?\.)?\(\s*'([^']+)',\s*[^,]+,\s*[^,]+,\s*0\s*,/g)) {
                expect([f, DOGRULUK_DISI.includes(m[1])]).toEqual([f, true]);
            }
        }
    });
});

describe('ilerlemeBul', () => {
    const k = (gun: number, hata: number) => ({ oyun_turu: 'hafiza', created_at: `2026-12-0${gun}T10:00:00Z`, hamle_sayisi: hata + 4, hata_sayisi: hata, zorluk_seviyesi: 1 });
    it('üç oynayıştan azsa bir şey söylemez', () => {
        expect(ilerlemeBul([k(1, 9), k(2, 1)])).toEqual({ ilerleme: null, pratik: null });
    });
    it('hata azaldıysa ilerleme, sık yanlışsa pratik döner', () => {
        expect(ilerlemeBul([k(1, 5), k(2, 3), k(3, 2)]).ilerleme?.oyun).toBe('hafiza');
        expect(ilerlemeBul([k(1, 6), k(2, 7), k(3, 8)]).pratik?.oyun).toBe('hafiza');
    });
});
