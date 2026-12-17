import React from 'react';
import { Text, View, StyleProp, TextStyle } from 'react-native';
import { aiMetniSatirlari } from '../lib/aiMetin';

/**
 * Yapay zekâ metnini ekranda okunur gösterir: "###" başlıkları kalın satır,
 * "- " maddeleri "•", "**x**" kalın yazı olur. Ham işaretler kullanıcıya görünmez.
 */
export default function AiMetin({ text, style }: { text: string; style?: StyleProp<TextStyle> }) {
    const satirlar = aiMetniSatirlari(text);
    return (
        <View>
            {satirlar.map((s, i) => {
                if (s.tur === 'bos') return <View key={i} style={{ height: 8 }} />;
                const govde = s.parcalar.map((p, j) => (
                    <Text key={j} style={p.kalin ? { fontWeight: '700' } : undefined}>{p.metin}</Text>
                ));
                if (s.tur === 'baslik') {
                    return (
                        <Text key={i} style={[style, { fontWeight: '700', marginTop: 6 }]}>{govde}</Text>
                    );
                }
                if (s.tur === 'madde') {
                    return (
                        <View key={i} style={{ flexDirection: 'row', paddingLeft: 4 }}>
                            <Text style={style}>{'•  '}</Text>
                            <Text style={[style, { flex: 1 }]}>{govde}</Text>
                        </View>
                    );
                }
                return <Text key={i} style={style}>{govde}</Text>;
            })}
        </View>
    );
}
