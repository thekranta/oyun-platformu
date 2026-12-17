import { aiMetniSatirlari } from './aiMetin';

describe('aiMetniSatirlari', () => {
    it('başlık, madde ve kalın yazıyı işaret göstermeden çevirir', () => {
        const s = aiMetniSatirlari('### Güçlü Yönler\n- **Dikkatle bakıyor.** Tabloyu inceledi.\n\nSon satır');
        expect(s[0]).toEqual({ tur: 'baslik', parcalar: [{ metin: 'Güçlü Yönler', kalin: false }] });
        expect(s[1]).toEqual({
            tur: 'madde',
            parcalar: [{ metin: 'Dikkatle bakıyor.', kalin: true }, { metin: ' Tabloyu inceledi.', kalin: false }],
        });
        expect(s[2]).toEqual({ tur: 'bos' });
        expect(s[3].tur).toBe('paragraf');
    });

    it('tamamı kalın tek satırı alt başlık yapar; eşleşmeyen yıldızları siler', () => {
        const s = aiMetniSatirlari('**1. Örüntü Oyunları**\nYarım ** kalan');
        expect(s[0].tur).toBe('baslik');
        const son = s[1] as { parcalar: { metin: string }[] };
        expect(son.parcalar.map(p => p.metin).join('')).not.toContain('*');
    });

    it('hiçbir satırda ham ### ya da ** kalmaz', () => {
        const metin = '### A\n- **b** c\n**d**\n## E\n* f';
        const hepsi = aiMetniSatirlari(metin)
            .map(x => (x.tur === 'bos' ? '' : x.parcalar.map(p => p.metin).join('')))
            .join('\n');
        expect(hepsi).not.toMatch(/#|\*\*/);
    });

    it('boş girdide boş liste döner', () => {
        expect(aiMetniSatirlari(null)).toEqual([]);
        expect(aiMetniSatirlari('')).toEqual([]);
    });
});
