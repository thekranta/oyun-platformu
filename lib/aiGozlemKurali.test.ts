import * as fs from 'fs';
import * as path from 'path';
import { GOZLEM_KURALI } from './aiRaporKurallari';
import { buildTeacherSummaryPrompt } from './teacherSummary';

const oku = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

describe('gözlem kuralı (duygu/tercih çıkarımı yasağı)', () => {
    it('kural duygu ve tercih ifadelerini açıkça yasaklar', () => {
        for (const kelime of ['keyif aldı', 'sevdi', 'hoşlanıyor', 'ilgisi var', 'YASAK']) {
            expect(GOZLEM_KURALI).toContain(kelime);
        }
    });

    it('öğretmen özeti istemi kuralı içerir', () => {
        const oyunlar = Array.from({ length: 4 }, (_, i) => ({
            oyun_turu: 'gruplama', created_at: `2026-12-0${i + 1}T10:00:00Z`, hata_sayisi: 1, hamle_sayisi: 7, sure: 18,
        })) as any;
        expect(buildTeacherSummaryPrompt(52, oyunlar)).toContain(GOZLEM_KURALI);
    });

    it('veli raporu istemi kuralı kullanır', () => {
        expect(oku('components', 'VeliDashboard.tsx')).toContain('${GOZLEM_KURALI}');
    });

    it('bekleme animasyonu metinleri TR ve EN dosyalarında var', () => {
        const anahtarlar = ['baslik', 'sure', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'ip1', 'ip2', 'ip3'];
        for (const dil of ['tr', 'en']) {
            const bekle = JSON.parse(oku('locales', `${dil}.json`)).veli?.bekle ?? {};
            for (const a of anahtarlar) expect(typeof bekle[a]).toBe('string');
        }
    });
});
