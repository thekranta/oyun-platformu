import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    ActivityIndicator,
    Image,
    Linking,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native';
import { supabase } from '../lib/supabase';
import { ensureAiConsent } from '../lib/aiConsentFlow';
import { isBoardSource } from '../lib/boardSource';
import { requestAiAnalysis } from '../services/aiAnalysisClient';
import { teacherView } from '../lib/aiAudience';
import AiMetin from './AiMetin';
import InAppNotice from './InAppNotice';
import TeacherDrawings from './TeacherDrawings';
import { asset } from '../lib/assetMap';
import { getEffectiveOgretmenTier, getOgretmenFlags, OgretmenTier } from '../lib/subscriptionTiers';
import InAppConfirm, { InAppConfirmState } from './InAppConfirm';
import { DEMO_CLASSES, demoPreview, demoRoster, demoScores, demoSummary, demoTotalGames } from '../lib/teacherDemo';
import { buildTeacherSummaryPrompt, ozetTam, SUMMARY_GAME_LIMIT, SUMMARY_MIN_GAMES } from '../lib/teacherSummary';
import SinifBahcesiScreen from './rewardBoard/SinifBahcesiScreen';
import { getMaarif } from '../constants/maarifMap';
import { getMaarifInfo } from '../lib/maarifInfo';
import { ReportEngine } from '../services/ReportEngine';
import DevelopmentRadar from './DevelopmentRadar';
import TeacherGameGuide from './TeacherGameGuide';
import { countPlays } from '../lib/teacherGameGuide';
import { chunkIds, CLASS_COUNT_PAGE_SIZE, countByClass } from '../lib/classCounts';
import { maskEmail } from '../lib/maskEmail';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY;

const PRICING_URL = 'https://childhoodtech.com/#pricing';
// Native'de uygulama içi satın alma ekranına git; web'de eski web ödeme sayfasına yönlendir.
const openPricing = () => {
    if (Platform.OS !== 'web') { router.push('/paket-satin-al?kind=ogretmen'); return; }
    Linking.openURL(PRICING_URL).catch(() => { });
};

// RLS'in auth.uid() gormesi icin REST cagrilarinda anon key yerine oturum jetonu kullan.
// Jeton yoksa anon key'e duser (akis kirilmaz).
const getSessionToken = async () => {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token || SUPABASE_KEY || '';
};

// Sunucu fonksiyonu henüz yoksa (SQL çalıştırılmadıysa) PostgREST PGRST202 döner: eski okuma yoluna düşülür.
const isMissingFunction = (error: { code?: string; message?: string } | null | undefined) =>
    !!error && (error.code === 'PGRST202' || /Could not find the function|schema cache/i.test(error.message || ''));

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

interface TeacherDashboardProps {
    teacherId: string;
    teacherName: string;
    teacherEmail: string;
    schoolName?: string;
    subscriptionTier: OgretmenTier;
    packageExpiresAt?: string | null;
    onClose: () => void;
}

interface ClassData {
    id: string;
    name: string;
    studentCount: number;
    emoji: string;
    /** Sınıf Bahçesi'nde aktif görsel konsept (bkz. components/rewardBoard). Sunucu fonksiyonu
     * henüz çalıştırılmadıysa ya da demo modundaysa gelmez — TeacherRewardBoard 'bitki'ye düşer. */
    reward_theme?: string;
}

type EnrolStatus = 'pending' | 'accepted' | 'suspended';

// Ekranda gösterilen öğrenci adı: isim yoksa e-posta; veli onayı bekleyen öğrencinin e-postası
// MASKELİ gösterilir (veri minimizasyonu). İşlemler (silme vb.) yine gerçek e-postayı kullanır.
const studentDisplayName = (s: { child_name: string; email: string; status?: EnrolStatus }) =>
    s.child_name || (s.status === 'pending' ? maskEmail(s.email) : s.email) || '—';

interface StudentData {
    id: string;
    child_name: string;
    child_age_months: number | null;
    email: string;
    gameCount: number;
    /** Sunucudan gelen kayıt durumu; eski yolda (fonksiyon yokken) tanımsız = onaylı. */
    status?: EnrolStatus;
    /** Birden çok çocuklu hesap: kardeş ayrımı gelene kadar görüntülenmez. */
    hidden?: boolean;
}

interface StudentPreview {
    /** NULL: önizleme yalnız e-postayı doğrular (çocuk bilgisi yok: ücretsiz öğretmen / kayıtsız / engelli). */
    child_name: string | null;
    child_age_months: number | null;
    email: string;
}

interface GameScore {
    id: number;
    created_at: string;
    oyun_turu: string;
    hamle_sayisi: number;
    hata_sayisi: number;
    sure?: number;
    correct_answers?: number | null;
    cizim_verisi?: unknown;
    yapay_zeka_yorumu?: string;
    /** 'tahta' = sınıf tahtasında oynandı ve öğretmen kaydetti (lib/boardSource.ts). */
    kaynak?: string | null;
}

const CLASS_EMOJIS = ['🌸', '🌺', '🌻', '🌷', '🌹', '🍀', '🦋', '🐝', '🌈', '⭐'];

