import { SERIF } from '../../../theme';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import BackLink from '../../../components/BackLink';
import { BiasDetectionCard } from '../components/BiasDetectionCard';
import { RecognitionAudit } from '../components/RecognitionAudit';
import { MetricRow } from '../components/MetricRow';
import { buildAccuracyReport } from '../services/accuracyReport';
import { colors } from '../theme';
import { AccuracyDimension, AccuracyReport } from '../types/accuracy';
import { BiasImageInput, SavedBiasAnalysis } from '../types/bias';

type TaggingAccuracyReportScreenProps = { report: AccuracyReport; initialImage?: BiasImageInput | null };

const dimensionSymbols: Record<AccuracyDimension['id'], string> = {
  categories: '◇', patterns: '≋', skinTones: '◐', bodyTypes: '⌁',
};

const emptyDimensionMessages: Record<AccuracyDimension['id'], string> = {
  categories: 'Check a photo above, then tap Right or Wrong.',
  patterns: 'Check a photo above, then tap Right or Wrong.',
  skinTones: 'Analyze a new photo to generate a rubric-based skin-tone recognition-risk assessment.',
  bodyTypes: 'Confirm the clothing category and optionally select a device-only body-type evaluation group.',
};

export function TaggingAccuracyReportScreen({ report: baseReport, initialImage }: TaggingAccuracyReportScreenProps) {
  const [selectedId, setSelectedId] = useState<AccuracyDimension['id']>('categories');
  const [analyses, setAnalyses] = useState<SavedBiasAnalysis[]>([]);
  const intro = useState(() => new Animated.Value(0))[0];
  const report = useMemo(() => buildAccuracyReport(baseReport, analyses), [analyses, baseReport]);
  const selectedDimension = report.dimensions.find((dimension) => dimension.id === selectedId) ?? report.dimensions[0];
  const latestAnalysis = analyses[0];
  const latestDimension = useMemo(() => {
    if (!latestAnalysis) return null;
    const review = latestAnalysis.recognitionReview;
    if (selectedId === 'categories') {
      const confidence = latestAnalysis.result.recognition?.categoryConfidence;
      return {
        label: 'LATEST PHOTO',
        value: confidence === undefined
          ? (latestAnalysis.result.recognition?.garmentCategory ?? 'Unclear')
          : `${latestAnalysis.result.recognition?.garmentCategory ?? 'Unclear'} · ${confidence}% sure`,
        status: review?.verdict === 'correct' ? 'YOU SAID RIGHT' : review?.verdict === 'incorrect' ? 'YOU SAID WRONG' : 'NOT REVIEWED',
      };
    }
    if (selectedId === 'patterns') {
      const confidence = latestAnalysis.result.recognition?.patternConfidence;
      return {
        label: 'LATEST PHOTO',
        value: confidence === undefined
          ? (latestAnalysis.result.recognition?.pattern ?? 'Unclear')
          : `${latestAnalysis.result.recognition?.pattern ?? 'Unclear'} · ${confidence}% confidence`,
        status: review?.patternVerdict === 'correct'
          ? 'YOU SAID RIGHT'
          : review?.patternVerdict === 'incorrect'
            ? 'YOU SAID WRONG'
            : confidence !== undefined && confidence < 50
              ? 'CHECK'
              : 'NOT REVIEWED',
      };
    }
    if (selectedId === 'skinTones') {
      const assessment = latestAnalysis.result.skinToneAssessment;
      const toneBand = assessment?.visibleToneBand && assessment.visibleToneBand !== 'unclear'
        ? `${assessment.visibleToneBand.charAt(0).toUpperCase()}${assessment.visibleToneBand.slice(1)} visible tone`
        : 'Visible tone unclear';
      return {
        label: `LATEST SKIN-TONE ASSESSMENT · ${toneBand.toUpperCase()}`,
        value: assessment?.riskScore === null || assessment?.riskScore === undefined
          ? 'Evidence limited'
          : `${assessment.riskScore}/100 risk`,
        detail: assessment?.explanation,
        status: assessment?.status === 'low_risk'
          ? 'LOW RISK'
          : assessment?.status === 'potential_concern'
            ? 'POTENTIAL'
            : 'LIMITED',
      };
    }
    const assessment = latestAnalysis.result.bodyTypeAssessment;
    const group = assessment?.visibleGroup && assessment.visibleGroup !== 'unclear'
      ? `${assessment.visibleGroup.charAt(0).toUpperCase()}${assessment.visibleGroup.slice(1)}`
      : 'Unclear from this image';
    return {
      label: 'LATEST IMAGE-ONLY BODY-TYPE RESULT',
      value: assessment ? `${group} · ${assessment.confidence}% confidence` : (review?.bodyTypeGroup ?? 'Unclear from this image'),
      detail: assessment?.explanation,
      status: review?.bodyTypeGroup
        ? 'USER CONFIRMED'
        : assessment && assessment.confidence >= 50 && assessment.visibleGroup !== 'unclear'
          ? 'AI RATING'
          : 'CHECK',
    };
  }, [latestAnalysis, selectedId]);
  const hasTests = analyses.length > 0 && report.overallAccuracy !== null;
  useEffect(() => {
    Animated.timing(intro, { toValue: 1, duration: 650, useNativeDriver: true }).start();
  }, [intro]);

  if (!selectedDimension) return null;

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Animated.View style={{ opacity: intro, transform: [{ translateY: intro.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }}>
            <BackLink />
            <Text accessibilityRole="header" style={styles.pageTitle}>Fairness check</Text>
            <Text style={styles.pageIntro}>See how well FitCheck recognizes different clothes, then check a photo of your own.</Text>
            <RecognitionAudit />

            <BiasDetectionCard initialImage={initialImage} onAnalysesChange={setAnalyses} />

            <View style={styles.exploreHeader}>
              <View style={{ flex: 1 }}><Text style={styles.sectionTitle}>Your own checks</Text>
                <Text style={styles.pageIntro}>{hasTests ? `${report.totalPhotos} ${report.totalPhotos === 1 ? 'photo' : 'photos'} checked. FitCheck was ${report.overallAccuracy}% sure on average. Being sure is not the same as being right, so your reviews below are what count.` : 'Check a photo above, then say whether FitCheck got it right. Your answers add up here.'}</Text></View>
            </View>

            <ScrollView contentContainerStyle={styles.dimensionRail} horizontal showsHorizontalScrollIndicator={false}>
              {report.dimensions.filter((dimension) => dimension.id === 'categories' || dimension.id === 'patterns').map((dimension) => {
                const selected = dimension.id === selectedId;
                return (
                  <Pressable
                    accessibilityRole="button" accessibilityState={{ selected }} key={dimension.id}
                    onPress={() => setSelectedId(dimension.id)}
                    style={({ pressed }) => [styles.dimensionButton, selected && styles.dimensionButtonSelected, pressed && styles.dimensionPressed]}
                  >
                    <Text style={[styles.dimensionSymbol, selected && styles.dimensionSymbolSelected]}>{dimensionSymbols[dimension.id]}</Text>
                    <Text style={[styles.dimensionLabel, selected && styles.dimensionLabelSelected]}>{dimension.title === 'Clothing categories' ? 'Types' : dimension.title}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <LinearGradient colors={['#1A291F', '#243528']} end={{ x: 1, y: 1 }} start={{ x: 0, y: 0 }} style={styles.signalPanel}>
              <View style={styles.signalPanelHeader}>
                <View>
                  <Text style={styles.signalTitle}>{selectedDimension.title}</Text>
                  <Text style={styles.signalDescription}>{selectedDimension.description}</Text>
                </View>
                <View style={styles.signalMark}><Text style={styles.signalMarkText}>{dimensionSymbols[selectedDimension.id]}</Text></View>
              </View>
              {latestDimension ? (
                <View style={styles.latestDimensionCard}>
                  <View style={styles.latestDimensionCopy}>
                    <Text style={styles.latestDimensionLabel}>{latestDimension.label}</Text>
                    <Text style={styles.latestDimensionValue}>{latestDimension.value}</Text>
                    {'detail' in latestDimension && latestDimension.detail
                      ? <Text style={styles.latestDimensionDetail}>{latestDimension.detail}</Text>
                      : null}
                  </View>
                  <View style={[
                    styles.latestDimensionPill,
                    (latestDimension.status === 'YOU SAID WRONG' || latestDimension.status === 'POTENTIAL' || latestDimension.status === 'CHECK') && styles.latestDimensionPillFlagged,
                  ]}>
                    <Text style={[
                      styles.latestDimensionStatus,
                      (latestDimension.status === 'YOU SAID WRONG' || latestDimension.status === 'POTENTIAL' || latestDimension.status === 'CHECK') && styles.latestDimensionStatusFlagged,
                    ]}>{latestDimension.status}</Text>
                  </View>
                </View>
              ) : null}
              <View style={styles.metrics} key={selectedDimension.id}>
                {selectedDimension.metrics.length > 0 ? selectedDimension.metrics.map((metric) => (
                  <MetricRow key={metric.id} lowAccuracyThreshold={report.lowAccuracyThreshold} metric={metric} />
                )) : (
                  <View style={styles.emptyMetrics}>
                    <Text style={styles.emptyMetricsTitle}>Nothing here yet</Text>
                    <Text style={styles.emptyMetricsBody}>{emptyDimensionMessages[selectedDimension.id]}</Text>
                  </View>
                )}
              </View>
              {selectedDimension.metrics.length > 0 ? <View style={styles.legend}>
                <View style={styles.legendItem}><View style={styles.goodLegendDot} /><Text style={styles.legendText}>On target</Text></View>
                <View style={styles.legendItem}><View style={styles.lowLegendDot} /><Text style={styles.legendText}>Below {report.lowAccuracyThreshold}% watch line</Text></View>
              </View> : null}
            </LinearGradient>

          </Animated.View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  pageTitle: { fontFamily: SERIF, fontSize: 36, color: colors.ink, marginTop: 6 },
  pageIntro: { color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: 6, marginBottom: 14 },
  screen: { flex: 1, overflow: 'hidden' },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 12, paddingBottom: 48 },
  exploreHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 25, paddingHorizontal: 2 },
  sectionTitle: { marginTop: 4, color: colors.ink, fontSize: 20, fontWeight: '900', letterSpacing: -0.5 },
  dimensionRail: { gap: 8, paddingVertical: 13, paddingRight: 12 },
  dimensionButton: { minWidth: 95, flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderColor: '#E0EBE4', borderRadius: 999, backgroundColor: 'rgba(255, 255, 255,0.72)', paddingHorizontal: 12, paddingVertical: 10 },
  dimensionButtonSelected: { borderColor: colors.midnight, backgroundColor: colors.midnight },
  dimensionPressed: { opacity: 0.75, transform: [{ scale: 0.97 }] },
  dimensionSymbol: { color: colors.violet, fontSize: 15, fontWeight: '800' },
  dimensionSymbolSelected: { color: colors.electric },
  dimensionLabel: { color: colors.muted, fontSize: 13, fontWeight: '800' },
  dimensionLabelSelected: { color: colors.surface },
  signalPanel: { borderRadius: 27, padding: 16, overflow: 'hidden' },
  signalPanelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 7, paddingBottom: 8 },
  signalTitle: { color: colors.surface, fontSize: 17, fontWeight: '900' },
  signalDescription: { maxWidth: 255, marginTop: 4, color: '#D3DBD0', fontSize: 13, lineHeight: 19 },
  signalMark: { width: 37, height: 37, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#33513D', borderRadius: 13, backgroundColor: '#223629' },
  signalMarkText: { color: colors.electric, fontSize: 17 },
  latestDimensionCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginHorizontal: 1, marginTop: 5, marginBottom: 9, borderWidth: 1, borderColor: 'rgba(185, 211, 194,0.16)', borderRadius: 15, backgroundColor: 'rgba(185, 211, 194,0.06)', paddingHorizontal: 12, paddingVertical: 11 },
  latestDimensionCopy: { flex: 1 },
  latestDimensionLabel: { color: '#D3DBD0', fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  latestDimensionValue: { marginTop: 4, color: colors.surface, fontSize: 13, fontWeight: '900' },
  latestDimensionDetail: { marginTop: 5, color: '#8CA494', fontSize: 12, lineHeight: 19 },
  latestDimensionPill: { borderRadius: 999, backgroundColor: 'rgba(185, 211, 194,0.12)', paddingHorizontal: 8, paddingVertical: 6 },
  latestDimensionPillFlagged: { backgroundColor: 'rgba(255, 145, 112,0.14)' },
  latestDimensionStatus: { color: colors.electric, fontSize: 11, fontWeight: '900', letterSpacing: 0.5 },
  latestDimensionStatusFlagged: { color: colors.amber },
  metrics: { marginTop: 3 },
  emptyMetrics: { alignItems: 'center', marginTop: 8, borderWidth: 1, borderColor: '#2E4837', borderRadius: 17, backgroundColor: 'rgba(255, 255, 255,0.035)', paddingHorizontal: 20, paddingVertical: 24 },
  emptyMetricsTitle: { color: colors.surface, fontSize: 13, fontWeight: '900' },
  emptyMetricsBody: { marginTop: 5, color: '#D3DBD0', fontSize: 13, lineHeight: 19, textAlign: 'center' },
  legend: { flexDirection: 'row', gap: 16, borderTopWidth: 1, borderTopColor: 'rgba(255, 255, 255,0.07)', marginTop: 4, paddingHorizontal: 8, paddingTop: 13 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  goodLegendDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.electric },
  lowLegendDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.amber },
  legendText: { color: '#D3DBD0', fontSize: 12, fontWeight: '700' },
});
