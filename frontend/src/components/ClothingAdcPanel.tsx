import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  loadClothingAdcHistory,
  loadClothingAdcSample,
  loadClothingAdcStatus,
  runClothingAdcEvaluation,
  saveClothingAdcEvaluation,
} from '../services/clothingAdc';
import { colors } from '../theme';
import { ClothingAdcEvaluation, ClothingAdcSample, ClothingAdcStatus, ClothingAdcRow } from '../types/clothingAdc';

type Props = { onEvaluationChange: (evaluation: ClothingAdcEvaluation | null) => void };

const attributes = ['category', 'color', 'material', 'pattern'] as const;

function labelValue(value: string | null) {
  return value ?? 'Missing label';
}

function DatasetImage({ row }: { row: ClothingAdcRow }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={styles.imageCard}>
      {row.imageUrl && !failed ? (
        <Image onError={() => setFailed(true)} resizeMode="cover" source={{ uri: row.imageUrl }} style={styles.image} />
      ) : (
        <View style={[styles.image, styles.imageFallback]}><Text style={styles.imageFallbackText}>IMAGE UNAVAILABLE</Text></View>
      )}
      <Text numberOfLines={1} style={styles.imageId}>#{row.id}</Text>
      <View style={styles.labelGrid}>
        <Text style={styles.label}><Text style={styles.labelKey}>TYPE </Text>{labelValue(row.labels.category)}</Text>
        <Text style={styles.label}><Text style={styles.labelKey}>COLOR </Text>{labelValue(row.labels.color)}</Text>
        <Text style={styles.label}><Text style={styles.labelKey}>FABRIC </Text>{labelValue(row.labels.material)}</Text>
        <Text style={styles.label}><Text style={styles.labelKey}>PATTERN </Text>{labelValue(row.labels.pattern)}</Text>
      </View>
    </View>
  );
}

