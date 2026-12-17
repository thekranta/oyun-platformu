/** Yapay zekâ metnindeki hafif Markdown işaretlerini ekranda gösterilecek satırlara çevirir. */
export type AiParca = { metin: string; kalin: boolean };
export type AiSatir =
    | { tur: 'bos' }
    | { tur: 'baslik' | 'madde' | 'paragraf'; parcalar: AiParca[] };

function kalinParcala(satir: string): AiParca[] {
    const out: AiParca[] = [];
    const re = /\*\*([^*]+)\*\*/g;
    let son = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(satir))) {
        if (m.index > son) out.push({ metin: satir.slice(son, m.index), kalin: false });
        out.push({ metin: m[1], kalin: true });
        son = m.index + m[0].length;
    }
    if (son < satir.length) out.push({ metin: satir.slice(son), kalin: false });
    // Eşleşmeyen yalnız kalmış yıldızları temizle.
    return out
        .map(p => ({ ...p, metin: p.metin.replace(/\*\*/g, '') }))
        .filter(p => p.metin.length > 0);
}

export function aiMetniSatirlari(text: string | null | undefined): AiSatir[] {
    if (!text) return [];
    const satirlar: AiSatir[] = [];
    for (const ham of String(text).replace(/\r\n/g, '\n').split('\n')) {
        const s = ham.trim();
        if (!s) {
            if (satirlar.length && satirlar[satirlar.length - 1].tur !== 'bos') satirlar.push({ tur: 'bos' });
            continue;
        }
        const baslik = s.match(/^#{1,6}\s*(.+)$/);
        if (baslik) {
            satirlar.push({ tur: 'baslik', parcalar: kalinParcala(baslik[1]).map(p => ({ ...p, kalin: false })) });
            continue;
        }
        const madde = s.match(/^[-*•]\s+(.+)$/);
        if (madde) {
            satirlar.push({ tur: 'madde', parcalar: kalinParcala(madde[1]) });
            continue;
        }
        const parcalar = kalinParcala(s);
        // "**1. Başlık**" gibi tamamı kalın tek satır = alt başlık.
        const tamKalin = parcalar.length === 1 && parcalar[0].kalin;
        satirlar.push({ tur: tamKalin ? 'baslik' : 'paragraf', parcalar });
    }
    while (satirlar.length && satirlar[satirlar.length - 1].tur === 'bos') satirlar.pop();
    return satirlar;
}
