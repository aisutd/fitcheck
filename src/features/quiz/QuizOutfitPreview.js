import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import OutfitArtwork from '../../components/OutfitArtwork';
import { QUIZ_SHOPPING } from './carouselModel';
import { quizOutfitIdea } from './quizOutfitIdeas';
import { WARDROBE as SAMPLE_CLOSET } from '../wardrobe/demoCloset';
import { searchShopping } from '../shopping/shoppingClient';
import { safeHttps } from '../shopping/shoppingModel';

// Shows each weather answer as a real outfit from the sample closet. Browsing never changes the answers.
export default function QuizOutfitPreview({ answers, questionId, group, onChoose }) {
  const selected = answers[questionId]?.[group.id] || [];
  const [focusedId, setFocusedId] = useState(() => selected[selected.length - 1] || group.options[0].id);
  const [examples, setExamples] = useState({});
  const [loading, setLoading] = useState(false);
  const [shoppingError, setShoppingError] = useState('');
  const request = useRef(null);
  const liveAvailable = Boolean(process.env.EXPO_PUBLIC_SHOPPING_API_URL);
  const focused = group.options.find((option) => option.id === focusedId) || group.options[0];
  const pieces = quizOutfitIdea(focused.id, SAMPLE_CLOSET);
  const product = examples[focused.id];
  const isSelected = selected.includes(focused.id);
  const selectionFull = !isSelected && selected.length >= group.max;
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);

  function focus(id) {
    request.current?.abort(); request.current = null;
    setLoading(false); setShoppingError(''); setFocusedId(id);
  }
  async function loadExample() {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    const choiceId = focused.id;
    setLoading(true); setShoppingError('');
    const timer = setTimeout(() => controller.abort(), 18000);
    try {
      const result = await searchShopping({ occasion: 'Casual', category: QUIZ_SHOPPING[choiceId].category, quizChoice: choiceId, maxPrice: null }, controller.signal);
      if (request.current === controller && !controller.signal.aborted) {
        const example = result.products.find((item) => item.image) || result.products[0];
        if (example) setExamples((current) => ({ ...current, [choiceId]: example }));
        else setShoppingError('No example found for this idea.');
      }
    } catch (error) {
      if (request.current === controller) setShoppingError(controller.signal.aborted ? 'Shopping took too long. Try again.' : error.message);
    } finally {
      clearTimeout(timer);
      if (request.current === controller) setLoading(false);
    }
  }
  async function openExample() {
    const url = safeHttps(product?.url);
    if (!url) return;
    try { await Linking.openURL(url); } catch { setShoppingError('That shop page could not be opened.'); }
  }

  return <View style={styles.card}>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
      {group.options.map((option) => {
        const chosen = selected.includes(option.id);
        return <Pressable key={option.id} accessibilityRole="button" accessibilityState={{ selected: option.id === focused.id }}
          accessibilityLabel={`Show ${option.label}${chosen ? ', in your answers' : ''}`}
          onPress={() => focus(option.id)} style={[styles.chip, option.id === focused.id && styles.chipFocused]}>
          <Text style={[styles.chipText, option.id === focused.id && styles.chipTextFocused]}>{chosen ? '✓ ' : ''}{option.label}</Text>
        </Pressable>;
      })}
    </ScrollView>
    <View style={styles.artwork}>{pieces.length ? <OutfitArtwork items={pieces} /> : null}</View>
    <Text accessibilityLiveRegion="polite" style={styles.caption}>{focused.label}</Text>
    {focused.detail ? <Text style={styles.copy}>{focused.detail}</Text> : null}
    <Text style={styles.copy}>{pieces.map((item) => item.name).join(' · ')}</Text>
    <Pressable accessibilityRole="button" disabled={selectionFull} accessibilityState={{ disabled: selectionFull }}
      onPress={() => onChoose(group, focused)} style={[styles.confirm, isSelected && styles.confirmChosen, selectionFull && styles.disabled]}>
      <Text style={[styles.confirmText, isSelected && styles.confirmTextChosen]}>{isSelected ? '✓ Chosen · tap to remove' : selectionFull ? `You’ve picked ${group.max}. Remove one to add this.` : 'Choose this'}</Text>
    </Pressable>
    {/* Tapping a chip above shows that idea, so there are no Previous/Next buttons. */}
    <Text style={[styles.copy, styles.count]}>{selected.length} of {group.max} chosen</Text>
    {liveAvailable ? <Pressable accessibilityRole="button" disabled={loading} accessibilityState={{ disabled: loading }} onPress={loadExample} style={styles.button}><Text style={styles.buttonText}>{loading ? 'Looking in shops…' : 'See one in a shop'}</Text></Pressable> : null}
    {shoppingError ? <Text accessibilityRole="alert" style={styles.error}>{shoppingError}</Text> : null}
    {product ? <Pressable accessibilityRole="link" onPress={openExample} style={styles.example}>
      <Text style={styles.buttonText}>{product.title} ↗</Text>
      <Text style={styles.copy}>{product.retailer} · ${product.price.toFixed(2)}. Check the price on the shop’s page.</Text>
    </Pressable> : null}
  </View>;
}
const ink = '#203C32';
const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: '#DCDDD4', backgroundColor: '#FAF9F6', borderRadius: 3, padding: 12, marginVertical: 14, gap: 8 },
  chips: { gap: 8, paddingBottom: 4 },
  chip: { minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: '#D9DCD1', borderRadius: 24 },
  chipFocused: { backgroundColor: ink, borderColor: ink },
  chipText: { color: '#505C50', fontSize: 12 },
  chipTextFocused: { color: '#FFFFFF', fontWeight: '600' },
  artwork: { width: '100%', maxWidth: 360, alignSelf: 'center', borderRadius: 3, overflow: 'hidden' },
  caption: { color: ink, fontSize: 15, fontWeight: '700', marginTop: 4 },
  copy: { color: '#61675F', fontSize: 12, lineHeight: 18 },
  count: { textAlign: 'center' },
  button: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center', borderRadius: 3, borderWidth: 1, borderColor: '#C2CCB7' },
  buttonText: { color: ink, fontSize: 12, fontWeight: '700' },
  confirm: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: ink, borderRadius: 3, paddingHorizontal: 12 },
  confirmChosen: { backgroundColor: '#E8EDDF' },
  confirmText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13, textAlign: 'center' },
  confirmTextChosen: { color: ink },
  disabled: { opacity: 0.55 },
  error: { color: '#8A392C', fontSize: 12 },
  example: { padding: 12, borderWidth: 1, borderColor: '#DCDDD4', borderRadius: 3, gap: 4 },
});