export function ClothingAdcPanel({ onEvaluationChange }: Props) {
  const [sample, setSample] = useState<ClothingAdcSample | null>(null);
  const [status, setStatus] = useState<ClothingAdcStatus | null>(null);
  const [evaluation, setEvaluation] = useState<ClothingAdcEvaluation | null>(null);
  const [historyCount, setHistoryCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evaluationError, setEvaluationError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextSample, nextStatus, history] = await Promise.all([
        loadClothingAdcSample(), loadClothingAdcStatus(), loadClothingAdcHistory(),
      ]);
      setSample(nextSample);
      setStatus(nextStatus);
      setHistoryCount(history.length);
      setEvaluation(history[0] ?? null);
      onEvaluationChange(history[0] ?? null);
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'The dataset could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const runEvaluation = async () => {
    setRunning(true);
    setEvaluationError(null);
    try {
      const result = await runClothingAdcEvaluation();
      const history = await saveClothingAdcEvaluation(result);
      setEvaluation(result);
      setHistoryCount(history.length);
      onEvaluationChange(result);
    } catch (nextError) {
      setEvaluationError(nextError instanceof Error ? nextError.message : 'The evaluation could not be completed.');
    } finally {
      setRunning(false);
    }
  };

  const lowGroups = useMemo(() => {
    if (!evaluation) return [];
    return attributes.flatMap((attribute) => evaluation.attributes[attribute].groups
      .filter((group) => group.accuracy < 75)
      .map((group) => ({ ...group, attribute })));
  }, [evaluation]);

  return (
    <LinearGradient colors={['#17152E', '#111126']} end={{ x: 1, y: 1 }} start={{ x: 0, y: 0 }} style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>REAL DATASET EVALUATION</Text>
          <Text style={styles.title}>ClothingADC signal lab</Text>
          <Text style={styles.subtitle}>A server-fetched 100-image sample. The full 99.6 GB dataset is never downloaded.</Text>
        </View>
        <View style={styles.realPill}><Text style={styles.realPillText}>HF · LIVE</Text></View>
      </View>

      {loading ? (
        <View style={styles.stateBox}><ActivityIndicator color={colors.electric} /><Text style={styles.stateText}>Loading 100 real clothing records…</Text></View>
      ) : error ? (
        <View style={styles.stateBox}><Text style={styles.errorText}>{error}</Text><Pressable onPress={() => void load()} style={styles.retry}><Text style={styles.retryText}>Retry dataset</Text></Pressable></View>
      ) : sample ? (
        <>
          <View style={styles.datasetMeta}>
            <View><Text style={styles.metaValue}>{sample.returnedCount}</Text><Text style={styles.metaLabel}>IMAGES LOADED</Text></View>
            <View><Text style={styles.metaValue}>4</Text><Text style={styles.metaLabel}>LABEL FIELDS</Text></View>
            <View><Text style={styles.metaValue}>{sample.split.toUpperCase()}</Text><Text style={styles.metaLabel}>SPLIT</Text></View>
          </View>
          <Text style={styles.warning}>Train labels are web-collected and noisy. CC BY 4.0 applies to the dataset; source images retain original licenses.</Text>
          {sample.apiSource === 'first-rows-fallback' ? <Text style={styles.fallback}>Hugging Face /rows was unavailable, so the official /first-rows response supplied the same initial sample.</Text> : null}
          <ScrollView contentContainerStyle={styles.imageRail} horizontal showsHorizontalScrollIndicator={false}>
            {sample.rows.map((row) => <DatasetImage key={`${row.id}-${row.rowIndex}`} row={row} />)}
          </ScrollView>
        </>
      ) : null}

      <View style={styles.evaluateBox}>
        <View style={styles.evaluateTop}>
          <View style={styles.evaluateCopy}>
            <Text style={styles.evaluateTitle}>Independent vision evaluation</Text>
            <Text style={styles.evaluateBody}>{status?.evaluationConfigured
              ? `${status.modelName} is configured through the ${status.provider === 'custom' ? 'local custom-model service' : 'temporary Gemini fallback'}. Ground-truth labels are never sent to the model.`
              : 'The local custom model is not ready. Train it, place its saved artifacts in ml/artifacts, and start the inference service.'}</Text>
          </View>
          <View style={[styles.modelDot, status?.evaluationConfigured && styles.modelDotLive]} />
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={!status?.evaluationConfigured || loading || running}
          onPress={() => void runEvaluation()}
          style={({ pressed }) => [styles.runButton, (!status?.evaluationConfigured || loading || running) && styles.runButtonDisabled, pressed && styles.pressed]}
        >
          <LinearGradient colors={['#8A5CFF', '#6FDDF5']} end={{ x: 1, y: 0 }} start={{ x: 0, y: 0 }} style={styles.runGradient}>
            {running ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.runText}>✦ Run Evaluation · 100 Images</Text>}
          </LinearGradient>
        </Pressable>
        {running ? <Text style={styles.runningNote}>Classifying real images can take several minutes. Partial failures will be reported, never replaced with fake scores.</Text> : null}
        {evaluationError ? <Text style={styles.errorText}>{evaluationError}</Text> : null}
      </View>

      {evaluation ? (
        <View style={styles.results}>
          <View style={styles.resultsHeader}>
            <View><Text style={styles.resultsEyebrow}>LATEST SAVED RUN</Text><Text style={styles.resultsTitle}>{evaluation.overallAccuracy ?? '—'}% overall accuracy</Text></View>
            <Text style={styles.history}>{historyCount} SAVED</Text>
          </View>
          <View style={styles.scoreGrid}>
            {attributes.map((attribute) => {
              const metric = evaluation.attributes[attribute];
              const low = metric.accuracy !== null && metric.accuracy < 75;
              return <View key={attribute} style={[styles.scoreCard, low && styles.scoreCardLow]}>
                <Text style={styles.scoreName}>{attribute.toUpperCase()}</Text>
                <Text style={[styles.scoreValue, low && styles.scoreValueLow]}>{metric.accuracy ?? '—'}%</Text>
                <Text style={styles.scoreCount}>{metric.correct}/{metric.compared} correct</Text>
                <View style={styles.track}><View style={[styles.fill, low && styles.fillLow, { width: `${metric.accuracy ?? 0}%` }]} /></View>
              </View>;
            })}
          </View>
          <View style={styles.qualityGrid}>
            <View style={styles.qualityItem}><Text style={styles.qualityValue}>{evaluation.overallPrecision ?? '—'}%</Text><Text style={styles.qualityLabel}>MACRO PRECISION</Text></View>
            <View style={styles.qualityItem}><Text style={styles.qualityValue}>{evaluation.overallRecall ?? '—'}%</Text><Text style={styles.qualityLabel}>MACRO RECALL</Text></View>
            <View style={styles.qualityItem}><Text style={styles.qualityValue}>{evaluation.overallF1 ?? '—'}%</Text><Text style={styles.qualityLabel}>MACRO F1</Text></View>
          </View>
          <Text style={styles.completion}>{evaluation.completedCount}/{evaluation.sampleCount} images classified · {evaluation.failedCount} incomplete and excluded · exact normalized label match</Text>
          {lowGroups.length > 0 ? <View style={styles.lowGroupBox}><Text style={styles.lowGroupTitle}>LOWER-ACCURACY CLOTHING GROUPS</Text>{lowGroups.slice(0, 6).map((group) => <Text key={`${group.attribute}-${group.label}`} style={styles.lowGroupText}>{group.attribute} · {group.label}: {group.accuracy}% ({group.sampleCount})</Text>)}</View> : null}
          <Text style={styles.fairness}>{evaluation.fairnessScope}</Text>
        </View>
      ) : (
        <View style={styles.noResults}><Text style={styles.noResultsTitle}>No dataset evaluation completed</Text><Text style={styles.noResultsBody}>Scores appear only after the configured vision model produces real predictions.</Text></View>
      )}
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  panel: { marginTop: 18, borderRadius: 25, padding: 16, overflow: 'hidden' },
  header: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', justifyContent: 'space-between' },
  headerCopy: { flex: 1 }, eyebrow: { color: colors.electric, fontSize: 8, fontWeight: '900', letterSpacing: 1.3 },
  title: { marginTop: 5, color: '#FFFFFF', fontSize: 21, fontWeight: '900', letterSpacing: -0.5 },
  subtitle: { marginTop: 6, color: '#9A94AE', fontSize: 10, lineHeight: 15 },
  realPill: { borderWidth: 1, borderColor: 'rgba(141,231,255,0.35)', borderRadius: 999, backgroundColor: 'rgba(141,231,255,0.10)', paddingHorizontal: 9, paddingVertical: 6 },
  realPillText: { color: colors.electric, fontSize: 7, fontWeight: '900', letterSpacing: 0.8 },
  stateBox: { minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 18 }, stateText: { color: '#BDB7D0', fontSize: 11 },
  errorText: { marginTop: 9, color: colors.amber, fontSize: 10, lineHeight: 15, textAlign: 'center' },
  retry: { borderRadius: 11, backgroundColor: '#2B2650', paddingHorizontal: 14, paddingVertical: 9 }, retryText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' },
  datasetMeta: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', borderRadius: 16, paddingVertical: 12 },
  metaValue: { color: '#FFFFFF', fontSize: 16, fontWeight: '900', textAlign: 'center' }, metaLabel: { marginTop: 2, color: '#7F7897', fontSize: 7, fontWeight: '900', letterSpacing: 0.65 },
  warning: { marginTop: 12, color: '#D4B9A9', fontSize: 9, lineHeight: 14 }, fallback: { marginTop: 5, color: '#8F89A2', fontSize: 8, lineHeight: 12 },
  imageRail: { gap: 10, paddingVertical: 14, paddingRight: 12 }, imageCard: { width: 154, borderWidth: 1, borderColor: 'rgba(255,255,255,0.09)', borderRadius: 16, backgroundColor: '#1C1936', overflow: 'hidden' },
  image: { width: '100%', height: 132, backgroundColor: '#26223F' }, imageFallback: { alignItems: 'center', justifyContent: 'center', padding: 12 }, imageFallbackText: { color: '#716B87', fontSize: 8, fontWeight: '900', textAlign: 'center' },
  imageId: { marginTop: 9, paddingHorizontal: 10, color: colors.electric, fontSize: 8, fontWeight: '900' }, labelGrid: { gap: 4, padding: 10 },
  label: { color: '#DCD7E8', fontSize: 8, lineHeight: 11 }, labelKey: { color: '#79738E', fontWeight: '900' },
  evaluateBox: { marginTop: 4, borderWidth: 1, borderColor: 'rgba(162,124,255,0.24)', borderRadius: 17, backgroundColor: 'rgba(162,124,255,0.07)', padding: 13 },
  evaluateTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 }, evaluateCopy: { flex: 1 }, evaluateTitle: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' }, evaluateBody: { marginTop: 5, color: '#9A94AE', fontSize: 9, lineHeight: 14 },
  modelDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#665F76' }, modelDotLive: { backgroundColor: colors.electric, shadowColor: colors.electric, shadowOpacity: 1, shadowRadius: 7 },
  runButton: { marginTop: 12, borderRadius: 13, overflow: 'hidden' }, runButtonDisabled: { opacity: 0.42 }, runGradient: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }, runText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' }, pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  runningNote: { marginTop: 9, color: '#AFA8C2', fontSize: 8, lineHeight: 12, textAlign: 'center' },
  results: { marginTop: 14 }, resultsHeader: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }, resultsEyebrow: { color: colors.electric, fontSize: 7, fontWeight: '900', letterSpacing: 1 }, resultsTitle: { marginTop: 4, color: '#FFFFFF', fontSize: 18, fontWeight: '900' }, history: { color: '#7E7891', fontSize: 7, fontWeight: '900' },
  scoreGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }, scoreCard: { width: '48%', flexGrow: 1, borderWidth: 1, borderColor: 'rgba(141,231,255,0.18)', borderRadius: 14, padding: 11, backgroundColor: 'rgba(141,231,255,0.05)' }, scoreCardLow: { borderColor: 'rgba(255,139,106,0.28)', backgroundColor: 'rgba(255,139,106,0.06)' },
  scoreName: { color: '#8C86A0', fontSize: 7, fontWeight: '900', letterSpacing: 0.7 }, scoreValue: { marginTop: 4, color: colors.electric, fontSize: 23, fontWeight: '900' }, scoreValueLow: { color: colors.amber }, scoreCount: { color: '#8C86A0', fontSize: 8 }, track: { marginTop: 8, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' }, fill: { height: 4, backgroundColor: colors.electric }, fillLow: { backgroundColor: colors.amber },
  qualityGrid: { flexDirection: 'row', gap: 7, marginTop: 9 }, qualityItem: { flex: 1, alignItems: 'center', borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.045)', paddingVertical: 9 }, qualityValue: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' }, qualityLabel: { marginTop: 3, color: '#7E7891', fontSize: 6, fontWeight: '900', letterSpacing: 0.5 },
  completion: { marginTop: 10, color: '#8C86A0', fontSize: 8, lineHeight: 12 }, lowGroupBox: { marginTop: 12, borderRadius: 13, backgroundColor: 'rgba(255,139,106,0.07)', padding: 11 }, lowGroupTitle: { color: colors.amber, fontSize: 7, fontWeight: '900', letterSpacing: 0.7 }, lowGroupText: { marginTop: 5, color: '#E3D9E3', fontSize: 9 },
  fairness: { marginTop: 12, borderLeftWidth: 2, borderLeftColor: colors.lavender, paddingLeft: 9, color: '#AAA4B9', fontSize: 9, lineHeight: 14 },
  noResults: { marginTop: 14, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 15, padding: 16 }, noResultsTitle: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' }, noResultsBody: { marginTop: 5, color: '#8C86A0', fontSize: 9, lineHeight: 14, textAlign: 'center' },
});
