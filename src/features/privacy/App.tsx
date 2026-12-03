import { SERIF } from '../../theme';
import { PageHeader } from '../../components/BackLink';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { PhotoRetentionSettings, PrivacyExtras } from './PrivacyExtras';
import { PhotoLibrary } from './PhotoLibrary';
import { privacyRequest, resetPrivacyScreen, onPrivacyReset } from './lib/privacyApi';
import { SecurityActivity } from './SecurityActivity';
import { accountsAvailable, clearDeviceCopy } from '../account/account';
import { useFitCheck } from '../../fitcheckContext';
import { OfflineContext } from './lib/offline';
import { countMockRecords, initialMockData } from './privacyData';
import { usePrivacyPreference } from './lib/privacyPreferences';
import { loadClosetVisibility, saveClosetVisibility, visibilityError } from './lib/closetVisibility';


const C = { purple: '#27483C', lavender: '#C2CCB7', teal: '#627A68', indigo: '#27483C', deep: '#243528', background: '#FAF9F6', text: '#243528', muted: '#61675F' };
const choices = [
  { label: 'Public', description: 'Anyone can view your shared closet.', icon: 'globe-outline' },
  { label: 'Friends Only', description: 'Only friends can view your shared closet.', icon: 'people-outline' },
  { label: 'Private', description: 'Only you can view your closet.', icon: 'lock-closed-outline' },
] as const;
type Privacy = typeof choices[number]['label'];
type IconName = React.ComponentProps<typeof Ionicons>['name'];

function Icon({ name, color = C.purple, size = 22 }: { name: IconName; color?: string; size?: number }) {
  return <Ionicons name={name} color={color} size={size} />;
}

function Toggle({ enabled, onChange, label = 'Automatically delete photos', disabled = false }: { enabled: boolean; onChange: () => void; label?: string; disabled?: boolean }) {
  const progress = useState(() => new Animated.Value(enabled ? 1 : 0))[0];
  useEffect(() => { Animated.timing(progress, { toValue: enabled ? 1 : 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(); }, [enabled, progress]);
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: enabled, disabled }} disabled={disabled} onPress={onChange} hitSlop={12}>
    <Animated.View style={[s.toggle, { backgroundColor: progress.interpolate({ inputRange: [0, 1], outputRange: ['#D9E7DE', C.teal] }) }]}>
      <Animated.View style={[s.knob, { transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 22] }) }] }]} />
    </Animated.View>
  </Pressable>;
}

