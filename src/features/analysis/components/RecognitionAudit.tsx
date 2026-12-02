import { SERIF } from '../../../theme';
import { StyleSheet, Text, View } from 'react-native';
import { recognitionAudit as audit } from '../data/recognitionAudit';

const groups = [['women', 'Women’s'], ['men', 'Men’s'], ['children', 'Children’s']] as const;

function Bar({ label, value }: { label: string; value: number }) {
  return <View style={s.barRow} accessible accessibilityLabel={`${label} clothing ${value} percent correct`}>
    <Text style={s.barLabel}>{label}</Text>
    <View style={s.track}><View style={[s.fill, { width: `${value}%` }]} /></View>
    <Text style={s.barValue}>{Math.round(value)}%</Text>
  </View>;
}

// Shows how the recognition inside FitCheck performs for different groups of clothing.
export function RecognitionAudit() {
  const values = groups.map(([key]) => audit[key]);
  const gap = Math.round((Math.max(...values) - Math.min(...values)) * 10) / 10;
  const widest = [...audit.rows].map((row) => ({ row, gap: Math.max(row.women, row.men, row.children) - Math.min(row.women, row.men, row.children) })).sort((a, b) => b.gap - a.gap)[0];
  return <View style={s.card}>
    <Text accessibilityRole="header" style={s.title}>Is FitCheck fair to everyone’s clothes?</Text>
    <Text style={s.body}>We tested FitCheck’s own recognition on clothes it had never seen and compared the results for women’s, men’s and children’s clothing.</Text>
    <View style={s.headline}><Text style={s.big}>{Math.round(audit.overall)}%</Text><Text style={s.bigLabel}>of clothing details were right overall</Text></View>
    {groups.map(([key, label]) => <Bar key={key} label={label} value={audit[key]} />)}
    <Text style={s.body}>The gap between groups is {gap} points. Women’s clothing scores lowest, and the biggest difference is {widest.row.label.toLowerCase()} ({Math.round(widest.gap)} points).</Text>
    <View style={s.table}>
      {audit.rows.map((row) => <View key={row.id} style={s.tableRow}><Text style={s.tableLabel}>{row.label}</Text><Text style={s.tableValue}>{Math.round(row.overall)}%</Text><Text style={s.tableSmall}>{row.photos.toLocaleString()} photos</Text></View>)}
    </View>
    <Text style={s.note}>Not measured: skin tone and body type. The test photos have no people in them. Tested {audit.testedAt}. {audit.source}.</Text>
  </View>;
}
const s = StyleSheet.create({
  card: { borderWidth: 1, borderColor: '#D9DCD1', borderRadius: 14, backgroundColor: '#FFFFFF', padding: 20, gap: 12 },
  title: { fontFamily: SERIF, fontSize: 24, lineHeight: 30, color: '#243528' },
  body: { color: '#4F594F', fontSize: 14, lineHeight: 21 },
  headline: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 10 },
  big: { fontSize: 44, fontWeight: '800', color: '#27483C' },
  bigLabel: { flexShrink: 1, fontSize: 14, color: '#4F594F' },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  barLabel: { width: 82, fontSize: 14, color: '#243528', fontWeight: '600' },
  track: { flex: 1, height: 14, borderRadius: 7, backgroundColor: '#E8EDDF', overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: '#27483C' },
  barValue: { width: 44, textAlign: 'right', fontSize: 14, fontWeight: '700', color: '#243528' },
  table: { borderTopWidth: 1, borderColor: '#E6E7DF' },
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: 1, borderColor: '#E6E7DF' },
  tableLabel: { flex: 1, fontSize: 14, color: '#243528' },
  tableValue: { fontSize: 14, fontWeight: '700', color: '#27483C' },
  tableSmall: { width: 96, textAlign: 'right', fontSize: 12, color: '#61675F' },
  note: { color: '#61675F', fontSize: 12, lineHeight: 18 },
});
