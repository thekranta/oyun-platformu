import { GameData, ReportEngine } from './ReportEngine';

// Supabase, ölçülmeyen sütunları undefined değil null döndürür (services/gameResults.ts `?? null` yazar).
// Gerçek satırlar bu şekildedir; rapor motoru null'ı "ölçülmüş 0" saymamalı.
const row = (over: Partial<GameData> = {}): GameData => ({
    created_at: '2026-09-18T10:00:00.000Z',
    oyun_turu: 'hafiza',
    correct_answers: 8,
    hata_sayisi: 2,
    sure: 60,
    response_time: null,
    visual_attention_score: null,
    ...over,
});

const radar = (games: GameData[]) => ReportEngine.generateParentReport('Deniz', games).radarChartData;
const value = (games: GameData[], category: string) => radar(games).find(d => d.category === category)?.value;

describe('ReportEngine.generateParentReport — ölçülmeyen boyutlar', () => {
    const nullRows = [row(), row(), row(), row()];

    it('ölçülmeyen boyut için sayı üretilmez; yalnız doğruluk kalır', () => {
        // 4 oyun × (8 doğru, 2 hata) → 80
        expect(radar(nullRows).map(d => [d.category, d.value])).toEqual([['errorTolerance', 80]]);
    });

    it('doğru sayısı boş ve hamle yoksa 0 doğruluk gösterilmez', () => {
        const report = ReportEngine.generateParentReport('Deniz', [row({ correct_answers: null, hata_sayisi: 1 })]);
        expect(report.radarChartData).toEqual([]);
        expect(report.strengths).toEqual([]);
    });

    it('gerçek ölçümler kullanılır (0 geçerli bir ölçümdür)', () => {
        expect(value([row({ visual_attention_score: 90 }), row({ visual_attention_score: 70 })], 'visualAttention')).toBe(80);
        expect(value([row({ visual_attention_score: 0 })], 'visualAttention')).toBe(0);
        expect(value([row({ response_time: 1000 }), row()], 'responseSpeed')).toBe(80);
    });

    it('düşük değer güçlü yön sayılmaz', () => {
        const { strengths } = ReportEngine.generateParentReport('Deniz', [row({ correct_answers: 2, hata_sayisi: 8 })]);
        expect(strengths).toEqual([]);
    });
});
