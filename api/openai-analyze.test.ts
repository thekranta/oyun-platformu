jest.mock('./_lib/auth', () => ({ requireUser: jest.fn(async () => ({ user: { id: 'u1' }, supabase: {} })) }));
jest.mock('./_lib/aiAccess', () => ({ enforceAiAccess: jest.fn(async () => true) }));
jest.mock('./_lib/aiUsageLog', () => ({ logAiUsage: jest.fn(async () => undefined) }));

import { estimateClaudeCostUsd } from '../lib/aiPricing';

function makeRes() {
    const res: any = { headers: {}, statusCode: 0, body: undefined };
    res.setHeader = (k: string, v: string) => { res.headers[k] = v; };
    res.status = (c: number) => { res.statusCode = c; return res; };
    res.json = (b: unknown) => { res.body = b; return res; };
    res.end = () => res;
    return res;
}
const req = (body: unknown) => ({ method: 'POST', body, headers: {} }) as any;

describe('api/openai-analyze (Claude)', () => {
    const realFetch = global.fetch;
    afterEach(() => { global.fetch = realFetch; jest.resetModules(); delete process.env.ANTHROPIC_API_KEY; });

    it('anahtar yoksa 500 ai_not_configured', async () => {
        delete process.env.ANTHROPIC_API_KEY;
        const handler = require('./openai-analyze').default;
        const res = makeRes();
        await handler(req({ prompt: 'merhaba' }), res);
        expect(res.statusCode).toBe(500);
        expect(res.body).toEqual({ error: 'ai_not_configured' });
    });

    it('Claude Messages API biçiminde çağırır ve metni döndürür', async () => {
        process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
        const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'Harika bir oyun.' }], usage: { input_tokens: 100, output_tokens: 20 } }) }));
        global.fetch = fetchMock as any;
        const handler = require('./openai-analyze').default;
        const res = makeRes();
        await handler(req({ prompt: 'analiz et', generationConfig: { temperature: 0.2, maxOutputTokens: 500 } }), res);
        expect(res.statusCode).toBe(200);
        expect(res.body.text).toBe('Harika bir oyun.');
        const [url, init] = fetchMock.mock.calls[0] as any[];
        expect(url).toBe('https://api.anthropic.com/v1/messages');
        expect(init.headers['x-api-key']).toBe('sk-ant-test');
        expect(init.headers['anthropic-version']).toBe('2023-06-01');
        const sent = JSON.parse(init.body);
        expect(sent.max_tokens).toBe(500);
        expect(sent.messages).toEqual([{ role: 'user', content: 'analiz et' }]);
        expect(sent.temperature).toBeUndefined();
        // thinking alanı gönderilmez: 'disabled' bu modelde 400 verdi.
        expect(sent.thinking).toBeUndefined();
    });

    it('yarım kalan yanıtı reddeder ve rapor için alt sınır uygular', async () => {
        process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
        const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Yarım' }] }) }));
        global.fetch = fetchMock as any;
        const handler = require('./openai-analyze').default;
        const res = makeRes();
        await handler(req({ prompt: 'x', feature: 'veli_kumulatif_rapor', generationConfig: { maxOutputTokens: 2048 } }), res);
        expect(res.statusCode).toBe(502);
        expect(res.body).toEqual({ error: 'ai_incomplete', stop: 'max_tokens' });
        // Çıktı sınırına çarpan yanıt tekrarda da çarpar: yeniden denenmez.
        expect((fetchMock.mock.calls as any[]).length).toBe(1);
        expect(JSON.parse((fetchMock.mock.calls[0] as any[])[1].body).max_tokens).toBe(8192);
    });

    it('reddedilen/yarım gelen yanıtı bir kez yeniden dener ve ikincisi tamamsa başarılı döner', async () => {
        process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
        const fetchMock = jest.fn()
            .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ stop_reason: 'refusal', content: [] }) })
            .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tam rapor' }], usage: { input_tokens: 10, output_tokens: 20 } }) });
        global.fetch = fetchMock as any;
        const handler = require('./openai-analyze').default;
        const res = makeRes();
        await handler(req({ prompt: 'x', feature: 'veli_kumulatif_rapor' }), res);
        expect(res.statusCode).toBe(200);
        expect(res.body.text).toBe('Tam rapor');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('iki denemede de yarım gelirse en çok iki çağrı yapar ve nedeni (stop) bildirir', async () => {
        process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
        const fetchMock = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ stop_reason: 'refusal', content: [] }) }));
        global.fetch = fetchMock as any;
        const handler = require('./openai-analyze').default;
        const res = makeRes();
        await handler(req({ prompt: 'x' }), res);
        expect(res.statusCode).toBe(502);
        expect(res.body).toEqual({ error: 'ai_incomplete', stop: 'refusal' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('geçici sağlayıcı hatasında (529) yeniden dener, kalıcı hatada (401) denemez', async () => {
        process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
        const gecici = jest.fn()
            .mockResolvedValueOnce({ ok: false, status: 529, json: async () => ({ error: { type: 'overloaded_error' } }) })
            .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tamam' }] }) });
        global.fetch = gecici as any;
        let handler = require('./openai-analyze').default;
        let res = makeRes();
        await handler(req({ prompt: 'x' }), res);
        expect(res.statusCode).toBe(200);
        expect(gecici).toHaveBeenCalledTimes(2);

        const kalici = jest.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: { type: 'authentication_error' } }) }));
        global.fetch = kalici as any;
        res = makeRes();
        await handler(req({ prompt: 'x' }), res);
        expect(res.statusCode).toBe(502);
        expect(kalici).toHaveBeenCalledTimes(1);
    });

    it('sağlayıcı hata ayrıntısını istemciye sızdırmaz', async () => {
        process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
        global.fetch = jest.fn(async () => ({ ok: false, status: 401, json: async () => ({ error: { type: 'authentication_error', message: 'invalid x-api-key sk-ant-test' } }) })) as any;
        const handler = require('./openai-analyze').default;
        const res = makeRes();
        await handler(req({ prompt: 'x' }), res);
        expect(res.statusCode).toBe(502);
        expect(JSON.stringify(res.body)).not.toContain('sk-ant');
        expect(res.body).toEqual({ error: 'ai_upstream_error', status: 401 });
    });

    it('maliyet tahmini: bilinen ve bilinmeyen model', () => {
        expect(estimateClaudeCostUsd('claude-haiku-5-5', 1_000_000, 1_000_000)).toBeCloseTo(6);
        expect(estimateClaudeCostUsd('bilinmeyen', 1_000_000, 0)).toBeCloseTo(3);
    });
});
