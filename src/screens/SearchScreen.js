import { SERIF } from '../theme';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import FeaturePage, { ui } from '../components/FeaturePage';
import OutfitArtwork from '../components/OutfitArtwork';
import { useFitCheck } from '../fitcheckContext';
import { closetForAi, closetOutfits, profileForAi, searchItems, searchSavedLooks } from '../features/search/closetSearch';
import { generateRecommendations } from '../features/suggest/outfitRecommendations';
import { useStyleMemory } from '../features/suggest/styleMemoryStore';
import { getActiveWardrobeItems } from '../features/wardrobe/wardrobeModel';
import { WARDROBE as SAMPLE_CLOSET } from '../features/wardrobe/demoCloset';
import { OCCASIONS } from '../features/suggest/occasions';
import { serviceUrl } from '../services/serviceUrl';

const API = serviceUrl(process.env.EXPO_PUBLIC_SEARCH_API_URL, 5001);
// Extra ideas for AI search. Shopping only knows the app's occasions, so each one maps to the closest.
const EXTRA = { 'Party Outfit': 'Date Night', 'Friends Night Out': 'Casual', 'Wedding Guest': 'Formal', Traditional: 'Formal' };
const categories = [...OCCASIONS, ...Object.keys(EXTRA)];
const CATEGORY_NAMES = { top: 'Top', bottom: 'Bottom', shoes: 'Shoes', layer: 'Outerwear', accessory: 'Accessory', onepiece: 'Dress or suit' };
const SHOWN = 8;

function shopCategory(item) {
  return /shoe|boot|sneaker|heel|loafer/i.test(item) ? 'shoes' : /pants|trouser|skirt|shorts|jeans/i.test(item) ? 'bottom'
    : /jacket|coat|cardigan|blazer/i.test(item) ? 'layer' : /dress|suit/i.test(item) ? 'onepiece' : /bag|belt|scarf|jewelry/i.test(item) ? 'accessory' : 'top';
}

