import { generateTryOn } from './client';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { chooseImage, Photo, validPhoto } from './photos';
import { photoToJpeg } from '../../services/photoJpeg';
import { tagPhoto } from '../recognition/photoService';
import { buildGarmentDescription, getGarmentCategory } from './garmentDescription';
import { saveResult } from './saveResult';
import { resultAsPhoto } from './resultPhoto';
import { PageHeader } from '../../components/BackLink';
import { SERIF } from '../../theme';

// Same colors as the home screen.
const C = { paper: '#FAF9F6', ink: '#203C32', muted: '#61675F', line: '#D9DCD1', wash: '#E8EDDF', card: '#EDEBE4', error: '#8A392C' };
type Slot = 'person' | 'garment';
export type ClosetGarment = { id: string; name: string; uri: string; garmentDescription: string; garmentCategory?: string };
// What part of the person changes. Anna's model knows upper body, lower body and dresses; not feet or bags yet.
const KINDS: [string, string][] = [['tops', 'Top'], ['outerwear', 'Jacket'], ['bottoms', 'Pants, skirt or shorts'], ['dresses', 'Dress']];
const NOT_YET = ['shoes', 'accessories'];
const KIND_NAMES: Record<string, string> = { tops: 'top', outerwear: 'jacket', bottoms: 'pants', dresses: 'dress', suits: 'suit' };
// A top or jacket and a pair of pants or a skirt can be tried on together; a dress is the whole outfit.
const area = (kind?: string) => kind === 'bottoms' ? 'lower' : kind === 'dresses' || kind === 'suits' ? 'dress' : NOT_YET.includes(kind || '') ? 'none' : 'upper';
const together = (a?: string, b?: string) => (area(a) === 'upper' && area(b) === 'lower') || (area(a) === 'lower' && area(b) === 'upper');
const USUAL_SECONDS = 60;
function friendly(message: string) {
  if (/status 422|No person was found/.test(message)) return 'We couldn’t find a person in your photo. Use a clear photo of one person facing the camera.';
  if (/Cannot reach|could not connect|not configured|status 5/i.test(message)) return 'Try on isn’t available right now. Please try again in a moment.';
  return message;
}
function Button({ title, onPress, disabled = false, secondary = false }: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, secondary && s.secondary, disabled && s.disabled, pressed && s.pressed]}>
    <Text style={[s.buttonText, secondary && s.secondaryText]}>{title}</Text>
  </Pressable>;
}
function PhotoSlot({ slot, photo, busy, onChoose, onRemove, onError }: { slot: Slot; photo: Photo | null; busy: boolean; onChoose: () => void; onRemove: () => void; onError: () => void }) {
  const person = slot === 'person';
  return <View style={s.slot}>
    <Text style={s.slotLabel}>{person ? '1 · YOU' : '2 · THE CLOTHES'}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={photo ? `Change ${person ? 'your photo' : 'the clothes'}` : person ? 'Add a photo of you' : 'Add a photo of the clothes'}
      disabled={busy} onPress={onChoose} style={({ pressed }) => [s.frame, pressed && s.pressed]}>
      {photo ? <Image source={{ uri: photo.uri }} resizeMode="contain" style={s.framePhoto} onError={onError} accessibilityLabel={person ? 'Your photo' : 'The clothes'} />
        : <View style={s.empty}><Text style={s.plus}>+</Text><Text style={s.emptyTitle}>{person ? 'Add a photo of you' : 'Add clothes'}</Text>
          <Text style={s.emptyHint}>{person ? 'One person, facing the camera, head to knees or more' : 'A top, jacket, pants, skirt or dress, on its own'}</Text></View>}
    </Pressable>
    {photo ? <Pressable accessibilityRole="button" accessibilityLabel={person ? 'Remove your photo' : 'Remove the clothes'} disabled={busy} onPress={onRemove} style={s.remove}><Text style={s.link}>Remove</Text></Pressable> : null}
  </View>;
}
function ClosetPicker({ items, selected, disabled, onPick }: { items: ClosetGarment[]; selected: string[]; disabled: boolean; onPick: (item: ClosetGarment) => void }) {
  if (!items.length) return null;
  return <View style={s.closet}><Text style={s.closetTitle}>Or pick something from your closet</Text>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.closetRow}>{items.map(item =>
      <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Use ${item.name}`} accessibilityState={{ selected: selected.includes(item.id), disabled }} disabled={disabled}
        onPress={() => onPick(item)} style={[s.closetItem, selected.includes(item.id) && s.closetItemSelected]}>
        <Image source={{ uri: item.uri }} resizeMode="contain" style={s.closetImage} /><Text numberOfLines={1} style={s.closetName}>{item.name}</Text>
      </Pressable>)}</ScrollView></View>;
}
function PhotoSourceSelector({ visible, onClose, onSelect }: { visible: boolean; onClose: () => void; onSelect: (camera: boolean) => void }) {
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}><View style={s.modalRoot}>
    <Pressable accessibilityRole="button" accessibilityLabel="Close photo menu" onPress={onClose} style={StyleSheet.absoluteFill} />
    <View style={s.menu} accessibilityViewIsModal><Text style={s.menuTitle}>Add a photo</Text>
      <Button title="Choose from photos" onPress={() => onSelect(false)} /><View style={{ height: 10 }} />
      <Button title="Take a photo" secondary onPress={() => onSelect(true)} />
      <Pressable onPress={onClose} accessibilityRole="button" style={s.cancel}><Text style={s.link}>Cancel</Text></Pressable></View></View></Modal>;
}
// A logged-in person can keep one photo of themselves with their account, so they don't add it every time.
export type SavedPhoto = { has: boolean; load: () => Promise<string | null>; save: (uri: string) => Promise<void>; forget: () => Promise<void>; onChange: (has: boolean) => void };
export type AddToCloset = (photo: Photo, kind: string, tags: object | null) => Promise<string>;
export default function VirtualTryOn({ initialGarment, initialOthers = [], onClose, closet = [], notice = '', savedPhoto, onAddToCloset }: { initialGarment?: Photo | null; initialOthers?: Photo[]; onClose: () => void; closet?: ClosetGarment[]; notice?: string; savedPhoto?: SavedPhoto; onAddToCloset?: AddToCloset }) {
  const [userPhoto, setUserPhoto] = useState<Photo | null>(null);
  const [garmentPhoto, setGarmentPhoto] = useState<Photo | null>(initialGarment || null);
  const [sourceSlot, setSourceSlot] = useState<Slot | null>(null);
  const [picking, setPicking] = useState(false);
  const [tagging, setTagging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generated, setGenerated] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [ahead, setAhead] = useState(0);
  const [picked, setPicked] = useState((initialGarment as { id?: string } | null | undefined)?.id || '');
  const [message, setMessage] = useState('');
  // Pieces chosen before the current one, newest first; one of them can complete the outfit.
  const [others, setOthers] = useState<Photo[]>(initialOthers);
  const [step, setStep] = useState({ at: 0, of: 1 });
  const [garmentTags, setGarmentTags] = useState<{ uri: string; tags: object } | null>(null);
  const [fromUpload, setFromUpload] = useState(false);
  const [adding, setAdding] = useState(false);
  const [closetNote, setClosetNote] = useState('');
  const mounted = useRef(true), busyRef = useRef(false), controller = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollView>(null);
  const { width } = useWindowDimensions();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);
  // Bring the finished picture into view once.
  useEffect(() => { if (!generated) return; const timer = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 300); return () => clearTimeout(timer); }, [generated]);
  useEffect(() => { if (!loading || ahead > 0) return; const timer = setInterval(() => setSeconds(value => value + 1), 1000); return () => clearInterval(timer); }, [loading, ahead]);
  const update = (slot: Slot, value: Photo | null) => {
    if (slot === 'garment' && value && validPhoto(garmentPhoto) && garmentPhoto.uri !== value.uri) { const previous = garmentPhoto; setOthers(list => [previous, ...list.filter(p => p.uri !== previous.uri)].slice(0, 3)); }
    if (slot === 'garment') { setClosetNote(''); setGarmentTags(null); setFromUpload(false); }
    (slot === 'person' ? setUserPhoto : setGarmentPhoto)(value); setMessage(''); setGenerated('');
  };
  const [savedUri, setSavedUri] = useState('');
  const [photoNote, setPhotoNote] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  async function openSaved() {
    if (!savedPhoto || photoBusy) return;
    setPhotoBusy(true); setPhotoNote('Opening your saved photo…');
    try {
      const uri = await savedPhoto.load();
      if (!mounted.current) return;
      if (!uri) { savedPhoto.onChange(false); setPhotoNote(''); return; }
      const mimeType = uri.startsWith('data:') ? uri.slice(5, uri.indexOf(';')) : 'image/jpeg';
      Image.getSize(uri, (w, h) => { if (mounted.current) { update('person', { uri, width: w, height: h, type: 'image', mimeType, fileName: 'me.jpg' } as Photo); setSavedUri(uri); setPhotoNote(''); } },
        () => { if (mounted.current) setPhotoNote('Your saved photo couldn’t be opened. Add a new one.'); });
    } catch (error) { if (mounted.current) setPhotoNote(error instanceof Error ? error.message : 'Your saved photo couldn’t be opened.'); }
    finally { if (mounted.current) setPhotoBusy(false); }
  }
  async function rememberPhoto() {
    if (!savedPhoto || !userPhoto || photoBusy) return;
    setPhotoBusy(true); setPhotoNote('');
    try {
      const { uri } = await photoToJpeg({ uri: userPhoto.uri });
      await savedPhoto.save(uri);
      savedPhoto.onChange(true);
      if (mounted.current) { setSavedUri(userPhoto.uri); setPhotoNote('Saved. It will be ready next time you open Try on.'); }
    } catch (error) { if (mounted.current) setPhotoNote(error instanceof Error ? error.message : 'Your photo couldn’t be saved.'); }
    finally { if (mounted.current) setPhotoBusy(false); }
  }
  async function forgetPhoto() {
    if (!savedPhoto || photoBusy) return;
    setPhotoBusy(true); setPhotoNote('');
    try {
      await savedPhoto.forget();
      savedPhoto.onChange(false);
      if (mounted.current) { setSavedUri(''); setPhotoNote('Your saved photo was deleted from your account.'); }
    } catch (error) { if (mounted.current) setPhotoNote(error instanceof Error ? error.message : 'Your saved photo couldn’t be deleted.'); }
    finally { if (mounted.current) setPhotoBusy(false); }
  }
  // Open the saved photo straight away, once.
  useEffect(() => { if (!savedPhoto?.has) return; const timer = setTimeout(() => { void openSaved(); }, 0); return () => clearTimeout(timer); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function select(camera: boolean) {
    if (!sourceSlot || busyRef.current) return;
    const slot = sourceSlot; setSourceSlot(null); busyRef.current = true; setPicking(true);
    try {
      const photo = await chooseImage(camera);
      if (!mounted.current || !photo) return;
      // Show the new photo straight away, without keeping the old top's description.
      update(slot, slot === 'garment' ? { ...photo, garmentDescription: undefined, garmentCategory: undefined } : photo);
      if (slot === 'garment') {
        setPicked(''); setFromUpload(true); setTagging(true);
        try {
          const tags = await tagPhoto(photo);
          if (!tags || typeof tags !== 'object' || Array.isArray(tags)) throw new Error('Invalid recognition response.');
          const description = buildGarmentDescription({ recognition: tags });
          const category = getGarmentCategory({ recognition: tags });
          if (description === 'a clothing item' && category === 'unknown') throw new Error('No clothing details recognized.');
          if (mounted.current) { setGarmentTags({ uri: photo.uri, tags }); setGarmentPhoto(current => current?.uri === photo.uri ? { ...current, garmentDescription: description, garmentCategory: category } : current); }
        } catch {
          if (mounted.current) setMessage('FitCheck couldn’t read this piece. Pick what it is below, then try it on.');
        }
      }
    }
    catch (error) { if (mounted.current) setMessage(error instanceof Error ? error.message : 'Could not open your photos. Please try again.'); }
    finally { busyRef.current = false; if (mounted.current) { setPicking(false); setTagging(false); } }
  }
  function pickFromCloset(item: ClosetGarment) {
    if (busyRef.current) return;
    const failed = () => { if (mounted.current) setMessage('That photo could not be opened. Choose another piece.'); };
    photoToJpeg({ uri: item.uri }).then(({ uri }) => Image.getSize(uri, (w, h) => { if (mounted.current) { update('garment', { uri, width: w, height: h, type: 'image', mimeType: 'image/jpeg', fileName: 'garment.jpg', garmentDescription: item.garmentDescription, garmentCategory: item.garmentCategory, garmentName: item.name, closetId: item.id } as Photo); setPicked(item.id); } }, failed), failed);
  }
  async function save() {
    try { await saveResult(generated); } catch (error) { if (mounted.current) setMessage(error instanceof Error ? error.message : 'The picture could not be saved.'); }
  }
  async function addToCloset() {
    if (!onAddToCloset || !validPhoto(garmentPhoto) || adding) return;
    setAdding(true); setClosetNote('');
    try {
      const name = await onAddToCloset(garmentPhoto, garmentPhoto.garmentCategory || 'unknown', garmentTags?.uri === garmentPhoto.uri ? garmentTags.tags : null);
      if (mounted.current) { setFromUpload(false); setClosetNote(`Added “${name}” to My closet.`); }
    } catch (error) { if (mounted.current) setClosetNote(error instanceof Error ? error.message : 'This piece couldn’t be added to your closet.'); }
    finally { if (mounted.current) setAdding(false); }
  }
  async function generate() {
    if (busyRef.current || !validPhoto(userPhoto) || !validPhoto(garmentPhoto)) return;
    busyRef.current = true; setSeconds(0); setAhead(0); setLoading(true); setMessage(''); setGenerated('');
    controller.current = new AbortController();
    // Pants or a skirt go on first, then the top, so the top sits over the waistband.
    const pieces = extra ? (area(extra.garmentCategory) === 'lower' ? [extra, garmentPhoto] : [garmentPhoto, extra]) : [garmentPhoto];
    setStep({ at: 1, of: pieces.length });
    try {
      let person: Photo = userPhoto, uri = '';
      for (let index = 0; index < pieces.length; index++) {
        if (index) { if (mounted.current) setStep({ at: index + 1, of: pieces.length }); person = { ...userPhoto, uri: await resultAsPhoto(uri), mimeType: 'image/png', fileName: 'you.png' }; }
        uri = await generateTryOn(person, pieces[index], controller.current.signal, (value: number) => { if (mounted.current) setAhead(value || 0); });
      }
      if (mounted.current) setGenerated(uri);
    }
    catch (error) { if (mounted.current) setMessage(friendly(error instanceof Error ? error.message : 'Try on didn’t work. Please try again.')); }
    finally { busyRef.current = false; if (mounted.current) setLoading(false); }
  }
  const hasPerson = validPhoto(userPhoto), hasGarment = validPhoto(garmentPhoto);
  const kind = garmentPhoto?.garmentCategory || 'unknown';
  const unsupported = NOT_YET.includes(kind);
  const extra = hasGarment && !tagging ? others.find(piece => together(kind, piece.garmentCategory)) || null : null;
  const setKind = (value: string) => { setGarmentPhoto(current => current ? { ...current, garmentCategory: value } : current); setGenerated(''); setMessage(''); };
  const busy = loading || picking;
  const next = !hasPerson && !hasGarment ? 'Add a photo of you and the clothes.' : !hasPerson ? 'Now add a photo of you.' : !hasGarment ? 'Now add the clothes.' : unsupported ? 'Try on doesn’t work for shoes or accessories yet.' : '';
  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <ScrollView ref={scroll} contentContainerStyle={s.page}>
        <PageHeader onBack={onClose} />
        <Text accessibilityRole="header" style={[s.title, width < 480 && s.titleSmall]}>Try on</Text>
        <Text style={s.subtitle}>See a top, jacket, pants, skirt or dress on a photo of you, or a whole outfit. It takes about a minute a piece.</Text>
        {!!notice && <Text style={s.notice}>{notice}</Text>}
        <View style={s.slots}>
          <PhotoSlot slot="person" photo={userPhoto} busy={busy} onChoose={() => setSourceSlot('person')} onRemove={() => update('person', null)}
            onError={() => { update('person', null); setMessage('That photo couldn’t be shown. Please choose another.'); }} />
          <PhotoSlot slot="garment" photo={garmentPhoto} busy={busy} onChoose={() => setSourceSlot('garment')} onRemove={() => { update('garment', null); setPicked(''); }}
            onError={() => { update('garment', null); setPicked(''); setMessage('That photo couldn’t be shown. Please choose another.'); }} />
        </View>
        {savedPhoto ? <View style={s.savedRow}>
          {hasPerson && userPhoto?.uri === savedUri
            ? <><Text style={s.hint}>Using your saved photo.</Text><Pressable accessibilityRole="button" disabled={photoBusy || busy} onPress={() => { void forgetPhoto(); }} style={s.savedLink}><Text style={s.link}>Delete saved photo</Text></Pressable></>
            : hasPerson
              ? <Pressable accessibilityRole="button" disabled={photoBusy || busy} onPress={() => { void rememberPhoto(); }} style={s.savedLink}><Text style={s.link}>{photoBusy ? 'Saving…' : savedPhoto.has ? 'Use this as my saved photo' : 'Save this photo for next time'}</Text></Pressable>
              : savedPhoto.has
                ? <Pressable accessibilityRole="button" disabled={photoBusy || busy} onPress={() => { void openSaved(); }} style={s.savedLink}><Text style={s.link}>Use my saved photo</Text></Pressable>
                : null}
          {photoNote ? <Text accessibilityLiveRegion="polite" style={s.hint}>{photoNote}</Text> : null}
        </View> : null}
        {tagging && <Text accessibilityLiveRegion="polite" style={s.hint}>Reading the piece…</Text>}
        {hasGarment && !tagging ? <View style={s.kinds}><Text style={s.closetTitle}>What is it?</Text>
          <View style={s.kindRow}>{KINDS.map(([id, label]) => <Pressable key={id} role="radio" aria-checked={kind === id} aria-disabled={busy} disabled={busy} onPress={() => setKind(id)}
            style={[s.kind, kind === id && s.kindChosen]}><Text style={[s.kindText, kind === id && s.kindTextChosen]}>{label}</Text></Pressable>)}</View>
          {kind === 'bottoms' || kind === 'dresses' || extra ? <Text style={s.hint}>Use a photo of you that shows your legs, down to the knees or lower.</Text> : null}
        </View> : null}
        {extra ? <View style={s.also}>
          <Image source={{ uri: extra.uri }} resizeMode="contain" style={s.alsoImage} accessibilityLabel="The other piece of the outfit" />
          <Text style={s.alsoText}>Also trying on: {extra.garmentName || KIND_NAMES[extra.garmentCategory || ''] || 'the other piece'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Don’t try on the other piece" disabled={busy} onPress={() => setOthers(list => list.filter(p => p !== extra))} style={s.savedLink}><Text style={s.link}>Remove</Text></Pressable>
        </View> : hasGarment && !tagging && area(kind) === 'upper' ? <Text style={s.hint}>Pick pants or a skirt from your closet too, to try on the whole outfit.</Text>
          : hasGarment && !tagging && area(kind) === 'lower' ? <Text style={s.hint}>Pick a top from your closet too, to try on the whole outfit.</Text> : null}
        {onAddToCloset && fromUpload && hasGarment && !tagging && !unsupported ? <Button title={adding ? 'Adding to your closet…' : 'Add this to my closet'} secondary disabled={adding || busy} onPress={() => { void addToCloset(); }} /> : null}
        {closetNote ? <Text accessibilityLiveRegion="polite" style={s.hint}>{closetNote}</Text> : null}
        <ClosetPicker items={closet} selected={[picked, (extra as { closetId?: string } | null)?.closetId || ''].filter(Boolean)} disabled={busy} onPick={pickFromCloset} />
        <Button title={loading ? ahead > 0 ? `You’re in line: ${ahead} ahead of you` : step.of > 1 ? `Piece ${step.at} of ${step.of}… ${seconds}s` : `Working on it… ${seconds}s` : 'Try it on →'}
          disabled={busy || !hasPerson || !hasGarment || unsupported} onPress={generate} />
        {loading && ahead === 0 ? <View accessibilityRole="progressbar" style={s.track}><View style={[s.fill, { width: `${Math.min(96, Math.round(seconds / (USUAL_SECONDS * step.of) * 100))}%` }]} /></View> : null}
        {!loading && next ? <Text style={s.hint}>{next}</Text> : null}
        {!!message && <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>}
        {generated ? (
          <View style={s.result}>
            <Text accessibilityRole="header" style={s.resultTitle}>Here’s how it looks</Text>
            <Image source={{ uri: generated }} style={[s.resultImage, { height: Math.min(520, Math.max(300, width - 80)) }]} resizeMode="contain" accessibilityLabel="You wearing it" />
            <Button title="Save picture" secondary onPress={() => { void save(); }} />
            <Text style={s.hint}>Made by AI, so the real fit may look different.</Text>
          </View>
        ) : null}
        <Text style={s.privacy}>Your photo is only sent when you tap Try it on, and it’s used just for this picture.{savedPhoto ? ' A saved photo stays with your account until you delete it.' : ''}</Text>
      </ScrollView>
      <PhotoSourceSelector visible={sourceSlot !== null} onClose={() => setSourceSlot(null)} onSelect={select} />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.paper },
  page: { width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 20, paddingBottom: 40, gap: 14 },
  title: { marginTop: 10, fontFamily: SERIF, fontSize: 46, lineHeight: 55, letterSpacing: -1.8, color: C.ink },
  titleSmall: { fontSize: 39, lineHeight: 46, letterSpacing: -1 },
  subtitle: { color: C.muted, fontSize: 14, lineHeight: 22, marginTop: -6 },
  notice: { color: C.ink, backgroundColor: C.wash, padding: 14, fontSize: 13, lineHeight: 20 },
  slots: { flexDirection: 'row', gap: 12 },
  slot: { flex: 1, minWidth: 0, gap: 6 },
  slotLabel: { fontSize: 10, letterSpacing: 2, color: '#5C6F58', fontWeight: '600' },
  frame: { aspectRatio: 0.78, backgroundColor: C.card, borderRadius: 3, overflow: 'hidden', justifyContent: 'center' },
  framePhoto: { width: '100%', height: '100%' },
  empty: { alignItems: 'center', padding: 10, gap: 4 },
  plus: { fontSize: 34, color: C.ink, lineHeight: 38 },
  emptyTitle: { fontFamily: SERIF, fontSize: 18, color: C.ink, textAlign: 'center' },
  emptyHint: { fontSize: 11, lineHeight: 16, color: C.muted, textAlign: 'center' },
  remove: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { color: C.ink, fontSize: 12, fontWeight: '600', textDecorationLine: 'underline' },
  closet: { gap: 8 },
  closetTitle: { color: C.ink, fontSize: 12, fontWeight: '600' },
  closetRow: { gap: 8, paddingBottom: 4 },
  closetItem: { width: 96, borderWidth: 1, borderColor: C.line, borderRadius: 3, padding: 6, backgroundColor: '#FFFFFF' },
  closetItemSelected: { borderColor: C.ink, borderWidth: 2 },
  closetImage: { width: '100%', height: 84 },
  closetName: { color: C.ink, fontSize: 11, marginTop: 4 },
  button: { minHeight: 50, paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.ink, borderRadius: 3 },
  secondary: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#C2CCB7' },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  secondaryText: { color: C.ink },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
  track: { height: 6, backgroundColor: C.wash, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.ink },
  hint: { color: C.muted, fontSize: 13, textAlign: 'center' },
  kinds: { gap: 8 },
  kindRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kind: { minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 24 },
  kindChosen: { backgroundColor: C.ink, borderColor: C.ink },
  kindText: { color: C.ink, fontSize: 13 },
  kindTextChosen: { color: '#FFFFFF', fontWeight: '600' },
  savedRow: { alignItems: 'center', gap: 2 },
  also: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, backgroundColor: C.wash, borderRadius: 3 },
  alsoImage: { width: 52, height: 52, backgroundColor: '#FFFFFF' },
  alsoText: { flex: 1, color: C.ink, fontSize: 13 },
  savedLink: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  message: { color: C.error, textAlign: 'center', fontSize: 13, lineHeight: 20 },
  result: { gap: 12, paddingTop: 10, borderTopWidth: 1, borderColor: C.line },
  resultTitle: { fontFamily: SERIF, fontSize: 28, color: C.ink },
  resultImage: { width: '100%', backgroundColor: C.card, borderRadius: 3 },
  privacy: { color: C.muted, fontSize: 11, lineHeight: 17, marginTop: 8 },
  modalRoot: { flex: 1, backgroundColor: 'rgba(32,60,50,.32)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  menu: { backgroundColor: C.paper, padding: 24, width: '100%', maxWidth: 360, borderRadius: 3, gap: 4 },
  menuTitle: { color: C.ink, fontSize: 26, fontFamily: SERIF, marginBottom: 12 },
  cancel: { minHeight: 44, justifyContent: 'center', alignItems: 'center', marginTop: 6 },
});