export default function TeacherDashboard({
    teacherId,
    teacherName,
    teacherEmail,
    schoolName,
    subscriptionTier,
    packageExpiresAt,
    onClose,
}: TeacherDashboardProps) {
    const { t } = useTranslation();

    const [loading, setLoading] = useState(true);
    const [classes, setClasses] = useState<ClassData[]>([]);
    const [selectedClass, setSelectedClass] = useState<ClassData | null>(null);
    const [gardenOpen, setGardenOpen] = useState(false);
    // Oyun Rehberi: açılırken seçili öğrencinin son 100 oyun kaydından oynanma sayıları (eksik kazanım işaretlemesi için)
    const [guideOpen, setGuideOpen] = useState(false);
    const [guidePlays, setGuidePlays] = useState<Record<string, number> | null>(null);
    const [guideTotal, setGuideTotal] = useState(0);
    const [guideLoading, setGuideLoading] = useState(false);
    const [guideFailed, setGuideFailed] = useState(false);
    const guideReq = useRef(0);
    // Oyun Rehberi "Sınıf" görünümü: sınıftaki onaylı çocukların oyun geçmişi (tembel yüklenir, 4'lü paralel)
    const [guideClass, setGuideClass] = useState<{ loading: boolean; done: number; total: number; failed: number; perStudent: Record<string, number>[] | null }>({ loading: false, done: 0, total: 0, failed: 0, perStudent: null });
    const guideClassReq = useRef(0);
    const [students, setStudents] = useState<StudentData[]>([]);
    const [selectedStudent, setSelectedStudent] = useState<StudentData | null>(null);
    const [studentScores, setStudentScores] = useState<GameScore[]>([]);
    const [showAddClassModal, setShowAddClassModal] = useState(false);
    const [showAddStudentModal, setShowAddStudentModal] = useState(false);
    const [newClassName, setNewClassName] = useState('');
    const [newStudentEmail, setNewStudentEmail] = useState('');
    const [studentPreview, setStudentPreview] = useState<StudentPreview | null>(null);
    const [searchingStudent, setSearchingStudent] = useState(false);
    // Gelişim özeti (son 12 oyun): öğrenci başına tek AI çağrısı; oturum içinde öğrenci başına saklanır.
    const [summary, setSummary] = useState<{ studentId: string; text: string } | null>(null);
    const [summaryLoading, setSummaryLoading] = useState(false);
    const [summaryError, setSummaryError] = useState(false);
    const summaryCache = useRef<Record<string, string>>({});
    const [notice, setNotice] = useState<string | null>(null);
    const [confirmState, setConfirmState] = useState<InAppConfirmState | null>(null);
    const [studentsLoading, setStudentsLoading] = useState(false);
    const [scoresLoading, setScoresLoading] = useState(false);
    const [classesError, setClassesError] = useState(false);
    const [savingClass, setSavingClass] = useState(false);
    const [savingStudent, setSavingStudent] = useState(false);
    const [searchedEmail, setSearchedEmail] = useState<string | null>(null);
    const [searchFailed, setSearchFailed] = useState(false);
    // Yarisan istekler: yalniz EN SON secime ait yanit ekrana yazilir (sinif/ogrenci hizli degisince eski veri gorunmesin).
    const rosterReq = useRef(0);
    const scoresReq = useRef(0);
    const searchReq = useRef(0);
    // Demo: sinif basina ogrenci listesi (ekleme/cikarma sinif degisince kaybolmasin, sayilar tutarli kalsin).
    const demoRosters = useRef<Record<string, StudentData[]>>({});
    const bumpClassCount = (classId: string, delta: number) => {
        setClasses((prev) => prev.map((c) => (c.id === classId ? { ...c, studentCount: Math.max(0, c.studentCount + delta) } : c)));
    };

    const effectiveTier = getEffectiveOgretmenTier(subscriptionTier, packageExpiresAt);
    const flags = getOgretmenFlags(effectiveTier);
    const totalStudents = classes.reduce((sum, c) => sum + c.studentCount, 0);

    useEffect(() => {
        if (teacherId === 'demo-teacher') {
            setClasses(DEMO_CLASSES.map((c) => ({ id: c.id, name: c.name, studentCount: c.size, emoji: c.emoji })));
            setLoading(false);
        } else {
            fetchClasses();
        }
    }, [teacherId]);

    // Sınıf başına öğrenci sayısı: parça başına tek istek (sunucu satır sınırına karşı sayfalı), RLS yalnız öğretmenin sınıflarını verir.
    const fetchStudentCounts = async (classIds: string[]): Promise<Record<string, number>> => {
        if (classIds.length === 0) return {};
        const headers = { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` };
        const rows: { class_id: string }[] = [];
        await Promise.all(chunkIds(classIds).map(async (chunk) => {
            for (let offset = 0; ; offset += CLASS_COUNT_PAGE_SIZE) {
                const resp = await fetch(
                    `${SUPABASE_URL}/rest/v1/class_students?class_id=in.(${chunk.join(',')})&select=class_id&order=id&limit=${CLASS_COUNT_PAGE_SIZE}&offset=${offset}`,
                    { headers }
                );
                const page = await resp.json();
                if (!Array.isArray(page)) throw new Error('class_students count failed');
                rows.push(...page);
                if (page.length < CLASS_COUNT_PAGE_SIZE) break;
            }
        }));
        return countByClass(rows, classIds);
    };

    const fetchClasses = async (silent = false) => {
        if (!silent) setLoading(true);
        setClassesError(false);
        try {
            const response = await fetch(
                `${SUPABASE_URL}/rest/v1/classes?teacher_id=eq.${teacherId}&select=*`,
                { headers: { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` } }
            );
            const data = await response.json();
            if (Array.isArray(data)) {
                // N+1 yok: tüm sınıfların öğrenci satırları parça parça (in.(...)) toplu çekilir, sayım istemcide yapılır.
                // Sayım isteği başarısızsa hata fırlar (catch -> classesError): sayılar sessizce 0 yazılmaz.
                const counts = await fetchStudentCounts(data.map((c: any) => c.id));
                const classesWithCount = data.map((c: any, idx: number) => ({
                    id: c.id,
                    name: c.name,
                    studentCount: counts[c.id] ?? 0,
                    emoji: CLASS_EMOJIS[idx % CLASS_EMOJIS.length],
                    reward_theme: c.reward_theme,
                }));
                setClasses(classesWithCount);
            } else {
                // Süresi dolmuş oturum / RLS hatası: boş hesap gibi görünmesin, yeniden denenebilsin.
                setClassesError(true);
            }
        } catch (error) {
            console.error('Sınıflar yüklenirken hata:', error);
            setClassesError(true);
        } finally {
            setLoading(false);
        }
    };

    const fetchStudents = async (classId: string, silent = false) => {
        const token = ++rosterReq.current;
        if (!silent) setStudentsLoading(true);
        try {
            await loadStudents(classId, (list) => { if (token === rosterReq.current) setStudents(list); });
        } finally {
            if (token === rosterReq.current) setStudentsLoading(false);
        }
    };

    const loadStudents = async (classId: string, apply: (list: StudentData[]) => void) => {
        if (teacherId === 'demo-teacher') {
            if (!demoRosters.current[classId]) demoRosters.current[classId] = demoRoster(classId);
            apply(demoRosters.current[classId]);
            return;
        }

        // Yeni yol: yalnız gereken alanları veren sunucu fonksiyonu (onay durumu dahil).
        const roster = await supabase.rpc('teacher_class_roster', { p_class_id: classId });
        if (!roster.error && Array.isArray(roster.data)) {
            apply(roster.data.map((r: any) => ({
                id: r.student_id,
                child_name: r.child_name ?? '',
                child_age_months: r.child_age_months ?? null,
                email: r.student_email,
                gameCount: Number(r.game_count ?? 0),
                status: r.status as EnrolStatus,
                hidden: !!r.hidden,
            })));
            return;
        }
        if (roster.error && !isMissingFunction(roster.error)) {
            console.error('Öğrenciler yüklenirken hata:', roster.error);
            setNotice(t('teacher.loadFailed'));
            return;
        }

        // Eski yol (sunucu fonksiyonu yoksa)
        try {
            const response = await fetch(
                `${SUPABASE_URL}/rest/v1/class_students?class_id=eq.${classId}&select=child_email`,
                { headers: { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` } }
            );
            const classStudents = await response.json();

            if (Array.isArray(classStudents) && classStudents.length > 0) {
                const emails = classStudents.map((s: any) => s.child_email);
                const profilesResponse = await fetch(
                    `${SUPABASE_URL}/rest/v1/profiles?email=in.(${emails.map(e => `"${e}"`).join(',')})`,
                    { headers: { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` } }
                );
                const profiles = await profilesResponse.json();
                if (Array.isArray(profiles)) {
                    apply(profiles.map((p: any) => ({
                        id: p.id || p.email,
                        child_name: p.child_name,
                        child_age_months: p.child_age_months,
                        email: p.email,
                        gameCount: 0,
                    })));
                }
            } else {
                apply([]);
            }
        } catch (error) {
            console.error('Öğrenciler yüklenirken hata:', error);
            setNotice(t('teacher.loadFailed'));
        }
    };

    const searchStudentByEmail = async (email: string) => {
        if (!email.includes('@')) {
            setStudentPreview(null);
            return;
        }
        const token = ++searchReq.current;
        if (teacherId === 'demo-teacher') {
            // Demo: sunucuya e-posta gonderilmez; sabit bir cocuk onizlemesi doner.
            setStudentPreview(demoPreview(email));
            setSearchedEmail(email);
            return;
        }
        setSearchingStudent(true);
        setSearchFailed(false);
        try {
            // Dogrudan tablo sorgusu yerine dar kapsamli RPC: tek e-posta, yalnizca
            // 3 alan doner (bkz. supabase_migrations/fix_teacher_profiles_pii_exposure.sql).
            const response = await fetch(
                `${SUPABASE_URL}/rest/v1/rpc/teacher_search_child_by_email`,
                {
                    method: 'POST',
                    headers: {
                        'apikey': SUPABASE_KEY!,
                        'Authorization': `Bearer ${await getSessionToken()}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ p_email: email }),
                }
            );
            const data = await response.json();
            if (token !== searchReq.current) return;      // daha yeni bir arama başladı: bu yanıtı yok say
            setSearchedEmail(email);
            if (!response.ok) { setSearchFailed(true); setStudentPreview(null); return; }
            if (Array.isArray(data) && data.length > 0) {
                setStudentPreview({
                    child_name: data[0].child_name ?? null,
                    child_age_months: data[0].child_age_months ?? null,
                    email: data[0].email,
                });
            } else {
                setStudentPreview(null);
            }
        } catch (error) {
            console.error('Öğrenci aranırken hata:', error);
            if (token === searchReq.current) { setSearchFailed(true); setStudentPreview(null); }
        } finally {
            if (token === searchReq.current) setSearchingStudent(false);
        }
    };

    // E-posta yazıldıkça her tuşta değil, yazma durduktan 400 ms sonra ara (gereksiz istek + yarış yok).
    useEffect(() => {
        if (!showAddStudentModal) return;
        const email = newStudentEmail.trim();
        if (!EMAIL_RE.test(email)) { setSearchingStudent(false); return; }
        const id = setTimeout(() => { searchStudentByEmail(email); }, 400);
        return () => clearTimeout(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [newStudentEmail, showAddStudentModal]);

    const fetchStudentScores = async (student: StudentData) => {
        const token = ++scoresReq.current;
        setScoresLoading(true);
        try {
            await loadStudentScores(student, (list) => { if (token === scoresReq.current) setStudentScores(list); });
        } finally {
            if (token === scoresReq.current) setScoresLoading(false);
        }
    };

    const loadStudentScores = async (student: StudentData, apply: (list: GameScore[]) => void, limit = 20) => {
        if (teacherId === 'demo-teacher') {
            apply(demoScores(student) as GameScore[]);
            return;
        }

        // Yeni yol: yalnız onaylı kayıt için, yalnız gereken kolonlar; yapay zekâ yorumunun yalnız AKADEMİK kısmı.
        const rpc = await supabase.rpc('teacher_student_scores', { p_student_id: student.id, p_limit: limit });
        if (!rpc.error && Array.isArray(rpc.data)) {
            apply(rpc.data.map((r: any) => ({
                id: r.score_id,
                created_at: r.created_at,
                oyun_turu: r.oyun_turu,
                hamle_sayisi: r.hamle_sayisi,
                hata_sayisi: r.hata_sayisi,
                sure: r.sure ?? undefined,
                correct_answers: r.correct_answers,
                cizim_verisi: r.cizim_verisi,
                yapay_zeka_yorumu: r.ai_akademik ?? undefined,
                kaynak: r.kaynak ?? undefined,
            })));
            return;
        }
        if (rpc.error && !isMissingFunction(rpc.error)) {
            console.error('Skorlar yüklenirken hata:', rpc.error);
            setNotice(t('teacher.loadFailed'));
            return;
        }

        // Eski yol (sunucu fonksiyonu yoksa)
        const studentName = student.child_name;
        const studentAge = student.child_age_months;
        try {
            const response = await fetch(
                `${SUPABASE_URL}/rest/v1/oyun_skorlari?ogrenci_adi=eq.${encodeURIComponent(studentName)}&ogrenci_yasi=eq.${studentAge}&order=created_at.desc&limit=${limit}`,
                { headers: { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` } }
            );
            const data = await response.json();
            if (Array.isArray(data)) apply(data);
        } catch (error) {
            console.error('Skorlar yüklenirken hata:', error);
            setNotice(t('teacher.loadFailed'));
        }
    };

    const classGuideStudents = () => students.filter((s) => !s.hidden && (s.status === undefined || s.status === 'accepted'));

    const requestGuideClass = async () => {
        const list = classGuideStudents();
        const token = ++guideClassReq.current;
        if (list.length === 0) { setGuideClass({ loading: false, done: 0, total: 0, failed: 0, perStudent: [] }); return; }
        setGuideClass({ loading: true, done: 0, total: list.length, failed: 0, perStudent: null });
        const results: Record<string, number>[] = [];
        let done = 0, failed = 0, next = 0;
        const worker = async () => {
            while (next < list.length) {
                const st = list[next++];
                let ok = false;
                try {
                    await loadStudentScores(st, (rows) => { ok = true; results.push(countPlays(rows)); }, 100);
                } catch { /* tek çocuğun hatası tüm görünümü düşürmesin */ }
                if (!ok) failed++;
                done++;
                if (token === guideClassReq.current) setGuideClass((p) => ({ ...p, done, failed }));
            }
        };
        await Promise.all(Array.from({ length: Math.min(4, list.length) }, worker));
        if (token === guideClassReq.current) setGuideClass({ loading: false, done, total: list.length, failed, perStudent: results });
    };

    const openGuide = async () => {
        guideClassReq.current++;
        setGuideClass({ loading: false, done: 0, total: 0, failed: 0, perStudent: null });
        setGuideOpen(true);
        setGuidePlays(null);
        setGuideTotal(0);
        setGuideFailed(false);
        const student = selectedStudent;
        if (!student) { setGuideLoading(false); return; }
        const token = ++guideReq.current;
        setGuideLoading(true);
        let ok = false;
        try {
            await loadStudentScores(student, (list) => {
                if (token !== guideReq.current) return;
                ok = true;
                setGuidePlays(countPlays(list));
                setGuideTotal(list.length);
            }, 100);
        } finally {
            if (token === guideReq.current) {
                setGuideLoading(false);
                if (!ok) setGuideFailed(true);
            }
        }
    };

    const handleClassSelect = (classData: ClassData) => {
        setSelectedClass(classData);
        setSelectedStudent(null);
        setStudentScores([]);
        scoresReq.current++;
        setScoresLoading(false);
        setSummary(null);
        setStudents([]);
        fetchStudents(classData.id);
    };

    const handleStudentSelect = (student: StudentData) => {
        // Onaylanmamış / askıdaki / kardeşli kayıtta gösterilecek veri yoktur (durum rozeti açıklar).
        if ((student.status && student.status !== 'accepted') || student.hidden) return;
        setSelectedStudent(student);
        setStudentScores([]);
        setSummaryError(false);
        const cached = summaryCache.current[student.id];
        setSummary(cached ? { studentId: student.id, text: cached } : null);
        fetchStudentScores(student);
    };

    const handleAddClass = async () => {
        const name = newClassName.trim();
        if (!name || savingClass) return;
        if (classes.length >= flags.maxClasses) {
            setNotice(t(Platform.OS === 'web' ? 'teacher.classLimitMessage' : 'teacher.classLimitMessageMobile'));
            return;
        }

        if (teacherId === 'demo-teacher') {
            const newClass = {
                id: `demo-${Date.now()}`,
                name,
                studentCount: 0,
                emoji: CLASS_EMOJIS[classes.length % CLASS_EMOJIS.length],
            };
            setClasses([...classes, newClass]);
            setNewClassName('');
            setShowAddClassModal(false);
            return;
        }

        setSavingClass(true);
        try {
            const response = await fetch(`${SUPABASE_URL}/rest/v1/classes`, {
                method: 'POST',
                headers: {
                    'apikey': SUPABASE_KEY!,
                    'Authorization': `Bearer ${await getSessionToken()}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'return=representation',
                },
                body: JSON.stringify({ teacher_id: teacherId, name }),
            });

            if (response.ok) {
                fetchClasses(true);
                setNewClassName('');
                setShowAddClassModal(false);
            } else {
                setNotice(t('teacher.addClassFailed'));
            }
        } catch (error) {
            console.error('Sınıf oluşturulurken hata:', error);
            setNotice(t('teacher.addClassFailed'));
        } finally {
            setSavingClass(false);
        }
    };

    const handleDeleteClass = (classData: ClassData) => {
        setConfirmState({
            title: t('teacher.deleteClassTitle'),
            message: t('teacher.deleteClassMessage', { name: classData.name }),
            confirmLabel: t('teacher.delete'),
            cancelLabel: t('teacher.cancel'),
            destructive: true,
            onConfirm: async () => {
                if (teacherId !== 'demo-teacher') {
                    try {
                        const resp = await fetch(`${SUPABASE_URL}/rest/v1/classes?id=eq.${classData.id}`, {
                            method: 'DELETE',
                            headers: { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` },
                        });
                        if (!resp.ok) { setNotice(t('teacher.deleteFailed')); return; }
                    } catch (error) {
                        console.error('Sınıf silinirken hata:', error);
                        setNotice(t('teacher.deleteFailed'));
                        return;
                    }
                }
                delete demoRosters.current[classData.id];
                setClasses((prev) => prev.filter((c) => c.id !== classData.id));
                if (selectedClass?.id === classData.id) {
                    rosterReq.current++;
                    scoresReq.current++;
                    setSelectedClass(null);
                    setStudents([]);
                    setSelectedStudent(null);
                    setStudentScores([]);
                    setSummary(null);
                }
            },
        });
    };

    const handleAddStudent = async () => {
        if (!newStudentEmail.trim() || !selectedClass || savingStudent) return;
        if (!studentPreview) {
            setNotice(t('teacher.studentNotFoundMessage'));
            return;
        }
        if (students.length >= flags.maxStudentsPerClass) {
            setNotice(t(Platform.OS === 'web' ? 'teacher.studentLimitMessage' : 'teacher.studentLimitMessageMobile'));
            return;
        }

        if (teacherId === 'demo-teacher') {
            const next = [...students, {
                id: 'demo-new-' + Date.now(),
                child_name: studentPreview.child_name ?? '',
                child_age_months: studentPreview.child_age_months,
                email: studentPreview.email,
                gameCount: 0,
            }];
            demoRosters.current[selectedClass.id] = next;
            setStudents(next);
            bumpClassCount(selectedClass.id, 1);
            setNewStudentEmail('');
            setStudentPreview(null);
            setShowAddStudentModal(false);
            return;
        }

        setSavingStudent(true);
        try {
            // Önizlemede doğrulanan (sunucunun döndürdüğü) e-posta gönderilir; kutudaki ham metin değil.
            const response = await fetch(`${SUPABASE_URL}/rest/v1/class_students`, {
                method: 'POST',
                headers: {
                    'apikey': SUPABASE_KEY!,
                    'Authorization': `Bearer ${await getSessionToken()}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'return=minimal',
                },
                body: JSON.stringify({ class_id: selectedClass.id, child_email: studentPreview.email }),
            });

            if (response.ok) {
                fetchStudents(selectedClass.id, true);
                bumpClassCount(selectedClass.id, 1);
                setNewStudentEmail('');
                setStudentPreview(null);
                setShowAddStudentModal(false);
                setNotice(flags.canSeeAiAnalysis ? t('teacher.addedPaid') : t('teacher.addedFree'));
                return;
            }
            // Sunucunun hata kodlarını uygulama içi mesaja çevir (sessiz başarısızlık yok).
            const body: any = await response.json().catch(() => ({}));
            const msg = String(body?.message || '') + ' ' + String(body?.details || '');
            if (msg.includes('class_enroll_blocked')) setNotice(t('teacher.enrollBlocked'));
            else if (msg.includes('class_student_limit')) setNotice(t(Platform.OS === 'web' ? 'teacher.studentLimitMessage' : 'teacher.studentLimitMessageMobile'));
            else if (msg.includes('invalid_email') || msg.includes('class_students_email_format')) setNotice(t('teacher.invalidEmail'));
            else if (response.status === 409 || msg.includes('duplicate key')) setNotice(t('teacher.alreadyInClass'));
            else setNotice(t('teacher.addFailed'));
        } catch (error) {
            console.error('Öğrenci eklenirken hata:', error);
            setNotice(t('teacher.addFailed'));
        } finally {
            setSavingStudent(false);
        }
    };

    const handleRemoveStudent = (student: StudentData) => {
        setConfirmState({
            title: t('teacher.removeStudentTitle'),
            message: t('teacher.removeStudentMessage', { name: studentDisplayName(student) }),
            confirmLabel: t('teacher.remove'),
            cancelLabel: t('teacher.cancel'),
            destructive: true,
            onConfirm: async () => {
                const classId = selectedClass?.id;
                if (!classId) return;
                if (teacherId === 'demo-teacher') {
                    const next = students.filter((s) => s.id !== student.id);
                    demoRosters.current[classId] = next;
                    bumpClassCount(classId, -1);
                    setStudents(next);
                } else {
                    try {
                        const resp = await fetch(
                            `${SUPABASE_URL}/rest/v1/class_students?class_id=eq.${classId}&child_email=eq.${encodeURIComponent(student.email)}`,
                            {
                                method: 'DELETE',
                                headers: { 'apikey': SUPABASE_KEY!, 'Authorization': `Bearer ${await getSessionToken()}` },
                            }
                        );
                        if (!resp.ok) { setNotice(t('teacher.removeFailed')); return; }
                        bumpClassCount(classId, -1);
                        fetchStudents(classId, true);
                    } catch (error) {
                        console.error('Öğrenci çıkarılırken hata:', error);
                        setNotice(t('teacher.removeFailed'));
                        return;
                    }
                }
                if (selectedStudent?.id === student.id) {
                    scoresReq.current++;
                    setSelectedStudent(null);
                    setStudentScores([]);
                    setSummary(null);
                }
            },
        });
    };

    const generateSummary = async () => {
        if (!selectedStudent || summaryLoading) return;
        if (!flags.canSeeAiAnalysis) {
            setNotice(t(Platform.OS === 'web' ? 'teacher.aiPremiumOnlyMessage' : 'teacher.aiPremiumOnlyMessageMobile'));
            return;
        }
        if (studentScores.length < SUMMARY_MIN_GAMES) return;
        const studentId = selectedStudent.id;
        setSummaryLoading(true);
        setSummaryError(false);
        try {
            let text: string;
            if (teacherId === 'demo-teacher') {
                // Demo: oturum/sunucu yok; öğrencinin demo geçmişinden hesaplanan özet kısa bir bekleyişle gelir.
                await new Promise<void>((resolve) => setTimeout(resolve, 900));
                text = demoSummary(studentScores as never);
            } else {
                // Yapay zekâ izni (Apple 5.1.2(i)): öğrencinin yaşı ve oyun verisi Anthropic'e (Claude) gideceği için izin gerekir.
                if (!(await ensureAiConsent('report'))) return;
                // Öğrencinin adı AI'ye gitmez (yalnız yaş + oyun verisi): bkz. lib/teacherSummary.ts
                const prompt = buildTeacherSummaryPrompt(selectedStudent.child_age_months, studentScores);
                text = await requestAiAnalysis(prompt, { temperature: 0.6, maxOutputTokens: 4096 }, 'ogretmen_gelisim_ozeti');
                // Yarım kalmış özet gösterilmez: hata kartı çıkar, öğretmen yeniden dener.
                if (!ozetTam(text)) throw new Error('ozet_eksik');
            }
            summaryCache.current[studentId] = text;
            setSummary({ studentId, text });
        } catch (error) {
            console.error('Gelişim özeti hatası:', error);
            setSummaryError(true);
        } finally {
            setSummaryLoading(false);
        }
    };

    const getOyunAdi = (turu: string): string => {
        const map: Record<string, string> = {
            'hafiza': t('teacher.games.hafiza'), 'siralama': t('teacher.games.siralama'), 'gruplama': t('teacher.games.gruplama'),
            'kodlama': t('teacher.games.kodlama'), 'yapboz': t('teacher.games.yapboz'), 'bunu-soyle': t('teacher.games.bunuSoyle'),
            'golge-dedektifi': t('teacher.games.golgeDedektifi'), 'sihirli-tuval': t('teacher.games.sihirliTuval'),
            'uzay-bloklari': t('teacher.games.uzayBloklari'),
        };
        // Bu kucuk harita yalnizca i18n (EN/TR) cevirisi olan birkac eski oyunu
        // kapsiyor; digerleri icin ham routeKey ("golge-dedektifi-2" gibi) donuyordu
        // — platform genelinde tek dogru Turkce ad kaynagi olan maarifMap'e dusuyoruz
        // (isimlerin her yerde ayni olmasi icin; bkz. constants/maarifMap.ts).
        return map[turu] || getMaarif(turu).displayName;
    };

    const getAgeText = (months: number | null | undefined) => {
        if (months == null) return '';
        const years = Math.floor(months / 12);
        const m = months % 12;
        return m > 0 ? t('teacher.ageYearsMonths', { years, months: m }) : t('teacher.ageYearsOnly', { years });
    };

    if (loading) {
        return (
            <View style={styles.loadingContainer}>
                <Image source={asset('/images/icon.png')} style={styles.loadingLogo} resizeMode="contain" />
                <ActivityIndicator size="large" color="#FF6B6B" />
                <Text style={styles.loadingText}>{t('teacher.loading')}</Text>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={onClose} style={styles.backBtn} accessibilityRole="button" accessibilityLabel={t('teacher.back')}>
                    <Ionicons name="arrow-back" size={24} color="#FF6B6B" />
                </TouchableOpacity>
                <View style={styles.headerInfo}>
                    <Text style={styles.headerEmoji}>👩‍🏫</Text>
                    <View>
                        <Text style={styles.headerName}>{t('teacher.greeting', { name: teacherName.split(' ')[0] })}</Text>
                        <Text style={styles.headerSchool}>{schoolName || t('teacher.defaultPanelName')}</Text>
                    </View>
                </View>
                <View style={[styles.tierBadge, flags.canSeeAiAnalysis && styles.tierBadgePremium]}>
                    <Text style={[styles.tierText, flags.canSeeAiAnalysis && styles.tierTextPremium]}>
                        {t(`teacher.tier.${effectiveTier}`)}
                    </Text>
                </View>
            </View>

            <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
                {/* Stats Row */}
                <View style={styles.statsRow}>
                    <View style={[styles.statCard, styles.statCardPink]}>
                        <Text style={styles.statEmoji}>🏫</Text>
                        <Text style={styles.statValue}>{classes.length}</Text>
                        <Text style={styles.statLabel}>{t('teacher.statClasses')}</Text>
                    </View>
                    <View style={[styles.statCard, styles.statCardBlue]}>
                        <Text style={styles.statEmoji}>👦</Text>
                        <Text style={styles.statValue}>{totalStudents}</Text>
                        <Text style={styles.statLabel}>{t('teacher.statStudents')}</Text>
                    </View>
                    <View style={[styles.statCard, styles.statCardGreen]}>
                        <Text style={styles.statEmoji}>🎮</Text>
                        <Text style={styles.statValue}>{teacherId === 'demo-teacher' ? demoTotalGames() : (selectedClass ? students.reduce((s, st) => s + st.gameCount, 0) : '—')}</Text>
                        <Text style={styles.statLabel}>{t('teacher.statGames')}</Text>
                    </View>
                </View>

                {/* Tahta Modu: oyunları sınıf tahtasına büyük ve tam ekran yansıtır (yalnız web; demo profilde yok). */}
                {Platform.OS === 'web' && teacherId !== 'demo-teacher' && (
                    <TouchableOpacity style={styles.boardBanner} onPress={() => router.push('/tahta')} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('board.bannerTitle')}>
                        <Text style={styles.boardBannerEmoji}>📺</Text>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.boardBannerTitle}>{t('board.bannerTitle')}</Text>
                            <Text style={styles.boardBannerSubtitle}>{t('board.bannerSubtitle')}</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={22} color="#8A5A00" />
                    </TouchableOpacity>
                )}

                {/* Paketler (yalnız mobil): satın alma ekranına her zaman görünen yol. Önceden tek yol, onaylı bir öğrenci
                    seçilince çıkan kilit kutusuydu; öğrencisi olmayan öğretmen Çınar'ı satın alamıyordu. Meşe mağazada
                    satılmadığından Meşe'de gösterilmez; demo profilde oturum olmadığından gösterilmez. */}
                {Platform.OS !== 'web' && teacherId !== 'demo-teacher' && effectiveTier !== 'mese' && (
                    <TouchableOpacity style={styles.plansBanner} onPress={openPricing} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t(effectiveTier === 'cinar' ? 'teacher.mySubscriptionTitle' : 'teacher.plansBannerTitle')}>
                        <Text style={styles.plansBannerEmoji}>🌳</Text>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.plansBannerTitle}>{t(effectiveTier === 'cinar' ? 'teacher.mySubscriptionTitle' : 'teacher.plansBannerTitle')}</Text>
                            <Text style={styles.plansBannerSubtitle}>{t(effectiveTier === 'cinar' ? 'teacher.mySubscriptionSubtitle' : 'teacher.plansBannerSubtitle')}</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={22} color="#2F6B3A" />
                    </TouchableOpacity>
                )}

                {/* Oyun Rehberi: oyunlar + Maarif kodu/metni; "evde şu oyunu oynayın" demek için */}
                <TouchableOpacity style={styles.guideBanner} onPress={openGuide} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={t('teacher.guide.openTitle')}>
                    <Text style={styles.guideBannerEmoji}>📚</Text>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.guideBannerTitle}>{t('teacher.guide.openTitle')}</Text>
                        <Text style={styles.guideBannerSubtitle}>{t('teacher.guide.openSubtitle')}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={22} color="#2C5FA8" />
                </TouchableOpacity>

                {/* Classes Section */}
                <View style={styles.section}>
                    <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>{t('teacher.myClassesTitle')}</Text>
                        <TouchableOpacity style={styles.addClassBtn} onPress={() => setShowAddClassModal(true)} accessibilityRole="button" accessibilityLabel={t('teacher.createClassTitle')}>
                            <Ionicons name="add-circle" size={32} color="#FF6B6B" />
                        </TouchableOpacity>
                    </View>

                    {classes.length === 0 && classesError ? (
                        <View style={styles.emptyCard}>
                            <Text style={styles.emptyTitle}>{t('teacher.classesLoadFailedTitle')}</Text>
                            <Text style={styles.emptyText}>{t('teacher.classesLoadFailedText')}</Text>
                            <TouchableOpacity style={styles.analyzeBtn} onPress={() => fetchClasses()} accessibilityRole="button">
                                <Text style={styles.analyzeBtnText}>{t('teacher.retry')}</Text>
                            </TouchableOpacity>
                        </View>
                    ) : classes.length === 0 ? (
                        <View style={styles.emptyCard}>
                            <Image source={asset('/branding/mascot/uyuyor.webp')} style={styles.emptyMascot} />
                            <Text style={styles.emptyTitle}>{t('teacher.noClassesTitle')}</Text>
                            <Text style={styles.emptyText}>{t('teacher.noClassesText')}</Text>
                        </View>
                    ) : (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.classesScroll}>
                            {classes.map((c) => (
                                <View key={c.id} style={styles.classCardWrapper}>
                                    <TouchableOpacity
                                        style={[styles.classCard, selectedClass?.id === c.id && styles.classCardSelected]}
                                        onPress={() => handleClassSelect(c)}
                                    >
                                        <Text style={styles.classEmoji}>{c.emoji}</Text>
                                        <Text style={styles.className}>{c.name}</Text>
                                        <Text style={styles.classCount}>{t('teacher.childrenCount', { count: c.studentCount })}</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={styles.deleteClassBtn}
                                        onPress={() => handleDeleteClass(c)}
                                        accessibilityRole="button"
                                        accessibilityLabel={t('teacher.deleteClassLabel', { name: c.name })}
                                    >
                                        <Ionicons name="trash-outline" size={16} color="#FF6B6B" />
                                    </TouchableOpacity>
                                </View>
                            ))}
                        </ScrollView>
                    )}
                </View>

                {/* Students Section */}
                {selectedClass && (
                    <View style={styles.section}>
                        <View style={styles.sectionHeader}>
                            <Text style={styles.sectionTitle}>
                                {t('teacher.classStudentsTitle', { emoji: selectedClass.emoji, name: selectedClass.name })}
                            </Text>
                            <TouchableOpacity style={styles.addStudentBtn} onPress={() => setShowAddStudentModal(true)} accessibilityRole="button" accessibilityLabel={t('teacher.addStudentTitle')}>
                                <Ionicons name="person-add" size={24} color="#4ECDC4" />
                            </TouchableOpacity>
                        </View>

                        {studentsLoading ? (
                            <View style={styles.emptyCard}><ActivityIndicator size="small" color="#FF6B6B" /></View>
                        ) : students.length === 0 ? (
                            <View style={styles.emptyCard}>
                                <Image source={asset('/branding/mascot/uyuyor.webp')} style={styles.emptyMascot} />
                                <Text style={styles.emptyTitle}>{t('teacher.noStudentsTitle')}</Text>
                                <Text style={styles.emptyText}>{t('teacher.noStudentsText')}</Text>
                            </View>
                        ) : (
                            <View style={styles.studentsList}>
                                {students.some(s => s.status === 'pending') && (
                                    <View style={styles.pendingHintBox}>
                                        <Text style={styles.pendingHintText}>{t('teacher.pendingHint')}</Text>
                                    </View>
                                )}
                                {students.map((s) => {
                                    const lockedLabel = s.hidden
                                        ? t('teacher.statusHidden')
                                        : s.status === 'pending'
                                            ? t('teacher.statusPending')
                                            : s.status === 'suspended'
                                                ? t('teacher.statusSuspended')
                                                : null;
                                    return (
                                    <View key={s.id} style={styles.studentCardWrapper}>
                                        <TouchableOpacity
                                            style={[styles.studentCard, selectedStudent?.id === s.id && styles.studentCardSelected, !!lockedLabel && styles.studentCardLocked]}
                                            onPress={() => handleStudentSelect(s)}
                                            activeOpacity={lockedLabel ? 1 : 0.7}
                                        >
                                            <View style={styles.studentAvatar}>
                                                <Text style={styles.studentAvatarText}>
                                                    {lockedLabel ? '⏳' : (s.child_age_months ?? 60) < 48 ? '👶' : (s.child_age_months ?? 60) < 60 ? '👦' : '🧒'}
                                                </Text>
                                            </View>
                                            <View style={styles.studentInfo}>
                                                <Text style={styles.studentName}>{studentDisplayName(s)}</Text>
                                                {lockedLabel
                                                    ? <Text style={styles.statusBadgeText}>{lockedLabel}</Text>
                                                    : <Text style={styles.studentAge}>{getAgeText(s.child_age_months)}</Text>}
                                            </View>
                                            {!lockedLabel && (
                                                <View style={styles.gamesBadge}>
                                                    <Text style={styles.gamesBadgeText}>🎮 {s.gameCount}</Text>
                                                </View>
                                            )}
                                        </TouchableOpacity>
                                        <TouchableOpacity
                                            style={styles.removeStudentBtn}
                                            onPress={() => handleRemoveStudent(s)}
                                            accessibilityRole="button"
                                            accessibilityLabel={t('teacher.removeStudentLabel', { name: studentDisplayName(s) })}
                                        >
                                            <Ionicons name="close-circle" size={24} color="#FF6B6B" />
                                        </TouchableOpacity>
                                    </View>
                                    );
                                })}
                            </View>
                        )}
                    </View>
                )}

                {/* Sınıf Bahçesi: ayrı, tam ekran bir "sunum" görünümüne açılan giriş (yalnız ücretli sınıf paketi).
                    Öğrenci listesiyle aynı yerde küçük bir bölüm olarak GÖMÜLÜ DEĞİL — kullanıcı geri bildirimiyle
                    (buried + tekrarcı + görsel olarak zayıf durduğu için) ayrı tam ekrana taşındı. */}
                {selectedClass && flags.canUseRewardBoard && (
                    <TouchableOpacity style={styles.gardenBanner} onPress={() => setGardenOpen(true)} activeOpacity={0.85}>
                        <Text style={styles.gardenBannerEmoji}>🌱</Text>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.gardenBannerTitle}>{t('rewardBoard.openBannerTitle')}</Text>
                            <Text style={styles.gardenBannerSubtitle}>{t('rewardBoard.openBannerSubtitle')}</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={22} color="#2e9e6b" />
                    </TouchableOpacity>
                )}
                {selectedClass && (
                    <SinifBahcesiScreen
                        visible={gardenOpen}
                        classId={selectedClass.id}
                        className={selectedClass.name}
                        classEmoji={selectedClass.emoji}
                        initialTheme={selectedClass.reward_theme || 'bitki'}
                        roster={students}
                        onClose={() => setGardenOpen(false)}
                        onThemeChange={(theme) => {
                            setSelectedClass((prev) => (prev && prev.id === selectedClass.id ? { ...prev, reward_theme: theme } : prev));
                            setClasses((prev) => prev.map((c) => (c.id === selectedClass.id ? { ...c, reward_theme: theme } : c)));
                        }}
                        demo={teacherId === 'demo-teacher'}
                    />
                )}

                {/* Student Details */}
                {selectedStudent && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>{t('teacher.studentHistoryTitle', { name: selectedStudent.child_name })}</Text>

                        {!flags.canSeeAiAnalysis && (
                            <TouchableOpacity style={styles.premiumBanner} onPress={openPricing} activeOpacity={0.85}>
                                <Text style={styles.premiumBannerEmoji}>🔒</Text>
                                <Text style={styles.premiumBannerText}>{t('teacher.upgradeForAiMessage')}</Text>
                            </TouchableOpacity>
                        )}

                        <TeacherDrawings key={selectedStudent.id} studentId={selectedStudent.id} studentName={selectedStudent.child_name} demo={teacherId === 'demo-teacher'} />

                        {studentScores.length > 0 && (
                            <View style={styles.summaryCard}>
                                <View style={styles.summaryHeader}>
                                    <Text style={styles.summaryTitle}>{'✨ ' + t('teacher.summaryTitle')}</Text>
                                    <Text style={styles.summaryHint}>{t('teacher.summaryHint', { count: Math.min(studentScores.length, SUMMARY_GAME_LIMIT) })}</Text>
                                </View>
                                {studentScores.length < SUMMARY_MIN_GAMES ? (
                                    <Text style={styles.summaryNote}>{t('teacher.summaryNeedMore', { count: SUMMARY_MIN_GAMES })}</Text>
                                ) : summary && summary.studentId === selectedStudent.id ? (
                                    <>
                                        <AiMetin text={summary.text} style={styles.summaryText} />
                                        <Text style={styles.summaryNote}>{t('teacher.summaryDisclaimer')}</Text>
                                    </>
                                ) : null}
                                {summaryError && <Text style={styles.summaryError}>{t('teacher.summaryFailed')}</Text>}
                                {studentScores.length >= SUMMARY_MIN_GAMES && (
                                    <TouchableOpacity style={styles.analyzeBtn} onPress={generateSummary} disabled={summaryLoading} accessibilityRole="button">
                                        {summaryLoading ? (
                                            <>
                                                <ActivityIndicator size="small" color="#FF6B6B" />
                                                <Text style={styles.analyzeBtnText}>{t('teacher.summaryLoading')}</Text>
                                            </>
                                        ) : (
                                            <>
                                                <Text style={styles.analyzeBtnEmoji}>✨</Text>
                                                <Text style={styles.analyzeBtnText}>{summary && summary.studentId === selectedStudent.id ? t('teacher.summaryRegenerate') : t('teacher.summaryButton')}</Text>
                                            </>
                                        )}
                                    </TouchableOpacity>
                                )}
                            </View>
                        )}

                        {/* Gelişim radar grafiği: velideki ile aynı hesap ve aynı bileşen */}
                        {studentScores.length >= 3 && (
                            <View style={styles.summaryCard}>
                                <View style={styles.summaryHeader}>
                                    <Text style={styles.summaryTitle}>{'🎯 ' + t('teacher.radarTitle')}</Text>
                                    <Text style={styles.summaryHint}>{t('teacher.radarHint', { count: studentScores.length })}</Text>
                                </View>
                                <DevelopmentRadar
                                    data={ReportEngine.generateParentReport(selectedStudent.child_name, studentScores.map((s) => ({ ...s, sure: s.sure ?? 0 }))).radarChartData}
                                    textColor="#333"
                                />
                            </View>
                        )}

                        {scoresLoading ? (
                            <View style={styles.emptyCard}><ActivityIndicator size="small" color="#FF6B6B" /></View>
                        ) : studentScores.length === 0 ? (
                            <View style={styles.emptyCard}>
                                <Image source={asset('/branding/mascot/uyuyor.webp')} style={styles.emptyMascot} />
                                <Text style={styles.emptyText}>{t('teacher.noGameRecordsText')}</Text>
                            </View>
                        ) : (
                            studentScores.map((score) => (
                                <View key={score.id} style={styles.scoreCard}>
                                    <View style={styles.scoreHeader}>
                                        <Text style={styles.scoreGame}>{getOyunAdi(score.oyun_turu)}{isBoardSource(score.kaynak) ? `  ·  🏫 ${t('teacher.boardTag')}` : ''}</Text>
                                        <Text style={styles.scoreDate}>
                                            {new Date(score.created_at).toLocaleDateString('tr-TR')}
                                        </Text>
                                    </View>
                                    {/* Oyunun Maarif Modeli karşılığı: kod + Maarif belgesindeki resmi metin */}
                                    {(() => {
                                        const m = getMaarifInfo(score.oyun_turu);
                                        return (
                                            <View style={styles.maarifBox}>
                                                <Text style={styles.maarifLabel}>{m.ek ? t('teacher.ekLabel') : t('teacher.maarifLabel')}</Text>
                                                <View style={styles.maarifTop}>
                                                    {m.code && <View style={styles.maarifCodeChip}><Text style={styles.maarifCodeText}>{m.code}</Text></View>}
                                                    <Text style={styles.maarifAlan}>{m.alan + ' · ' + m.surec}</Text>
                                                </View>
                                                <Text style={styles.maarifText}>{m.text}</Text>
                                            </View>
                                        );
                                    })()}
                                    <View style={styles.scoreStats}>
                                        <View style={styles.scoreStat}>
                                            <Text style={styles.scoreStatEmoji}>⏱️</Text>
                                            <Text style={styles.scoreStatValue}>{score.sure || 0}s</Text>
                                        </View>
                                        <View style={styles.scoreStat}>
                                            <Text style={styles.scoreStatEmoji}>👆</Text>
                                            <Text style={styles.scoreStatValue}>{score.hamle_sayisi}</Text>
                                        </View>
                                        <View style={styles.scoreStat}>
                                            <Text style={styles.scoreStatEmoji}>❌</Text>
                                            <Text style={[styles.scoreStatValue, score.hata_sayisi > 3 && styles.errorText]}>
                                                {score.hata_sayisi}
                                            </Text>
                                        </View>
                                    </View>
                                    {/* Yorum tek metinde hem akademik hem VELİ notu taşır; öğretmene yalnız akademik kısım gösterilir. */}
                                    {teacherView(score.yapay_zeka_yorumu) && (
                                        <View style={styles.aiResult}>
                                            <Text style={styles.aiResultTitle}>{t('teacher.pedagogicalAnalysisTitle')}</Text>
                                            <AiMetin text={teacherView(score.yapay_zeka_yorumu) ?? ''} style={styles.aiResultText} />
                                        </View>
                                    )}
                                </View>
                            ))
                        )}
                    </View>
                )}

                {/* ================== ERROR DISTRIBUTION CHART ================== */}
                {selectedStudent && studentScores.length >= 3 && (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>{t('teacher.errorDistributionTitle')}</Text>

                        {(() => {
                            // Calculate error distribution per game type
                            const errorByGame: Record<string, { total: number; errors: number; count: number }> = {};

                            studentScores.forEach(score => {
                                const game = score.oyun_turu || 'diger';
                                if (!errorByGame[game]) {
                                    errorByGame[game] = { total: 0, errors: 0, count: 0 };
                                }
                                errorByGame[game].errors += score.hata_sayisi || 0;
                                errorByGame[game].total += score.hamle_sayisi || 0;
                                errorByGame[game].count += 1;
                            });

                            const gameEntries = Object.entries(errorByGame)
                                .map(([game, data]) => ({
                                    game,
                                    errorRate: data.total > 0 ? Math.round((data.errors / data.total) * 100) : 0,
                                    avgErrors: Math.round(data.errors / data.count * 10) / 10,
                                    count: data.count,
                                }))
                                .sort((a, b) => b.errorRate - a.errorRate);

                            const maxRate = Math.max(...gameEntries.map(e => e.errorRate), 1);

                            return (
                                <View style={styles.errorChartCard}>
                                    {gameEntries.slice(0, 5).map((entry, idx) => {
                                        const barWidth = (entry.errorRate / maxRate) * 100;
                                        const gameName = getOyunAdi(entry.game);

                                        return (
                                            <View key={entry.game} style={styles.errorBarRow}>
                                                <View style={styles.errorBarLabel}>
                                                    <Text style={styles.errorBarGame}>{gameName}</Text>
                                                    <Text style={styles.errorBarCount}>{t('teacher.gamesCountParen', { count: entry.count })}</Text>
                                                </View>
                                                <View style={styles.errorBarContainer}>
                                                    <View style={[
                                                        styles.errorBar,
                                                        {
                                                            width: `${barWidth}%`,
                                                            backgroundColor: entry.errorRate > 30 ? '#FF6B6B' : entry.errorRate > 15 ? '#F7B731' : '#4ECDC4'
                                                        }
                                                    ]} />
                                                </View>
                                                <View style={styles.errorBarValue}>
                                                    <Text style={[
                                                        styles.errorBarPercent,
                                                        entry.errorRate > 30 && { color: '#FF6B6B' }
                                                    ]}>
                                                        {entry.errorRate}%
                                                    </Text>
                                                </View>
                                            </View>
                                        );
                                    })}

                                    {/* Legend */}
                                    <View style={styles.errorLegend}>
                                        <View style={styles.legendItem}>
                                            <View style={[styles.legendDot, { backgroundColor: '#4ECDC4' }]} />
                                            <Text style={styles.legendText}>{t('teacher.legendLow')}</Text>
                                        </View>
                                        <View style={styles.legendItem}>
                                            <View style={[styles.legendDot, { backgroundColor: '#F7B731' }]} />
                                            <Text style={styles.legendText}>{t('teacher.legendMedium')}</Text>
                                        </View>
                                        <View style={styles.legendItem}>
                                            <View style={[styles.legendDot, { backgroundColor: '#FF6B6B' }]} />
                                            <Text style={styles.legendText}>{t('teacher.legendHigh')}</Text>
                                        </View>
                                    </View>

                                    {/* Intervention Hint */}
                                    {gameEntries.find(e => e.errorRate > 30) && (
                                        <View style={styles.interventionHint}>
                                            <Text style={styles.interventionEmoji}>💡</Text>
                                            <Text style={styles.interventionText}>
                                                {t('teacher.interventionHint')}
                                            </Text>
                                        </View>
                                    )}
                                </View>
                            );
                        })()}
                    </View>
                )}

                <TouchableOpacity onPress={() => router.push('/gizlilik-ayarlari')} accessibilityRole="link" style={{ alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 16 }}>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#607D8B', textDecorationLine: 'underline' }}>{t('account.title')}</Text>
                </TouchableOpacity>
                <View style={{ height: 40 }} />
            </ScrollView>

            <TeacherGameGuide
                visible={guideOpen}
                onClose={() => { setGuideOpen(false); guideReq.current++; guideClassReq.current++; setGuideLoading(false); }}
                student={selectedStudent ? { name: selectedStudent.child_name } : null}
                plays={guidePlays}
                playsLoading={guideLoading}
                playsTotal={guideTotal}
                loadFailed={guideFailed}
                classScope={selectedClass && classGuideStudents().length > 0 ? { name: selectedClass.name, ...guideClass } : null}
                onRequestClass={requestGuideClass}
            />

            {/* Add Class Modal */}
            <Modal visible={showAddClassModal} transparent animationType="fade">
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalEmoji}>🏫</Text>
                        <Text style={styles.modalTitle}>{t('teacher.createClassTitle')}</Text>
                        <TextInput
                            style={styles.modalInput}
                            placeholder={t('teacher.classNamePlaceholder')}
                            placeholderTextColor="#999"
                            value={newClassName}
                            onChangeText={setNewClassName}
                        />
                        <View style={styles.modalBtnRow}>
                            <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setShowAddClassModal(false)}>
                                <Text style={styles.modalCancelText}>{t('teacher.cancel')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={[styles.modalConfirmBtn, savingClass && styles.modalConfirmBtnDisabled]} onPress={handleAddClass} disabled={savingClass}>
                                <Text style={styles.modalConfirmText}>{t('teacher.createButton')}</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Add Student Modal */}
            <Modal visible={showAddStudentModal} transparent animationType="fade">
                <View style={styles.modalOverlay}>
                    <View style={styles.modalContent}>
                        <Text style={styles.modalEmoji}>👦</Text>
                        <Text style={styles.modalTitle}>{t('teacher.addStudentTitle')}</Text>
                        <Text style={styles.modalSubtitle}>{t('teacher.parentEmailHint')}</Text>
                        <TextInput
                            style={styles.modalInput}
                            placeholder={t('teacher.emailPlaceholder')}
                            placeholderTextColor="#999"
                            value={newStudentEmail}
                            onChangeText={(text) => {
                                setNewStudentEmail(text);
                                setStudentPreview(null);
                                setSearchedEmail(null);
                                setSearchFailed(false);
                            }}
                            keyboardType="email-address"
                            autoCapitalize="none"
                        />
                        {searchingStudent && (
                            <View style={styles.searchingRow}>
                                <ActivityIndicator size="small" color="#4ECDC4" />
                                <Text style={styles.searchingText}>{t('teacher.searching')}</Text>
                            </View>
                        )}
                        {studentPreview && studentPreview.child_name && (
                            <View style={styles.previewCard}>
                                <Text style={styles.previewEmoji}>✅</Text>
                                <View>
                                    <Text style={styles.previewName}>{studentPreview.child_name}</Text>
                                    <Text style={styles.previewAge}>{getAgeText(studentPreview.child_age_months)}</Text>
                                </View>
                            </View>
                        )}
                        {studentPreview && !studentPreview.child_name && (
                            <View style={styles.previewCard}>
                                <Text style={styles.previewEmoji}>✉️</Text>
                                <Text style={[styles.previewAge, { flex: 1 }]}>
                                    {flags.canSeeAiAnalysis ? t('teacher.previewNeutralPaid') : t('teacher.previewNeutralFree')}
                                </Text>
                            </View>
                        )}
                        {!searchingStudent && !studentPreview && newStudentEmail.length > 5 && (searchFailed || (searchedEmail !== null && searchedEmail === newStudentEmail.trim()) || (newStudentEmail.includes('@') && !EMAIL_RE.test(newStudentEmail.trim()))) && (
                            <View style={styles.notFoundCard}>
                                <Text style={styles.notFoundEmoji}>❌</Text>
                                <Text style={styles.notFoundText}>{searchFailed ? t('teacher.searchFailed') : EMAIL_RE.test(newStudentEmail.trim()) ? t('teacher.noRegisteredStudent') : t('teacher.invalidEmail')}</Text>
                            </View>
                        )}
                        <View style={styles.modalBtnRow}>
                            <TouchableOpacity
                                style={styles.modalCancelBtn}
                                onPress={() => { setShowAddStudentModal(false); setStudentPreview(null); setNewStudentEmail(''); }}
                            >
                                <Text style={styles.modalCancelText}>{t('teacher.cancel')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.modalConfirmBtn, (!studentPreview || savingStudent) && styles.modalConfirmBtnDisabled]}
                                onPress={handleAddStudent}
                                disabled={!studentPreview || savingStudent}
                            >
                                <Text style={styles.modalConfirmText}>{t('teacher.addButton')}</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
            <InAppConfirm state={confirmState} onClose={() => setConfirmState(null)} />
            <InAppNotice message={notice} onDismiss={() => setNotice(null)} />
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#FFF9F0' },
    studentCardLocked: { opacity: 0.75, backgroundColor: '#FFF6E5' },
    statusBadgeText: { fontSize: 12, fontWeight: '600', color: '#B26A00', marginTop: 2 },
    pendingHintBox: { backgroundColor: '#FFF3D6', borderRadius: 12, padding: 12, marginBottom: 12, borderWidth: 1, borderColor: '#FFE0A3' },
    pendingHintText: { fontSize: 13, color: '#7A5200', lineHeight: 18 },
    loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FFF9F0' },
    loadingEmoji: { fontSize: 64, marginBottom: 20 },
    loadingLogo: { width: 80, height: 80, borderRadius: 18, marginBottom: 20 },
    loadingText: { marginTop: 16, fontSize: 18, color: '#666', fontWeight: '500' },

    // Header
    header: {
        flexDirection: 'row', alignItems: 'center', padding: 16,
        paddingTop: Platform.OS === 'web' ? 20 : 54,
        backgroundColor: '#fff', borderBottomWidth: 2, borderBottomColor: '#FFE5E5',
    },
    backBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFF0F0', justifyContent: 'center', alignItems: 'center' },
    headerInfo: { flex: 1, flexDirection: 'row', alignItems: 'center', marginLeft: 12, gap: 12 },
    headerEmoji: { fontSize: 40 },
    headerName: { fontSize: 20, fontWeight: '700', color: '#333' },
    headerSchool: { fontSize: 14, color: '#888' },
    tierBadge: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F0F0F0', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, gap: 6 },
    tierBadgePremium: { backgroundColor: '#FFF3CD' },
    tierEmoji: { fontSize: 16 },
    tierText: { fontSize: 13, fontWeight: '600', color: '#666' },
    tierTextPremium: { color: '#D4A000' },

    content: { flex: 1, padding: 16 },

    // Stats
    statsRow: { flexDirection: 'row', gap: 12, marginBottom: 24 },
    statCard: { flex: 1, padding: 16, borderRadius: 20, alignItems: 'center' },
    statCardPink: { backgroundColor: '#FFE5E5' },
    statCardBlue: { backgroundColor: '#E5F3FF' },
    statCardGreen: { backgroundColor: '#E5FFE5' },
    statEmoji: { fontSize: 28, marginBottom: 6 },
    statValue: { fontSize: 28, fontWeight: '800', color: '#333' },
    statLabel: { fontSize: 13, color: '#666', marginTop: 2 },

    // Section
    section: { marginBottom: 24 },
    sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
    sectionTitle: { fontSize: 20, fontWeight: '700', color: '#333' },
    addClassBtn: { padding: 4 },
    addStudentBtn: { padding: 4 },

    // Classes
    classesScroll: { marginHorizontal: -8 },
    classCardWrapper: { position: 'relative', marginHorizontal: 8 },
    classCard: {
        width: 130, padding: 18, backgroundColor: '#fff', borderRadius: 24,
        alignItems: 'center', borderWidth: 3, borderColor: '#FFE5E5',
        shadowColor: '#FF6B6B', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 4,
    },
    classCardSelected: { borderColor: '#FF6B6B', backgroundColor: '#FFF5F5' },
    classEmoji: { fontSize: 40, marginBottom: 8 },
    className: { fontSize: 15, fontWeight: '700', color: '#333', textAlign: 'center' },
    classCount: { fontSize: 13, color: '#888', marginTop: 4 },
    deleteClassBtn: {
        position: 'absolute', top: -6, right: -6, width: 28, height: 28, borderRadius: 14,
        backgroundColor: '#fff', justifyContent: 'center', alignItems: 'center',
        borderWidth: 2, borderColor: '#FFE5E5',
    },

    // Students
    studentsList: { gap: 10 },
    studentCardWrapper: { position: 'relative' },
    studentCard: {
        flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', padding: 14,
        borderRadius: 18, borderWidth: 2, borderColor: '#E5F3FF',
        shadowColor: '#4ECDC4', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 6, elevation: 2,
    },
    studentCardSelected: { borderColor: '#4ECDC4', backgroundColor: '#F0FFFF' },
    studentAvatar: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#FFE5E5', justifyContent: 'center', alignItems: 'center' },
    studentAvatarText: { fontSize: 26 },
    studentInfo: { flex: 1, marginLeft: 14 },
    studentName: { fontSize: 17, fontWeight: '600', color: '#333' },
    studentAge: { fontSize: 13, color: '#888', marginTop: 2 },
    gamesBadge: { backgroundColor: '#E5FFE5', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14 },
    gamesBadgeText: { fontSize: 13, fontWeight: '600', color: '#2E7D32' },
    removeStudentBtn: { position: 'absolute', top: -8, right: -8 },

    // Empty
    emptyCard: { backgroundColor: '#fff', padding: 32, borderRadius: 24, alignItems: 'center', borderWidth: 2, borderColor: '#F0F0F0', borderStyle: 'dashed' },
    emptyMascot: { width: 72, height: 72, resizeMode: 'contain', marginBottom: 12 },
    emptyTitle: { fontSize: 18, fontWeight: '600', color: '#333', marginBottom: 4 },
    emptyText: { fontSize: 14, color: '#888' },

    // Premium Banner
    premiumBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF3CD', padding: 14, borderRadius: 16, marginBottom: 16, gap: 10 },
    premiumBannerEmoji: { fontSize: 20 },
    premiumBannerText: { fontSize: 14, color: '#856404', fontWeight: '500' },

    // Oyun Rehberi giriş bandı
    boardBanner: {
        flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF4DE', padding: 16, borderRadius: 20,
        marginBottom: 14, gap: 14, borderWidth: 2, borderColor: '#F6DCA8',
    },
    boardBannerEmoji: { fontSize: 32 },
    boardBannerTitle: { fontSize: 17, fontWeight: '800', color: '#8A5A00' },
    boardBannerSubtitle: { fontSize: 12.5, color: '#A97B2A', marginTop: 2, lineHeight: 17 },
    guideBanner: {
        flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF4FF', padding: 16, borderRadius: 20,
        marginBottom: 22, gap: 14, borderWidth: 2, borderColor: '#CFE0FA',
    },
    guideBannerEmoji: { fontSize: 32 },
    guideBannerTitle: { fontSize: 17, fontWeight: '800', color: '#1E4E8C' },
    guideBannerSubtitle: { fontSize: 12.5, color: '#5A7FB0', marginTop: 2, lineHeight: 17 },
    plansBanner: {
        flexDirection: 'row', alignItems: 'center', backgroundColor: '#EEF8EC', padding: 16, borderRadius: 20,
        marginBottom: 14, gap: 14, borderWidth: 2, borderColor: '#CBE7C6',
    },
    plansBannerEmoji: { fontSize: 32 },
    plansBannerTitle: { fontSize: 17, fontWeight: '800', color: '#245B2E' },
    plansBannerSubtitle: { fontSize: 12.5, color: '#4F7F57', marginTop: 2, lineHeight: 17 },

    // Sınıf Bahçesi giriş bandı
    gardenBanner: {
        flexDirection: 'row', alignItems: 'center', backgroundColor: '#EAFBF1', padding: 18, borderRadius: 22,
        marginTop: 8, gap: 14, borderWidth: 2, borderColor: '#BFEBD3',
        shadowColor: '#2e9e6b', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.1, shadowRadius: 8, elevation: 3,
    },
    gardenBannerEmoji: { fontSize: 34 },
    gardenBannerTitle: { fontSize: 17, fontWeight: '800', color: '#1f6b46' },
    gardenBannerSubtitle: { fontSize: 12.5, color: '#4d8a6c', marginTop: 2 },

    // Score Card
    scoreCard: { backgroundColor: '#fff', borderRadius: 20, padding: 18, marginBottom: 12, borderWidth: 2, borderColor: '#F0F0F0' },
    scoreHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 },
    scoreGame: { fontSize: 16, fontWeight: '600', color: '#333' },
    scoreDate: { fontSize: 13, color: '#999' },
    scoreStats: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: 14 },
    scoreStat: { alignItems: 'center' },
    scoreStatEmoji: { fontSize: 20, marginBottom: 4 },
    scoreStatValue: { fontSize: 20, fontWeight: '700', color: '#333' },
    errorText: { color: '#FF6B6B' },
    summaryCard: { backgroundColor: '#FFFFFF', borderRadius: 20, padding: 16, marginBottom: 14, borderWidth: 2, borderColor: '#FFE5E5', gap: 10 },
    summaryHeader: { gap: 2 },
    summaryTitle: { fontSize: 17, fontWeight: '800', color: '#333' },
    summaryHint: { fontSize: 12, color: '#888', fontWeight: '600' },
    summaryText: { fontSize: 14, lineHeight: 21, color: '#444' },
    summaryNote: { fontSize: 12, color: '#888', fontStyle: 'italic' },
    summaryError: { fontSize: 13, color: '#D64545', fontWeight: '600' },
    analyzeBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF0F0', padding: 12, borderRadius: 14, gap: 8 },
    analyzeBtnEmoji: { fontSize: 18 },
    analyzeBtnText: { fontSize: 15, fontWeight: '600', color: '#FF6B6B' },
    aiResult: { marginTop: 14, padding: 14, backgroundColor: '#F8F9FA', borderRadius: 14, borderLeftWidth: 4, borderLeftColor: '#4ECDC4' },
    aiResultTitle: { fontSize: 14, fontWeight: '600', color: '#333', marginBottom: 8 },
    aiResultText: { fontSize: 14, color: '#555', lineHeight: 22 },
    maarifBox: { marginBottom: 14, padding: 12, backgroundColor: '#F4F8FF', borderRadius: 14, borderWidth: 1, borderColor: '#DCE8FA', gap: 6 },
    maarifLabel: { fontSize: 11, fontWeight: '700', color: '#5B7BA8', letterSpacing: 0.3 },
    maarifTop: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    maarifCodeChip: { backgroundColor: '#1E5FB4', borderRadius: 10, paddingHorizontal: 9, paddingVertical: 3 },
    maarifCodeText: { color: '#fff', fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
    maarifAlan: { fontSize: 13, fontWeight: '700', color: '#2C4A73', flexShrink: 1 },
    maarifText: { fontSize: 13, color: '#44546A', lineHeight: 19 },

    // Modal
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', alignItems: 'center' },
    modalContent: { width: '90%', maxWidth: 380, backgroundColor: '#fff', borderRadius: 28, padding: 28, alignItems: 'center' },
    modalEmoji: { fontSize: 56, marginBottom: 12 },
    modalTitle: { fontSize: 22, fontWeight: '700', color: '#333', marginBottom: 8 },
    modalSubtitle: { fontSize: 14, color: '#888', marginBottom: 16 },
    modalInput: { width: '100%', backgroundColor: '#F8F8F8', borderRadius: 16, padding: 16, fontSize: 16, color: '#333', marginBottom: 16, borderWidth: 2, borderColor: '#F0F0F0' },
    modalBtnRow: { flexDirection: 'row', gap: 12, width: '100%' },
    modalCancelBtn: { flex: 1, padding: 16, borderRadius: 16, backgroundColor: '#F0F0F0', alignItems: 'center' },
    modalCancelText: { fontSize: 16, fontWeight: '600', color: '#666' },
    modalConfirmBtn: { flex: 1, padding: 16, borderRadius: 16, backgroundColor: '#FF6B6B', alignItems: 'center' },
    modalConfirmBtnDisabled: { opacity: 0.5 },
    modalConfirmText: { fontSize: 16, fontWeight: '600', color: '#fff' },

    // Search
    searchingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
    searchingText: { fontSize: 14, color: '#888' },
    previewCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E5FFE5', padding: 14, borderRadius: 16, gap: 12, marginBottom: 16, width: '100%' },
    previewEmoji: { fontSize: 24 },
    previewName: { fontSize: 16, fontWeight: '600', color: '#333' },
    previewAge: { fontSize: 13, color: '#666', marginTop: 2 },
    notFoundCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFE5E5', padding: 14, borderRadius: 16, gap: 12, marginBottom: 16, width: '100%' },
    notFoundEmoji: { fontSize: 24 },
    notFoundText: { fontSize: 14, color: '#D32F2F' },

    // Error Distribution Chart
    errorChartCard: { backgroundColor: '#fff', borderRadius: 20, padding: 20, borderWidth: 2, borderColor: '#F0F0F0' },
    errorBarRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, gap: 10 },
    errorBarLabel: { width: 100, flexShrink: 0 },
    errorBarGame: { fontSize: 12, fontWeight: '600', color: '#333' },
    errorBarCount: { fontSize: 10, color: '#999' },
    errorBarContainer: { flex: 1, height: 20, backgroundColor: '#F0F0F0', borderRadius: 10, overflow: 'hidden' },
    errorBar: { height: '100%', borderRadius: 10 },
    errorBarValue: { width: 50, alignItems: 'flex-end' },
    errorBarPercent: { fontSize: 14, fontWeight: '700', color: '#333' },
    errorLegend: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginTop: 20, gap: 16 },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    legendDot: { width: 12, height: 12, borderRadius: 6 },
    legendText: { fontSize: 12, color: '#666' },
    interventionHint: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#FFF3CD', padding: 14, borderRadius: 14, marginTop: 16, gap: 10 },
    interventionEmoji: { fontSize: 20 },
    interventionText: { flex: 1, fontSize: 13, color: '#856404', lineHeight: 20 },
});
