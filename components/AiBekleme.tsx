import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

/**
 * Yapay zekâ raporu hazırlanırken (yaklaşık 30-45 sn) velinin beklemesini eğlenceli kılar:
 * sırayla zıplayan emojiler, dönen durum mesajları ve yavaşça dolan bir çubuk.
 * Çubuk yalnızca bir oyalama göstergesidir: hiçbir zaman %92'yi geçmez, rapor gelince bileşen kalkar.
 */
const EMOJILER = ['🧩', '🎨', '🧠', '📚', '⭐'];
const MESAJ_ANAHTARLARI = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'];
const IPUCU_ANAHTARLARI = ['ip1', 'ip2', 'ip3'];
const MESAJ_SURESI_MS = 5500;
const CUBUK_SURESI_MS = 45000;

export default function AiBekleme() {
    const { t } = useTranslation();
    const native = Platform.OS !== 'web';

    const ziplama = useRef(EMOJILER.map(() => new Animated.Value(0))).current;
    const cubuk = useRef(new Animated.Value(0)).current;
    const solma = useRef(new Animated.Value(1)).current;
    const [mesajNo, setMesajNo] = useState(0);
    const [ipucuNo, setIpucuNo] = useState(0);

    // Emojiler sırayla zıplar.
    useEffect(() => {
        const anim = Animated.loop(
            Animated.stagger(
                140,
                ziplama.map(v =>
                    Animated.sequence([
                        Animated.timing(v, { toValue: 1, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: native }),
                        Animated.timing(v, { toValue: 0, duration: 320, easing: Easing.bounce, useNativeDriver: native }),
                        Animated.delay(900),
                    ]),
                ),
            ),
        );
        anim.start();
        return () => anim.stop();
    }, [ziplama, native]);

    // Çubuk yavaşça dolar (width yüzdesi native sürücüyle çalışmaz).
    useEffect(() => {
        const anim = Animated.timing(cubuk, { toValue: 0.92, duration: CUBUK_SURESI_MS, easing: Easing.out(Easing.cubic), useNativeDriver: false });
        anim.start();
        return () => anim.stop();
    }, [cubuk]);

    // Mesaj dönüşü: önce söner, metin değişir, tekrar belirir. Son mesajda durur.
    useEffect(() => {
        const id = setInterval(() => {
            Animated.timing(solma, { toValue: 0, duration: 220, useNativeDriver: native }).start(() => {
                setMesajNo(n => Math.min(n + 1, MESAJ_ANAHTARLARI.length - 1));
                setIpucuNo(n => (n + 1) % IPUCU_ANAHTARLARI.length);
                Animated.timing(solma, { toValue: 1, duration: 260, useNativeDriver: native }).start();
            });
        }, MESAJ_SURESI_MS);
        return () => clearInterval(id);
    }, [solma, native]);

    const cubukGenislik = cubuk.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

    return (
        <View style={styles.kart} accessibilityRole="progressbar" accessibilityLabel={t('veli.bekle.baslik')}>
            <View style={styles.emojiSatiri}>
                {EMOJILER.map((e, i) => (
                    <Animated.Text
                        key={e}
                        style={[
                            styles.emoji,
                            { transform: [{ translateY: ziplama[i].interpolate({ inputRange: [0, 1], outputRange: [0, -16] }) }] },
                        ]}
                    >
                        {e}
                    </Animated.Text>
                ))}
            </View>
            <Text style={styles.baslik}>{t('veli.bekle.baslik')}</Text>
            <Animated.View style={{ opacity: solma, minHeight: 44, alignItems: 'center' }}>
                <Text style={styles.mesaj}>{t(`veli.bekle.${MESAJ_ANAHTARLARI[mesajNo]}`)}</Text>
                <Text style={styles.ipucu}>{t(`veli.bekle.${IPUCU_ANAHTARLARI[ipucuNo]}`)}</Text>
            </Animated.View>
            <View style={styles.cubukZemin}>
                <Animated.View style={[styles.cubukDolgu, { width: cubukGenislik }]} />
            </View>
            <Text style={styles.sure}>{t('veli.bekle.sure')}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    kart: { marginTop: 14, padding: 16, borderRadius: 16, backgroundColor: '#F6EEFB', alignItems: 'center' },
    emojiSatiri: { flexDirection: 'row', gap: 10, height: 44, alignItems: 'flex-end', marginBottom: 6 },
    emoji: { fontSize: 28 },
    baslik: { fontSize: 15, fontWeight: '700', color: '#5B2A86', marginBottom: 6 },
    mesaj: { fontSize: 14, color: '#4A3A5C', textAlign: 'center' },
    ipucu: { fontSize: 12, color: '#7A6A8C', textAlign: 'center', marginTop: 6 },
    cubukZemin: { alignSelf: 'stretch', height: 8, borderRadius: 4, backgroundColor: '#E4D3F2', overflow: 'hidden', marginTop: 12 },
    cubukDolgu: { height: 8, borderRadius: 4, backgroundColor: '#9C27B0' },
    sure: { fontSize: 11, color: '#8A7A9C', marginTop: 8 },
});
