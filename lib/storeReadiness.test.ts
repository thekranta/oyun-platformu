/**
 * Mağaza (App Store / Google Play) kurallarının kodda KORUNDUĞUNU sınar. Bu testlerden biri kırılıyorsa mağaza
 * incelemesinde reddedilme riski doğmuş demektir; düzeltmeden önce kuralın gerekçesini okuyun:
 *   - Çocuğa yönelik uygulamada dış bağlantı ve satın alma ebeveyn kapısının ardındadır (Apple 1.3, Google Aile Politikası).
 *   - Uygulama içinde web fiyatı / web satın alma bağlantısı gösterilmez (Apple 3.1.1 yönlendirme kuralı).
 *   - Çocuğun bilgisi ebeveyn izni olmadan üçüncü taraf yapay zekâya gitmez (Apple 5.1.2(i)).
 *   - Hesap oluşturan uygulama hesap silmeyi uygulama içinde sunar (Apple 5.1.1(v), Google Hesap Silme Politikası).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import en from '../locales/en.json';
import tr from '../locales/tr.json';

const ROOT = join(__dirname, '..');
const oku = (yol: string) => readFileSync(join(ROOT, yol), 'utf8');
const yorumsuz = (kaynak: string) => kaynak.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

function kaynakDosyalari(dir: string, acc: string[] = []): string[] {
    for (const ad of readdirSync(dir)) {
        if (ad === 'node_modules' || ad === 'dist' || ad === 'scratchpad' || ad === 'android' || ad === 'ios' || ad.startsWith('.')) continue;
        const tam = join(dir, ad);
        if (statSync(tam).isDirectory()) kaynakDosyalari(tam, acc);
        else if (/\.(ts|tsx)$/.test(ad) && !/\.test\.tsx?$/.test(ad) && !ad.endsWith('.d.ts')) acc.push(tam);
    }
    return acc;
}
const rel = (p: string) => relative(ROOT, p).split('\\').join('/');
const HEPSI = kaynakDosyalari(ROOT).map((p) => ({ yol: rel(p), kaynak: oku(rel(p)) }));

describe('dış bağlantılar ebeveyn kapısından geçer', () => {
    it('Linking.openURL yalnız lib/externalLink.ts’te ve web’e özel fiyat yönlendirmelerinde kullanılır', () => {
        const kullananlar = HEPSI.filter((d) => /Linking\.openURL\(/.test(yorumsuz(d.kaynak))).map((d) => d.yol).sort();
        expect(kullananlar).toEqual([
            'components/TeacherDashboard.tsx',
            'components/ToyRoom.tsx',
            'components/VeliDashboard.tsx',
            'lib/externalLink.ts',
            'lib/openPricing.ts',
        ]);
    });

    it('fiyat yönlendirmeleri YALNIZ web’de açar: Linking’ten önce mobil dal ödeme ekranına gidip döner', () => {
        for (const yol of ['components/TeacherDashboard.tsx', 'components/ToyRoom.tsx', 'components/VeliDashboard.tsx', 'lib/openPricing.ts']) {
            const k = oku(yol);
            const m = k.match(/if \(Platform\.OS !== 'web'\) \{ router\.push\('\/paket-satin-al\?kind=\w+'\); return; \}\s*\n\s*Linking\.openURL\(PRICING_URL\)/);
            expect(`${yol}: ${m ? 'tamam' : 'mobil dal eksik'}`).toBe(`${yol}: tamam`);
        }
    });

    it('lib/externalLink.ts mobilde önce ebeveyn kapısını ister', () => {
        const k = yorumsuz(oku('lib/externalLink.ts'));
        expect(k).toMatch(/Platform\.OS !== 'web'[\s\S]*requestParentGate\(\)[\s\S]*Linking\.openURL/);
    });
});

describe('uygulama içinde web fiyatı/satın alma bağlantısı yok', () => {
    it('ödeme ekranı ve sunum bileşeni web adresi içermez', () => {
        for (const yol of ['app/paket-satin-al.tsx', 'components/PaywallView.tsx']) {
            expect(yorumsuz(oku(yol))).not.toMatch(/childhoodtech\.com|#pricing/);
        }
    });

    it('ödeme metinlerinde (TR/EN) web adresi ya da “Premium” geçmez', () => {
        for (const dil of [tr, en]) {
            const metin = JSON.stringify((dil as Record<string, unknown>).paywall);
            expect(metin).not.toMatch(/childhoodtech|\.com|premium/i);
        }
    });

    it('PRICING_URL yalnız web dalında kullanılır (mobil dalın dışında kullanımı yok)', () => {
        for (const yol of ['components/TeacherDashboard.tsx', 'components/ToyRoom.tsx', 'components/VeliDashboard.tsx', 'lib/openPricing.ts']) {
            const kullanimlar = yorumsuz(oku(yol)).match(/PRICING_URL/g) ?? [];
            expect(kullanimlar).toHaveLength(2); // tanım + Linking.openURL(PRICING_URL)
        }
    });
});

describe('ödeme ekranı ebeveyn kapısının ardında', () => {
    it('paket-satin-al ekrana girerken kapıyı ister ve geçilmezse geri döner', () => {
        const k = yorumsuz(oku('app/paket-satin-al.tsx'));
        expect(k).toMatch(/requestParentGate\(\)\.then/);
        expect(k).toMatch(/else leave\(\)/);
        expect(k).toMatch(/if \(!gatePassed\) return/);
    });

    it('çocuk odasında ödeme ekranına gitmeden önce yetişkin penceresi kapanır (Modal ödeme ekranını örtmesin)', () => {
        const k = oku('components/ToyRoom.tsx');
        expect((k.match(/setAdult\(false\); setLocked\(null\); openPricing\(\);/g) ?? []).length).toBe(2);
    });
});

describe('öğretmen satın alma yolu', () => {
    it('mobil öğretmen panelinde öğrenci seçmeden görünen paket düğmesi vardır (Meşe ve demo hariç)', () => {
        const k = oku('components/TeacherDashboard.tsx');
        expect(k).toMatch(/Platform\.OS !== 'web' && teacherId !== 'demo-teacher' && effectiveTier !== 'mese' && \(\s*<TouchableOpacity style=\{styles\.plansBanner\} onPress=\{openPricing\}/);
        // Düğme seçili öğrenciye bağlı bölümün dışındadır.
        expect(k.indexOf('styles.plansBanner')).toBeLessThan(k.indexOf('{selectedStudent && ('));
        for (const dil of [tr, en]) {
            const t = (dil as unknown as { teacher: Record<string, string> }).teacher;
            for (const anahtar of ['plansBannerTitle', 'plansBannerSubtitle', 'mySubscriptionTitle', 'mySubscriptionSubtitle']) {
                expect(t[anahtar]).toBeTruthy();
                expect(t[anahtar]).not.toMatch(/childhoodtech|\.com|premium/i);
            }
        }
    });

    it('satın alma sonrası öğretmen paketi yeniden okunur', () => {
        const k = yorumsuz(oku('app/teacher-dashboard.tsx'));
        expect(k).toMatch(/return onPackageChanged\(async \(\) => \{[\s\S]*?\.from\('teachers'\)[\s\S]*?setProfile/);
    });
});

describe('yapay zekâ / ses izni', () => {
    it('Bunu Söyle! ses izni olmadan oyunu açmaz ve mikrofon iznini onaydan sonra ister', () => {
        const k = yorumsuz(oku('components/BunuSoyle.tsx'));
        expect(k).toMatch(/ensureAiConsent\('voice'\)/);
        expect(k).toMatch(/if \(!voiceConsentOk\) return;[\s\S]{0,200}requestPermission\(\)/);
        expect(k).toMatch(/if \(!voiceConsentOk\) \{[\s\S]{0,300}return \(/);
    });

    it('rapor özellikleri çağrıdan önce izin ister; istemci izin yoksa isteği hiç yapmaz', () => {
        expect(yorumsuz(oku('components/VeliDashboard.tsx'))).toMatch(/ensureAiConsent\('report'\)/);
        expect(yorumsuz(oku('components/TeacherDashboard.tsx'))).toMatch(/ensureAiConsent\('report'\)/);
        const istemci = yorumsuz(oku('services/aiAnalysisClient.ts'));
        expect(istemci.indexOf('hasAiConsent')).toBeGreaterThan(-1);
        expect(istemci.indexOf('hasAiConsent')).toBeLessThan(istemci.indexOf('fetch('));
    });

    it('veli raporu isteminde çocuğun adı yok (yalnız yaş ve oyun verisi)', () => {
        const k = oku('components/VeliDashboard.tsx');
        const bas = k.indexOf('const analyzeWithAI');
        const son = k.indexOf('/** Sınıf davetleri', bas);
        const govde = k.slice(bas, son);
        expect(govde).toContain('const prompt = `');
        expect(govde).not.toMatch(/\$\{\s*childName\s*\}/);
        expect(govde).not.toMatch(/\$\{\s*_childName\s*\}/);
    });

    it('öğretmen özeti isteminde öğrenci adı yok', () => {
        const k = oku('lib/teacherSummary.ts');
        expect(k).toMatch(/rencinin adı AI/);
        expect(yorumsuz(k)).not.toMatch(/\.child_name|\.ogrenci_adi/);
    });
});

describe('hesap silme', () => {
    it('uygulama içinde bulunabilir: çocuk odası yetişkin menüsü, veli ve öğretmen panelleri “Hesap ve gizlilik”e bağlanır', () => {
        for (const yol of ['components/ToyRoom.tsx', 'components/VeliDashboard.tsx', 'components/TeacherDashboard.tsx']) {
            expect(oku(yol)).toContain("router.push('/gizlilik-ayarlari')");
        }
        expect(oku('app/gizlilik-ayarlari.tsx')).toContain("router.push('/hesap-sil')");
    });

    it('herkese açık web adresi için rota var (Google Play “Hesap silme bağlantısı”)', () => {
        const rota = oku('app/hesap-sil.tsx');
        expect(rota).toContain('export default function HesapSil');
        expect(rota).toContain('https://oyun.childhoodtech.com/hesap-sil');
    });

    it('sunucu uç noktası taze giriş ve onay ifadesi ister, service_role anahtarı istemciye sızmaz', () => {
        const api = oku('api/delete-account.ts');
        expect(api).toContain('isRecentlyAuthenticated');
        expect(api).toContain('CONFIRM_PHRASE');
        expect(api).toContain('SUPABASE_SERVICE_ROLE_KEY');
        for (const d of HEPSI) {
            if (d.yol.startsWith('api/')) continue;
            expect(`${d.yol}: ${/SERVICE_ROLE/.test(d.kaynak) ? 'sızıntı' : 'temiz'}`).toBe(`${d.yol}: temiz`);
        }
    });

    it('oturum her yerden kapanınca çocuk odası giriş ekranına döner (hesap silindikten sonra eski oturum kalmaz)', () => {
        const k = oku('app/(tabs)/index.tsx');
        expect(k).toMatch(/onAuthStateChange\(\(event\) => \{\s*if \(event === 'SIGNED_OUT'\) sifirlaOturum\(\)/);
    });
});

describe('kayıt onayları', () => {
    it('akademik araştırma izni İSTEĞE BAĞLI (kayıt onsuz tamamlanır); zorunlu olan kullanım şartları + çocuk bilgisinin işlenmesi', () => {
        const k = yorumsuz(oku('app/signup.tsx'));
        expect(k).not.toMatch(/if \(!dataConsent\)/); // araştırma izni kayıt şartı değil
        expect(k).toMatch(/if \(!termsAccepted\)/);
        expect(k).toMatch(/const \[dataConsent, setDataConsent\] = useState\(false\)/); // araştırma izni varsayılan kapalı
        // Onay cümleleri i18n'de: ekran anahtarı kullanır, metin tr.json'da (EN eşliği 'yeni ekranların metinleri' testinde)
        expect(k).toMatch(/setDataConsent\(!dataConsent\)[\s\S]*?t\('signup\.researchLabel'\)/);
        expect(k).toMatch(/setTermsAccepted\(!termsAccepted\)[\s\S]*?t\('signup\.termsLabel'\)/);
        const s = (tr as unknown as { signup: Record<string, string> }).signup;
        expect(s.researchLabel).toMatch(/^\(İsteğe bağlı\) Verilerimin akademik araştırma/);
        expect(s.termsLabel).toMatch(/Kullanım Şartları'nı ve Gizlilik Politikası'nı okudum, kabul ediyorum/);
        expect(s.termsLabel).toMatch(/Veli\/vasi olarak/);
        const sEn = (en as unknown as { signup: Record<string, string> }).signup;
        expect(sEn.researchLabel).toMatch(/^\(Optional\)/);
    });

    it('araştırma izni kullanım şartlarının kabulüyle karıştırılmaz (bilgilendirme metni isteğe bağlı olduğunu söyler)', () => {
        const k = oku('app/signup.tsx');
        expect(k).toMatch(/t\('signup\.modal\.consentText'\)/);
        const m = (tr as unknown as { signup: { modal: Record<string, string> } }).signup.modal;
        expect(m.consentText).toMatch(/Bu onay tamamen isteğe bağlıdır/);
        expect(m.consentText).not.toMatch(/platformun kullanım şartlarına onay verdiğinizi/);
        expect((en as unknown as { signup: { modal: Record<string, string> } }).signup.modal.consentText).toMatch(/entirely optional/);
    });
});

describe('yeni ekranların metinleri iki dilde var', () => {
    const anahtarlar = (nesne: unknown, onek = ''): string[] =>
        Object.entries(nesne as Record<string, unknown>).flatMap(([k, v]) =>
            v && typeof v === 'object' && !Array.isArray(v) ? anahtarlar(v, `${onek}${k}.`) : [`${onek}${k}`]);

    const AD_ALANLARI = ['parentGate', 'aiConsent', 'account', 'deleteAccount', 'paywall', 'board', 'signup', 'veliAuth', 'resetPassword', 'bugReport'] as const;

    it('TR ve EN aynı anahtarlara sahip', () => {
        for (const alan of AD_ALANLARI) {
            expect(anahtarlar((en as Record<string, unknown>)[alan]).sort()).toEqual(anahtarlar((tr as Record<string, unknown>)[alan]).sort());
        }
        expect((tr as unknown as { toyRoom: Record<string, string> }).toyRoom.accountPrivacy).toBeTruthy();
        expect((en as unknown as { toyRoom: Record<string, string> }).toyRoom.accountPrivacy).toBeTruthy();
    });

    it('ekranlarda kullanılan t(...) anahtarlarının hepsi tanımlı', () => {
        const dosyalar = [
            'components/ParentGateHost.tsx', 'components/PaywallView.tsx', 'app/ai-izni.tsx', 'app/gizlilik-ayarlari.tsx', 'app/hesap-sil.tsx', 'app/paket-satin-al.tsx',
            'components/board/BoardPicker.tsx', 'components/board/BoardStage.web.tsx', 'components/board/PlayerSheet.tsx', 'app/tahta.tsx', 'app/tahta-oyun.tsx',
            'app/signup.tsx', 'app/veli-dashboard.tsx', 'app/reset-password.tsx', 'app/sorun-bildir.tsx',
        ];
        const varOlan = new Set(anahtarlar(tr));
        // Dinamik anahtarların alabileceği değerler
        const genislet = (anahtar: string): string[] => {
            if (anahtar.includes('${scope}')) return ['voice', 'report'].map((s) => anahtar.replace('${scope}', s));
            if (anahtar.includes('${tier}') && anahtar.startsWith('paywall.benefit')) return ['tohum', 'filiz', 'fidan', 'orman', 'cinar'].map((s) => anahtar.replace('${tier}', s));
            if (anahtar.includes('${per}')) return ['perWeek', 'perMonth', 'perTwoMonths', 'perThreeMonths', 'perSixMonths', 'perYear', 'lifetime'].map((s) => anahtar.replace('${per}', s));
            return [anahtar];
        };
        const eksik: string[] = [];
        for (const yol of dosyalar) {
            const k = oku(yol);
            const bulunan = [...k.matchAll(/\bt\(\s*[`'"]((?:parentGate|aiConsent|account|deleteAccount|paywall|toyRoom|board|bugReport)\.[^`'"]+)[`'"]/g)].map((m) => m[1]);
            const haritadan = [...k.matchAll(/'((?:deleteAccount)\.[A-Za-z]+)'/g)].map((m) => m[1]);
            for (const a of [...bulunan, ...haritadan].flatMap(genislet)) {
                if (!varOlan.has(a) && !(a === 'deleteAccount.willDelete')) eksik.push(`${yol}: ${a}`);
            }
        }
        expect(eksik).toEqual([]);
    });
});

describe('uygulama yapılandırması (app.json / eas.json)', () => {
    const app = JSON.parse(oku('app.json')).expo;
    const eas = JSON.parse(oku('eas.json'));

    it('iPad kapalı, şifreleme beyanı var (App Store Connect sorusu yanıtlı gelir)', () => {
        expect(app.ios.supportsTablet).toBe(false);
        expect(app.ios.config.usesNonExemptEncryption).toBe(false);
    });

    it('Android: depolama/üst pencere/MİKROFON izinleri engelli (ses oyunu mobilde kapalı); yedekleme kapalı', () => {
        expect(app.android.permissions).toEqual(['android.permission.MODIFY_AUDIO_SETTINGS']);
        expect(app.android.blockedPermissions).toEqual(expect.arrayContaining([
            'android.permission.RECORD_AUDIO', // çocuk sesi mobilde toplanmaz (lib/platformGames.ts); geri açılırsa bu test ve Data safety güncellenir
            'android.permission.READ_EXTERNAL_STORAGE',
            'android.permission.WRITE_EXTERNAL_STORAGE',
            'android.permission.SYSTEM_ALERT_WINDOW',
            'com.google.android.gms.permission.AD_ID', // çocuk uygulamasında reklam kimliği yok (Google Aile Politikası)
        ]));
        expect(app.android.allowBackup).toBe(false);
    });

    it('mobilde mikrofon izni hiçbir platformda istenmez; ses oyunu mağaza sürümlerinde kayıttan çıkarılır', () => {
        const plugin = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-av');
        expect(plugin[1].microphonePermission).toBe(false); // iOS NSMicrophoneUsageDescription ve Android RECORD_AUDIO eklenmez
        // Yerelleştirme dosyası ileride geri açmak için durur; tırnak kuralı korunur (InfoPlist.strings kaçış yapmaz).
        const trLocale = JSON.parse(oku('assets/native-locales/tr.json'));
        expect(trLocale.ios.NSMicrophoneUsageDescription).not.toMatch(/"/);
        expect(app.locales.tr).toBe('./assets/native-locales/tr.json');
        const kayit = yorumsuz(oku('components/gameRegistry.tsx'));
        expect(kayit).toMatch(/Platform\.OS !== 'web'[\s\S]*delete GAME_RENDERERS\[routeKey\]/);
    });

    it('anlık güncelleme (expo-updates) kurulu: çalışma sürümü uygulama sürümüne bağlı, kanallar tanımlı', () => {
        expect(app.runtimeVersion).toEqual({ policy: 'appVersion' });
        expect(app.updates.url).toBe(`https://u.expo.dev/${app.extra.eas.projectId}`);
        expect(JSON.parse(oku('package.json')).dependencies['expo-updates']).toBeTruthy();
        expect(eas.build.production.channel).toBe('production');
        expect(eas.build.preview.channel).toBe('preview');
    });

    it('ikon dosyaları alfa kanalsız tam kare (App Store) ve doğru boyutta', () => {
        const png = readFileSync(join(ROOT, 'assets/images/icon.png'));
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1024, 1024]);
        expect(png[25]).toBe(2); // 2 = RGB (alfa yok); 6 = RGBA olurdu
    });
});

describe('mağaza denetimi 2026-11-07: kaçan noktalar', () => {
    const duzlestir = (nesne: unknown, onek = ''): [string, string][] =>
        Object.entries(nesne as Record<string, unknown>).flatMap(([k, v]) =>
            v && typeof v === 'object' && !Array.isArray(v) ? duzlestir(v, onek + k + '.') : [[onek + k, String(v)] as [string, string]]);
    const oku2 = (yol: string) => readFileSync(join(__dirname, '..', yol), 'utf8');

    it('Apple 3.1.1: web satış sitesine yönlendiren her metin yalnız web’de gösterilir (mobil varyantı var ve kodda Platform ayrımıyla seçilir)', () => {
        // Web'e özgü ya da satış içermeyen istisnalar: hesap silme yardım e-postası, tahta adresi, e-posta yer tutucuları.
        const IZINLI = new Set(['deleteAccount.help', 'board.webOnlyText', 'teacher.emailPlaceholder', 'institution.login.emailPlaceholder']);
        const kod = ['components/TeacherDashboard.tsx', 'app/teacher-dashboard.tsx', 'components/VeliDashboard.tsx', 'components/ToyRoom.tsx', 'app/signup.tsx', 'app/veli-dashboard.tsx']
            .map((yol) => ({ yol, metin: oku2(yol) }));
        for (const dil of [tr, en] as const) {
            const duz = Object.fromEntries(duzlestir(dil));
            for (const [anahtar, deger] of duzlestir(dil)) {
                if (!/childhoodtech\.com|#pricing/i.test(deger) || IZINLI.has(anahtar)) continue;
                if (anahtar.endsWith('Mobile')) throw new Error('mobil varyant web adresi içermemeli: ' + anahtar);
                expect({ anahtar, mobil: duz[anahtar + 'Mobile'] }).toEqual({ anahtar, mobil: expect.any(String) });
                for (const { yol, metin } of kod) {
                    metin.split(/\r?\n/).forEach((satir, i) => {
                        if (satir.includes("t('" + anahtar + "')") && !satir.includes("Platform.OS === 'web'")) {
                            throw new Error(yol + ':' + (i + 1) + ' web adresli metin Platform ayrımı olmadan gösteriliyor: ' + anahtar);
                        }
                    });
                }
            }
        }
    });

    it('yönetici (uzman) yapay zekâ istemleri çocuğun adını içermez', () => {
        const k = oku2('app/admin.tsx');
        expect(k).not.toContain('Öğrenci: ${score.ogrenci_adi}');
        expect(k).not.toContain("${score.ogrenci_adi}'nin");
        expect((k.match(/GİZLİLİK: Çocuğun adı sana verilmedi/g) || []).length).toBeGreaterThanOrEqual(4);
    });

    it('öğretmen kaydı da Kullanım Şartları + Gizlilik onayı ister ve kabul anını yazar', () => {
        const k = oku2('app/teacher-dashboard.tsx');
        expect(k).toContain("if (!regTerms) { setNotice(t('teacherAuth.needTerms')); return; }");
        expect(k).toContain('terms_accepted_at: new Date().toISOString()');
        expect(k).toContain('openExternalLink(LEGAL_URLS.terms)');
        expect(k).toContain('openExternalLink(LEGAL_URLS.privacy)');
    });

    it('ücretli yapay zekâ uçları izni SUNUCUDA da denetler (istemciye güvenilmez); kimliksiz Google TTS vekili kaldırıldı', () => {
        expect(oku2('api/openai-analyze.ts')).toContain("enforceAiAccess(res, authed, feature, 'text')");
        expect(oku2('api/transcribe.ts')).toContain("enforceAiAccess(res, authed, 'bunusoyle_transkript', 'voice')");
        expect(oku2('api/_lib/aiAccess.ts')).toContain('decideAiAccess(');
        expect(existsSync(join(__dirname, '..', 'api', 'text-to-speech.ts'))).toBe(false);
    });
});

describe('sorun bildir (hata raporu)', () => {
    it('yetişkin menüsünden ve "Hesap ve gizlilik"ten açılır; rota kayıtlı', () => {
        expect(oku('components/ToyRoom.tsx')).toContain("router.push('/sorun-bildir')");
        expect(oku('app/gizlilik-ayarlari.tsx')).toContain("router.push('/sorun-bildir')");
        expect(oku('app/_layout.tsx')).toContain('name="sorun-bildir"');
    });

    it('tablo YALNIZ eklemeye açık: okuma/güncelleme/silme politikası ve izni yok (çocuk uygulaması: veri sızmaz)', () => {
        const sql = yorumsuz(oku('supabase_migrations/add_bug_reports.sql'));
        expect(sql).toMatch(/enable row level security/i);
        expect(sql).toMatch(/for insert to anon, authenticated/i);
        expect(sql).toMatch(/grant insert on table public.bug_reports to anon, authenticated/i);
        expect(sql).not.toMatch(/for (select|update|delete|all)/i);
        expect(sql).not.toMatch(/grant (select|update|delete|all)/i);
        // çocuk adı / e-posta / kullanıcı kimliği sütunu yok
        expect(sql).not.toMatch(/child_name|email|user_id|parent_name/i);
    });

    it('istemci yalnız cihaz/sürüm/ekran/hata alanları gönderir ve yanıt gövdesi istemez (return=minimal)', () => {
        const k = oku('services/bugReports.ts');
        expect(k).toContain("Prefer: 'return=minimal'");
        expect(yorumsuz(k)).not.toMatch(/child_name|auth.getSession|user_id|.email/);
    });
});
