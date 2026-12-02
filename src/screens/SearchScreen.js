import { SERIF } from '../theme';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import FeaturePage, { ui } from '../components/FeaturePage';
import { useFitCheck } from '../fitcheckContext';
import { filterWardrobeItems } from '../features/wardrobe/wardrobeModel';
import { OCCASIONS } from '../features/suggest/occasions';
import { serviceUrl } from '../services/serviceUrl';

const API = serviceUrl(process.env.EXPO_PUBLIC_SEARCH_API_URL, 5001);
// Extra ideas for AI search. Shopping only knows the app's occasions, so each one maps to the closest.
const EXTRA = { 'Party Outfit': 'Date Night', 'Friends Night Out': 'Casual', 'Wedding Guest': 'Formal', Traditional: 'Formal' };
const categories = [...OCCASIONS, ...Object.keys(EXTRA)];
const CATEGORY_NAMES = { top: 'Top', bottom: 'Bottom', shoes: 'Shoes', layer: 'Outerwear', accessory: 'Accessory', onepiece: 'Dress or suit' };

export default function SearchScreen() {
 const { wardrobeState, wardrobeReady } = useFitCheck();
 const [query, setQuery] = useState('');
 const [result, setResult] = useState(null);
 const [loading, setLoading] = useState(false);
 const [error, setError] = useState('');
 const pending = useRef(null);

 useEffect(() => () => pending.current?.abort(), []);

 function edit(value) {
  pending.current?.abort();
  pending.current = null;
  setLoading(false);
  setQuery(value);
  setResult(null);
  setError('');
 }

 async function search(overrideQuery) {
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
    body: JSON.stringify({ query: term }),
    signal: controller.signal,
   });
   const payload = await response.json();
   if (!response.ok) throw new Error(payload.error || 'Search failed.');
   if (!Array.isArray(payload.items) || !payload.items.every((item) => typeof item === 'string') || typeof payload.title !== 'string') {
    throw new Error('Invalid search results.');
   }
   if (pending.current === controller) setResult(payload);
  } catch {
   if (pending.current === controller) {
    setError(controller.signal.aborted ? 'The AI idea took too long. Please try again.' : 'AI ideas aren’t available right now. Your closet results below still work.');
   }
  } finally {
   clearTimeout(timer);
   if (pending.current === controller) setLoading(false);
  }
 }

 const term = query.trim();
 const matches = wardrobeReady && term ? filterWardrobeItems(wardrobeState.personalItems, { search: query }) : [];

 return (
  <FeaturePage title="Search">
   <Text style={ui.body}>Find clothes you own, or get an outfit idea from AI.</Text>
   <TextInput
    accessibilityLabel="Search clothing, occasion or style"
    value={query}
    onChangeText={edit}
    onSubmitEditing={() => search()}
    returnKeyType="search"
    placeholder="Try “black jacket” or “outdoor concert”"
    placeholderTextColor="#88928B"
    maxLength={2000}
    style={ui.input}
   />
   <Pressable accessibilityRole="button" accessibilityState={{ disabled: !term || loading }} disabled={!term || loading} onPress={() => search()} style={[styles.ask, (!term || loading) && ui.disabled]}>
    <Text style={styles.askText}>{loading ? 'Thinking of an idea…' : 'Get an AI outfit idea'}</Text>
   </Pressable>
   <Text style={styles.label}>Or pick an occasion</Text>
   <View style={ui.row}>
    {categories.map((category) => (
      <Pressable
       key={category}
       accessibilityRole="button"
       style={[ui.button, query === category && styles.selected]}
       accessibilityState={{ selected: query === category }}
       onPress={() => { edit(category); search(category); }}
      >
       <Text style={[ui.link, query === category && styles.selectedText]}>{category}</Text>
      </Pressable>
     ))}
   </View>
   {loading ? <ActivityIndicator color="#243528" /> : null}
   {error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}
   {result ? (
    <View style={ui.card}>
     <Text style={styles.label}>AI idea · not from your closet</Text>
     <Text style={styles.resultTitle}>{result.title}</Text>
     {result.items.map((item, index) => (
      <View key={index} style={styles.idea}>
       <Text style={[ui.body, styles.flex]}>{item}</Text>
       <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Shop for ${item}`}
        style={ui.button}
        onPress={() =>
         router.push({
          pathname: '/shopping',
          params: {
           occasion: OCCASIONS.includes(query) ? query : EXTRA[query] || 'Casual',
           category: /shoe|boot|sneaker|heel/i.test(item)
            ? 'shoes'
            : /pants|trouser|skirt|shorts|jeans/i.test(item)
            ? 'bottom'
            : /jacket|coat|cardigan/i.test(item)
            ? 'layer'
            : /dress|suit/i.test(item)
            ? 'onepiece'
            : /bag|belt|scarf|jewelry/i.test(item)
            ? 'accessory'
            : 'top',
           style: item,
          },
         })
        }
       >
        <Text style={ui.link}>Shop →</Text>
       </Pressable>
      </View>
     ))}
     <Text style={ui.body}>{result.styling_tip}</Text>
    </View>
   ) : null}
   {term ? <Text style={styles.label}>In your closet · {matches.length} {matches.length === 1 ? 'match' : 'matches'}</Text> : null}
   {term && !matches.length ? <Text style={ui.body}>Nothing in your closet matches “{term}”.</Text> : null}
   {matches.map((item) => (
    <Pressable accessibilityRole="button" key={item.id} onPress={() => router.push({ pathname: '/wardrobe', params: { item: item.id } })} style={ui.card}>
     <Text style={ui.link}>{item.name}</Text>
     <Text style={ui.body}>{[item.color, CATEGORY_NAMES[item.category]].filter(Boolean).join(' · ')}</Text>
    </Pressable>
   ))}
  </FeaturePage>
 );
}

const styles = StyleSheet.create({
 ask: { minHeight: 50, justifyContent: 'center', alignItems: 'center', backgroundColor: '#243528', borderRadius: 3 },
 askText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
 label: { color: '#243528', fontSize: 13, fontWeight: '700', marginTop: 4 },
 selected: { backgroundColor: '#243528', borderColor: '#243528' },
 selectedText: { color: '#FFFFFF' },
 resultTitle: { fontFamily: SERIF, fontSize: 24, color: '#243528' },
 idea: { flexDirection: 'row', alignItems: 'center', gap: 12 },
 flex: { flex: 1 },
});