export default function SearchScreen() {
  const { wardrobeState, wardrobeReady, profile } = useFitCheck();
  const memory = useStyleMemory();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const pending = useRef(null);
  const mode = wardrobeState?.mode === 'demo' ? 'demo' : 'personal';
  const closetName = mode === 'demo' ? 'the sample closet' : 'your closet';
  // Search the closet that's in use: the sample closet or the person's own clothes.
  const closet = useMemo(() => wardrobeReady ? getActiveWardrobeItems(wardrobeState, SAMPLE_CLOSET) : [], [wardrobeReady, wardrobeState]);
  const byId = useMemo(() => new Map(closet.map((item) => [item.id, item])), [closet]);

  useEffect(() => () => pending.current?.abort(), []);

  function edit(value) {
    pending.current?.abort();
    pending.current = null;
    setLoading(false);
    setQuery(value);
    setResult(null);
    setError('');
    setShowAll(false);
  }

  async function askAi(overrideQuery) {
    const term = typeof overrideQuery === 'string' ? overrideQuery : query;
    if (!term.trim()) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setResult(null);
    setError('');
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const response = await fetch(`${API}/api/search-ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: term, closet: closetForAi(closet), style: profileForAi(profile) }),
        signal: controller.signal,
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Search failed.');
      if (!Array.isArray(payload.items) || !payload.items.every((item) => typeof item === 'string') || typeof payload.title !== 'string') {
        throw new Error('Invalid search results.');
      }
      const owned = (Array.isArray(payload.closet_ids) ? payload.closet_ids : []).map((id) => byId.get(id)).filter(Boolean);
      if (pending.current === controller) setResult({ ...payload, owned });
    } catch {
      if (pending.current === controller) {
        setError(controller.signal.aborted ? 'The AI idea took too long. Please try again.' : 'AI ideas aren’t available right now. Your closet results above still work.');
      }
    } finally {
      clearTimeout(timer);
      if (pending.current === controller) setLoading(false);
    }
  }

  const term = query.trim();
  const found = useMemo(() => term ? searchItems(closet, term) : { exact: [], close: [] }, [closet, term]);
  const pieces = found.exact.length ? found.exact : found.close;
  const looks = useMemo(() => term && memory.ready ? searchSavedLooks(memory.data.saved.filter((look) => look.mode === mode), closet, term) : [], [term, memory, mode, closet]);
  const outfits = useMemo(() => term ? closetOutfits(term, closet, generateRecommendations, { profile, mode }) : { occasion: '', outfits: [] }, [term, closet, profile, mode]);
  const nothing = term && !pieces.length && !looks.length && !outfits.outfits.length;

  return (
    <FeaturePage title="Search">
      <Text style={ui.body}>Search {closetName} by piece, color or feeling, like “cute”, “comfy” or “interview”.</Text>
      <TextInput
        accessibilityLabel="Search clothing, occasion or style"
        value={query}
        onChangeText={edit}
        onSubmitEditing={() => askAi()}
        returnKeyType="search"
        placeholder="Try “cute”, “black jacket” or “outdoor concert”"
        placeholderTextColor="#88928B"
        maxLength={300}
        style={ui.input}
      />
      <Text style={styles.label}>Or pick an occasion</Text>
      <View style={ui.row}>
        {categories.map((category) => (
          <Pressable key={category} accessibilityRole="button" style={[ui.button, query === category && styles.selected]}
            accessibilityState={{ selected: query === category }} onPress={() => edit(category)}>
            <Text style={[ui.link, query === category && styles.selectedText]}>{category}</Text>
          </Pressable>
        ))}
      </View>

      {looks.length ? <>
        <Text style={styles.label}>Your saved looks · {looks.length}</Text>
        {looks.slice(0, 4).map((look) => {
          const items = look.items.map((piece) => byId.get(piece.id)).filter(Boolean);
          return <Pressable key={look.key} accessibilityRole="button" onPress={() => router.push({ pathname: '/style-tools', params: { mode } })} style={ui.card}>
            {items.length ? <View style={styles.art}><OutfitArtwork items={items} /></View> : null}
            <Text style={ui.link}>{look.occasion}</Text>
            <Text style={ui.body}>{look.items.map((piece) => piece.name).join(' · ')}</Text>
          </Pressable>;
        })}
      </> : null}

      {outfits.outfits.length ? <>
        <Text style={styles.label}>Outfits from {closetName} · {outfits.occasion}</Text>
        {outfits.outfits.map((outfit) => (
          <View key={outfit.signature} style={ui.card}>
            <View style={styles.art}><OutfitArtwork items={outfit.items} /></View>
            <Text style={ui.body}>{outfit.items.map((item) => item.name).join(' · ')}</Text>
            <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/try-on', params: { items: outfit.items.map((item) => item.id).join(','), ...(mode === 'demo' ? { demo: '1' } : {}) } })} style={ui.button}>
              <Text style={ui.link}>Try it on</Text>
            </Pressable>
          </View>
        ))}
      </> : null}

      {term ? <Text style={styles.label}>{found.exact.length ? 'Matching pieces' : 'Close matches'} in {closetName} · {pieces.length}</Text> : null}
      {nothing ? <Text style={ui.body}>Nothing in {closetName} matches “{term}”. Ask AI below for an idea.</Text> : null}
      {(showAll ? pieces : pieces.slice(0, SHOWN)).map((item) => (
        <Pressable accessibilityRole="button" key={item.id} onPress={() => router.push({ pathname: '/wardrobe', params: { item: item.id } })} style={ui.card}>
          <Text style={ui.link}>{item.name}</Text>
          <Text style={ui.body}>{[item.color, CATEGORY_NAMES[item.category], ...(item.styleTags || []).slice(0, 2)].filter(Boolean).join(' · ')}</Text>
        </Pressable>
      ))}
      {pieces.length > SHOWN && !showAll ? <Pressable accessibilityRole="button" onPress={() => setShowAll(true)} style={ui.button}><Text style={ui.link}>Show all {pieces.length}</Text></Pressable> : null}

      {term ? <>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: loading }} disabled={loading} onPress={() => askAi()} style={[styles.ask, loading && ui.disabled]}>
          <Text style={styles.askText}>{loading ? 'Thinking of an idea…' : `Ask AI to style “${term.length > 24 ? `${term.slice(0, 24)}…` : term}”`}</Text>
        </Pressable>
        <Text style={styles.small}>Sends your search and the names of pieces in {closetName} (no photos) to the AI.</Text>
      </> : null}
      {loading ? <ActivityIndicator color="#243528" /> : null}
      {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
      {result ? (
        <View style={ui.card}>
          <Text style={styles.label}>AI idea</Text>
          <Text style={styles.resultTitle}>{result.title}</Text>
          {result.owned.length ? <>
            <Text style={styles.label}>From {closetName}</Text>
            <View style={styles.art}><OutfitArtwork items={result.owned} /></View>
            <Text style={ui.body}>{result.owned.map((item) => item.name).join(' · ')}</Text>
          </> : null}
          {result.items.length ? <Text style={styles.label}>{result.owned.length ? 'You could add' : 'Not in your closet'}</Text> : null}
          {result.items.map((item, index) => (
            <View key={index} style={styles.idea}>
              <Text style={[ui.body, styles.flex]}>{item}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Shop for ${item}`} style={ui.button}
                onPress={() => router.push({ pathname: '/shopping', params: { occasion: OCCASIONS.includes(query) ? query : EXTRA[query] || outfits.occasion || 'Casual', category: shopCategory(item), style: item } })}>
                <Text style={ui.link}>Shop →</Text>
              </Pressable>
            </View>
          ))}
          <Text style={ui.body}>{result.styling_tip}</Text>
        </View>
      ) : null}
    </FeaturePage>
  );
}

const styles = StyleSheet.create({
  ask: { minHeight: 50, justifyContent: 'center', alignItems: 'center', backgroundColor: '#243528', borderRadius: 3, paddingHorizontal: 12, marginTop: 8 },
  askText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  label: { color: '#243528', fontSize: 13, fontWeight: '700', marginTop: 4 },
  small: { color: '#61675F', fontSize: 11, lineHeight: 16 },
  selected: { backgroundColor: '#243528', borderColor: '#243528' },
  selectedText: { color: '#FFFFFF' },
  resultTitle: { fontFamily: SERIF, fontSize: 24, color: '#243528' },
  idea: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1 },
  art: { width: '100%', maxWidth: 360, alignSelf: 'center', borderRadius: 3, overflow: 'hidden' },
});