export function PrivacyDataScreen({ onBack, privacyPolicyUrl }: { onBack?: () => void; privacyPolicyUrl?: string }) {
  const [privacy, setPrivacy] = useState<Privacy>('Private');
  const [visibilityState, setVisibilityState] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [visibilityMessage, setVisibilityMessage] = useState('Loading your saved visibility...');
  const visibilitySaving = useRef(false);
  const mirrorPreference = usePrivacyPreference('private_mirror', true);
  const privateMirror = mirrorPreference.value;
  const [dropdown, setDropdown] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);
  const fitcheck = useFitCheck();
  const [deleteError, setDeleteError] = useState('');
  const [photoCount, setPhotoCount] = useState(0);
  const [policyVisible, setPolicyVisible] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [data, setData] = useState(initialMockData);
  const storedCount = countMockRecords(data);
  const menuProgress = useState(() => new Animated.Value(0))[0];
  const [menuMounted, setMenuMounted] = useState(false);
  useEffect(() => {
    if (dropdown) setMenuMounted(true);
    const animation = Animated.timing(menuProgress, { toValue: dropdown ? 1 : 0, duration: 180, useNativeDriver: false });
    animation.start(({ finished }) => { if (finished && !dropdown) setMenuMounted(false); });
    return () => animation.stop();
  }, [dropdown, menuProgress]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(null), 5500); return () => clearTimeout(timer); }, [notice]);
  const selected = choices.find(option => option.label === privacy)!;
  const offline = visibilityState === 'error';

  useEffect(() => {
    let active = true;
    setVisibilityState('loading');
    setVisibilityMessage('Loading your saved visibility...');
    const timeout = setTimeout(() => {
      if (!active) return;
      active = false;
      setVisibilityState('error');
      setVisibilityMessage('Connection timed out. Check your connection and try again.');
    }, 20000);

    void loadClosetVisibility().then(value => {
      if (!active) return;
      setPrivacy(value);
      setVisibilityState('ready');
      setVisibilityMessage('Your visibility setting is loaded.');
    }).catch(error => {
      if (!active) return;
      setVisibilityState('error');
      setVisibilityMessage(visibilityError(error));
    }).finally(() => clearTimeout(timeout));

    return () => { active = false; clearTimeout(timeout); };
  }, []);

  async function changeVisibility(value: Privacy) {
    if (visibilitySaving.current || visibilityState !== 'ready') return;
    visibilitySaving.current = true;
    setDropdown(false);
    setVisibilityState('saving');
    setVisibilityMessage('Saving your visibility...');
    try {
      await saveClosetVisibility(value);
      // Update only after the database confirms the write.
      setPrivacy(value);
      setVisibilityMessage('Visibility saved.');
    } catch (error) {
      setVisibilityMessage(`Not saved. ${visibilityError(error)} Could not confirm the save. Refresh to check its current value.`);
    } finally {
      visibilitySaving.current = false;
      setVisibilityState('ready');
    }
  }

  async function deleteAll() {
    if (deletingAll) return;
    setDeletingAll(true); setDeleteError('');
    try {
      await privacyRequest('/privacy/data', { method: 'DELETE' });
      // With accounts, the closet on this device is the account's copy, so it goes too.
      if (accountsAvailable()) await clearDeviceCopy();
      fitcheck?.setHasSavedPhoto?.(false);
      fitcheck?.setLoading?.(true);
      fitcheck?.setLoadAttempt?.((attempt: number) => attempt + 1);
      resetPrivacyScreen();
    } catch (error) { setDeleteError(visibilityError(error)); }
    finally { setDeletingAll(false); }
  }

  return <OfflineContext.Provider value={offline}><SafeAreaView style={s.safe}>
    <StatusBar style="dark" />
    <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
      <PageHeader onBack={() => onBack ? onBack() : setNotice('You’re already on the first screen.')} />

      <View style={s.heading}><Text style={s.eyebrow}>YOUR SPACE. YOUR RULES.</Text><Text style={s.title}>Privacy & Data<Text style={{ color: C.purple }}>.</Text></Text><Text style={s.subtitle}>What FitCheck keeps, and the choices you have.</Text></View>

      {offline && <View accessibilityRole="alert" style={s.offline}><Text style={s.cardTitle}>Cloud privacy isn’t connected</Text><Text style={s.description}>The settings below can’t be loaded or changed right now.</Text><Pressable accessibilityRole="button" onPress={() => resetPrivacyScreen()} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: C.deep, fontWeight: '700', fontSize: 14 }}>Try again</Text></Pressable></View>}

      <View style={s.card}><Text style={s.cardTitle}>Where your things are kept</Text>{accountsAvailable() ? <Text style={s.description}>With your account: your closet, quiz answers, saved looks and the photo of you that you chose to save. Only you can open them after logging in. This device keeps a copy while you’re logged in and clears it when you log out.</Text> : <Text style={s.description}>On this device: your closet, quiz answers and saved looks.</Text>}<Text style={s.description}>On this device only: fairness checks.</Text><Text style={s.description}>Sent only when you use them: clothing photos go to recognition and the fairness check, and your photo goes to try-on.</Text></View>

      <LinearGradient colors={['#27483C', '#243528']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.hero}>
        <View style={s.orbitOne} /><View style={s.orbitTwo} />
        <View style={s.heroIcon}><Icon name="shield-checkmark-outline" color="#E5EFE8" size={30} /></View>
        <View style={{ flex: 1 }}><Text style={s.heroTitle}>A little more peace of mind.</Text><Text style={s.heroText}>{offline ? 'Connect the cloud service to use these controls.' : 'Your saved choices are loaded below.'}</Text><View style={s.heroTag}><View style={[s.tealDot, offline && { backgroundColor: '#D9A58F' }]} /><Text style={s.heroTagText}>{offline ? 'Not connected' : visibilityState === 'loading' ? 'Connecting…' : 'You’re in control'}</Text></View></View>
      </LinearGradient>

      <View style={s.sectionLine}><Text style={s.sectionTitle}>PRIVACY PREFERENCES</Text><Icon name="options-outline" color={C.muted} size={17} /></View>
      <View style={s.card}>
        <View style={s.cardHeader}><View style={s.iconBox}><Icon name="people-outline" /></View><View style={s.cardHeading}><Text style={s.cardTitle}>Closet Visibility</Text><Text style={s.description}>Your closet starts private. Choose who can see it.</Text></View></View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Closet visibility: ${privacy}`} accessibilityState={{ expanded: dropdown, disabled: visibilityState !== 'ready' }} disabled={visibilityState !== 'ready'} onPress={() => setDropdown(!dropdown)} style={({ pressed }) => [s.selector, dropdown && { borderColor: C.purple }, pressed && s.pressed]}>
          <View style={s.row}><Icon name={selected.icon} color={C.indigo} size={19} /><Text style={s.selectionText}>{privacy}</Text></View><Icon name={dropdown ? 'chevron-up' : 'chevron-down'} color={C.indigo} size={19} />
        </Pressable>
        {menuMounted && <Animated.View style={{ overflow: 'hidden', maxHeight: menuProgress.interpolate({ inputRange: [0, 1], outputRange: [0, 240] }), opacity: menuProgress }}>
          <View style={s.menu}>{choices.map(option => <Pressable key={option.label} accessibilityRole="button" accessibilityState={{ selected: option.label === privacy }} onPress={() => { void changeVisibility(option.label); }} style={({ pressed }) => [s.option, option.label === privacy && s.selectedOption, pressed && s.pressed]}>
            <Icon name={option.icon} color={option.label === privacy ? C.purple : C.muted} size={20} /><View style={{ flex: 1 }}><Text style={s.optionTitle}>{option.label}</Text><Text style={s.optionDescription}>{option.description}</Text></View>{option.label === privacy && <Icon name="checkmark-circle" color={C.purple} size={21} />}
          </Pressable>)}</View>
        </Animated.View>}
        <View style={s.hint}><Icon name="information-circle-outline" size={15} color={C.muted} /><Text style={s.hintText}>{selected.description}</Text></View>
        {!offline && <Text accessibilityLiveRegion="polite" style={[s.description, { marginTop: 12 }]}>{visibilityMessage}</Text>}
        <Text style={[s.hintText, { marginTop: 8 }]}>Your choice is saved, but sharing closets with other people isn’t built yet.</Text>
      </View>

      <PhotoRetentionSettings />
      <PhotoLibrary onCount={setPhotoCount} />

      <View style={[s.card, s.mirrorCard]}>
        {!offline && <Text accessibilityLiveRegion="polite" style={s.description}>{mirrorPreference.message}</Text>}
        {!offline && mirrorPreference.state === 'error' && <Pressable accessibilityRole="button" onPress={mirrorPreference.retry} style={{ paddingVertical: 12 }}><Text style={{ color: C.deep }}>Try again</Text></Pressable>}
        <View style={s.cardHeader}>
          <View style={[s.iconBox, { backgroundColor: '#E9F8F6' }]}><Icon name="scan-outline" color={C.teal} /></View>
          <View style={s.cardHeading}><View style={s.mirrorTitleRow}><Text style={s.cardTitle}>Private Mirror</Text><Text style={s.previewBadge}>PREVIEW</Text></View><Text style={s.description}>Hide who you are in cloud previews.</Text></View>
        </View>
        <View style={s.toggleRow}>
          <View style={s.row}><View style={[s.statusDot, { backgroundColor: privateMirror ? C.teal : '#A5BDAD' }]} /><Text style={[s.statusText, privateMirror && { color: '#365440' }]}>{privateMirror ? 'Private Mirror is on' : 'Private Mirror is off'}</Text></View>
          <Toggle enabled={privateMirror} disabled={mirrorPreference.state !== 'ready'} onChange={() => { void mirrorPreference.save(!privateMirror); }} label="Private Mirror preview" />
        </View>
        <View style={s.mirrorMode}>
          <Icon name={privateMirror ? 'person-outline' : 'camera-outline'} color={privateMirror ? C.teal : C.purple} size={24} />
          <View style={{ flex: 1 }}><Text style={s.optionTitle}>{privateMirror ? 'A plain figure is shown' : 'Your photo is shown'}</Text><Text style={s.optionDescription}>{privateMirror ? 'Cloud previews show a simple drawn figure instead of you.' : 'Cloud previews show a smaller copy of your photo.'}</Text></View>
        </View>
        <View style={s.hint}><Icon name="information-circle-outline" size={15} color={C.muted} /><Text style={s.hintText}>This is for photos uploaded on this screen. The Try on page is separate and uses your real photo.</Text></View>
      </View>

      <PrivacyExtras data={data} setData={setData} notify={setNotice} Toggle={Toggle} />
      <SecurityActivity />
      <View style={[s.sectionLine, { marginTop: 30 }]}><Text style={s.sectionTitle}>YOUR DATA</Text></View>
      <View style={s.dataCard}><View style={s.dataHeading}><View style={s.iconBox}><Icon name="server-outline" color={C.indigo} /></View><View style={{ flex: 1 }}><Text style={s.cardTitle}>Delete my cloud data</Text><Text style={s.description}>{offline ? 'Can’t check while not connected' : (storedCount + photoCount) ? `${storedCount + photoCount} saved records and photos` : 'Nothing saved in the cloud'}</Text></View><Icon name={storedCount ? 'cloud-outline' : 'checkmark-circle-outline'} color={storedCount ? C.lavender : C.teal} size={25} /></View>
        <Text style={s.dataDescription}>Removes everything saved by this screen. Clothes and looks on this device stay.</Text>
        <Pressable accessibilityRole="button" onPress={() => setConfirm(true)} style={({ pressed }) => [s.deleteButton, pressed && s.pressed]}><Icon name="trash-outline" color={C.deep} size={19} /><Text style={s.deleteText}>Delete cloud data</Text><Icon name="arrow-forward" color={C.deep} size={18} /></Pressable>
        <Text style={s.demoNote}>This can’t be undone.</Text>
      </View>
      <View style={s.footer}><Icon name="lock-closed-outline" color={C.muted} size={13} /><Text style={s.footerText}>A student project by the FitCheck team.</Text></View>
      <Pressable accessibilityRole="link" accessibilityLabel="Read Fitcheck Privacy Policy" onPress={() => {
        if (privacyPolicyUrl) {
          Linking.openURL(privacyPolicyUrl).catch(() => setNotice('Unable to open the Privacy Policy. Please try again.'));
        } else {
          setPolicyVisible(true);
        }
      }} style={({ pressed }) => [s.policyLink, pressed && s.pressed]}>
        <Text style={s.policyLinkText}>Privacy Policy</Text>
      </Pressable>
    </ScrollView>
    {notice && <Pressable accessibilityRole="button" accessibilityLabel={`${notice} Dismiss message`} accessibilityLiveRegion="polite" onPress={() => setNotice(null)} style={s.toast}><Icon name="checkmark-circle" color={C.teal} /><Text style={s.toastText}>{notice}</Text><Icon name="close" size={17} color={C.muted} /></Pressable>}
    <Modal visible={confirm} transparent animationType="fade" onRequestClose={() => setConfirm(false)}>
      <View style={s.modalOverlay}><Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Dismiss confirmation" accessibilityRole="button" onPress={() => setConfirm(false)} /><View style={s.modalCard} accessibilityViewIsModal>
        <View style={s.modalIcon}><Icon name="trash-outline" color={C.deep} size={30} /></View><Text style={s.modalTitle}>Delete cloud data?</Text><Text style={s.modalDescription}>This action will permanently delete your stored information and cannot be undone.</Text><Text style={s.modalDemo}>{accountsAvailable() ? 'Your closet, saved looks, quiz answers and saved photo of you are deleted from your account and this device. You stay logged in and can start fresh.' : 'Your privacy settings and the photos on this screen are deleted from FitCheck’s computer. Your closet on this device stays.'} Photos already sent to recognition or try-on are not covered.</Text>
        <Pressable accessibilityRole="button" style={({ pressed }) => [s.confirmButton, pressed && s.pressed]} disabled={deletingAll} onPress={() => { void deleteAll(); }}><Text style={s.confirmText}>{deletingAll ? 'Deleting...' : 'Delete Data'}</Text></Pressable>
        <Text accessibilityLiveRegion="polite" style={s.description}>{deleteError}</Text>
        <Pressable accessibilityRole="button" disabled={deletingAll} style={({ pressed }) => [s.cancelButton, pressed && s.pressed]} onPress={() => setConfirm(false)}><Text style={s.cancelText}>Cancel</Text></Pressable>
      </View></View>
    </Modal>
    <Modal visible={policyVisible} animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setPolicyVisible(false)}>
      <SafeAreaView style={s.safe}>
        <ScrollView contentContainerStyle={s.content}>
          <PageHeader label="Privacy & data" onBack={() => setPolicyVisible(false)} />
          <View style={s.heading}>
            <Text style={s.eyebrow}>PRIVACY & TRANSPARENCY</Text>
            <Text accessibilityRole="header" style={s.title}>Privacy Policy<Text style={{ color: C.purple }}>.</Text></Text>
            <Text style={s.subtitle}>How FitCheck handles information.</Text>
          </View>
          <View style={s.card}>
            <Text style={s.eyebrow}>STUDENT PROJECT</Text>
            <Text style={s.description}>FitCheck is a student project. This page explains in plain words how the app handles information today. It isn’t a legal policy.</Text>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.cardTitle}>How it works</Text>
            <Text style={s.description}>Your privacy settings are saved to a private online account made just for this app. Photos you upload on this screen are kept on FitCheck’s own computer, which also looks out for unusual sign-ins. Reading clothes, try-on and the fairness check are separate.</Text>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.cardTitle}>Privacy preferences</Text>
            <Text style={s.description}>Preferences are saved to your account. Uploaded originals are removed after processing or when their deadline is due, unless you choose manual deletion. Timed cleanup happens while FitCheck’s computer is on.</Text>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.cardTitle}>Private Mirror preview</Text>
            <Text style={s.description}>Private Mirror makes a simple preview that doesn’t show who you are. It doesn’t copy your body shape, and it isn’t the same as Try on.</Text>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.cardTitle}>Deleting your data</Text>
            <Text style={s.description}>You can edit or forget saved preferences, delete records and photos by category, or delete all saved app data. Closet deletion also removes saved outfits. Deletion removes account-owned data from active app storage. Local files on your device and provider backups are outside this control.</Text>
          </View>
          <View style={s.card}>
            <Text accessibilityRole="header" style={s.cardTitle}>Exporting your closet</Text>
            <Text style={s.description}>Download My Data exports saved preferences and records. Browser ZIP downloads include retained photo files. Mobile exports contain metadata as JSON.</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  </SafeAreaView></OfflineContext.Provider>;
}

export default function App() {
  const [generation, setGeneration] = useState(0);
  useEffect(() => onPrivacyReset(() => setGeneration(value => value + 1)), []);
  return <SafeAreaProvider><PrivacyDataScreen key={generation} /></SafeAreaProvider>;
}

const s = StyleSheet.create({
  offline: { borderRadius: 18, padding: 18, marginBottom: 14, backgroundColor: '#FFF3EC', borderWidth: 1, borderColor: '#E9C9B8' },
  mirrorCard: { borderColor: '#CBEAE6' },
  mirrorTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  previewBadge: { color: C.indigo, backgroundColor: '#E8EDDF', fontSize: 8, fontWeight: '700', letterSpacing: 0.6, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 5 },
  mirrorMode: { marginTop: 16, backgroundColor: '#FAF9F6', borderRadius: 13, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 12 },
  policyLink: { alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 12 },
  policyLinkText: { color: C.indigo, fontSize: 10, textDecorationLine: 'underline' },
  safe: { flex: 1, backgroundColor: C.background }, content: { padding: 24, paddingTop: 12, paddingBottom: 30, width: '100%', maxWidth: 560, alignSelf: 'center' },
  topbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, back: { width: 42, height: 42, borderRadius: 15, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#EAF2ED' }, brand: { flexDirection: 'row', gap: 7, alignItems: 'center' }, brandDot: { width: 10, height: 10, borderRadius: 3, backgroundColor: C.purple, transform: [{ rotate: '45deg' }] }, brandText: { color: C.deep, fontSize: 13, fontWeight: '800', letterSpacing: 3 }, secureBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 }, secureText: { color: '#365440', fontSize: 9, fontWeight: '700', letterSpacing: 1 },
  heading: { marginTop: 30, marginBottom: 25 }, eyebrow: { color: C.purple, fontSize: 10, fontWeight: '700', letterSpacing: 1.8, marginBottom: 10 }, title: { color: C.deep, fontFamily: SERIF, fontSize: 34, letterSpacing: -1.3 }, subtitle: { color: C.muted, fontSize: 14, lineHeight: 22, marginTop: 10, maxWidth: 310 },
  hero: { borderRadius: 23, padding: 22, flexDirection: 'row', alignItems: 'center', gap: 15, overflow: 'hidden' }, heroIcon: { width: 56, height: 64, backgroundColor: '#FFFFFF15', borderRadius: 18, borderWidth: 1, borderColor: '#FFFFFF25', justifyContent: 'center', alignItems: 'center' }, heroTitle: { color: '#FFFFFF', fontSize: 16, lineHeight: 22, fontWeight: '700' }, heroText: { color: '#DCE8E0', fontSize: 12, lineHeight: 18, marginTop: 5 }, heroTag: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 12 }, tealDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.teal }, heroTagText: { color: '#D7F9F5', fontSize: 10, fontWeight: '600' }, orbitOne: { position: 'absolute', width: 200, height: 200, borderRadius: 100, borderWidth: 1, borderColor: '#FFFFFF13', right: -65, top: -60 }, orbitTwo: { position: 'absolute', width: 140, height: 140, borderRadius: 70, borderWidth: 1, borderColor: '#FFFFFF13', right: -35, top: -30 },
  sectionLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 28, marginBottom: 14, gap: 8 }, sectionTitle: { color: C.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1.6 }, card: { backgroundColor: '#FFFFFF', borderRadius: 22, padding: 20, marginBottom: 14, borderWidth: 1, borderColor: '#D9DCD1', shadowColor: C.indigo, shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.04, shadowRadius: 14, elevation: 2 }, cardHeader: { flexDirection: 'row', gap: 13, alignItems: 'flex-start' }, iconBox: { width: 42, height: 42, backgroundColor: '#E8EDDF', borderRadius: 13, alignItems: 'center', justifyContent: 'center' }, cardHeading: { flex: 1 }, cardTitle: { color: C.text, fontSize: 16, fontWeight: '700', marginTop: 1 }, description: { color: C.muted, fontSize: 12, lineHeight: 19, marginTop: 5 }, selector: { marginTop: 20, borderWidth: 1, borderColor: '#E2EDE6', borderRadius: 13, padding: 14, backgroundColor: '#FAF9F6', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, row: { flexDirection: 'row', gap: 10, alignItems: 'center' }, selectionText: { color: C.indigo, fontSize: 14, fontWeight: '600' }, hint: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 13 }, hintText: { flex: 1, color: C.muted, fontSize: 10, lineHeight: 16 }, menu: { marginTop: 8, gap: 4 }, option: { flexDirection: 'row', gap: 10, alignItems: 'center', padding: 10, borderRadius: 12 }, selectedOption: { backgroundColor: '#E8EDDF' }, optionTitle: { fontSize: 13, fontWeight: '600', color: C.text }, optionDescription: { fontSize: 10, color: C.muted, marginTop: 3 }, toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 20 }, statusDot: { width: 6, height: 6, borderRadius: 3 }, statusText: { color: C.muted, fontSize: 12, fontWeight: '500' }, toggle: { width: 52, height: 30, borderRadius: 20, padding: 4 }, knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#FFFFFF', shadowColor: '#000000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.12, shadowRadius: 2, elevation: 2 }, divider: { height: 1, backgroundColor: '#EFF5F1', marginTop: 17 }, localLabel: { fontSize: 8, letterSpacing: 0.5, color: C.muted }, dataCard: { borderRadius: 22, padding: 20, backgroundColor: '#E8EDDF', borderWidth: 1, borderColor: '#D9DCD1' }, dataHeading: { flexDirection: 'row', gap: 12, alignItems: 'center' }, dataDescription: { color: '#748F7D', fontSize: 12, lineHeight: 20, marginTop: 16, marginBottom: 18 }, deleteButton: { borderWidth: 1, borderColor: '#24352850', borderRadius: 13, padding: 15, flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: '#FFFFFF65' }, deleteText: { flex: 1, fontSize: 13, fontWeight: '700', color: C.deep }, demoNote: { fontSize: 9, textAlign: 'center', color: C.muted, lineHeight: 15, marginTop: 12 }, footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 25 }, footerText: { color: C.muted, fontSize: 10 }, pressed: { opacity: 0.65 },
  toast: { position: 'absolute', bottom: Platform.OS === 'ios' ? 40 : 24, left: 20, right: 20, maxWidth: 520, alignSelf: 'center', borderRadius: 16, backgroundColor: '#FFFFFF', padding: 17, flexDirection: 'row', alignItems: 'center', gap: 10, shadowColor: C.deep, shadowOpacity: 0.15, shadowRadius: 20, shadowOffset: { width: 0, height: 4 }, elevation: 8, borderWidth: 1, borderColor: '#DAF2EC' }, toastText: { flex: 1, fontSize: 13, color: C.text, lineHeight: 20 }, modalOverlay: { flex: 1, backgroundColor: '#20312680', justifyContent: 'center', alignItems: 'center', padding: 28 }, modalCard: { width: '100%', maxWidth: 380, backgroundColor: '#FFFFFF', borderRadius: 28, padding: 26, alignItems: 'center' }, modalIcon: { width: 64, height: 64, borderRadius: 22, backgroundColor: '#E8EDDF', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }, modalTitle: { color: C.deep, fontSize: 24, fontWeight: '700' }, modalDescription: { textAlign: 'center', color: C.muted, fontSize: 14, lineHeight: 23, marginTop: 13 }, modalDemo: { fontSize: 11, color: C.indigo, textAlign: 'center', lineHeight: 18, marginTop: 13, marginBottom: 23 }, confirmButton: { backgroundColor: C.purple, borderRadius: 14, padding: 16, width: '100%', alignItems: 'center' }, confirmText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' }, cancelButton: { padding: 16, width: '100%', alignItems: 'center', marginTop: 6 }, cancelText: { color: C.indigo, fontSize: 14, fontWeight: '600' },
});
