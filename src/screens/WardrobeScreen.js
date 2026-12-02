import { SERIF } from '../theme';
import Collections from '../features/collections/App';
import { itemImageSource, resolveImageUri } from '../features/collections/photoSource';
import { router, useLocalSearchParams } from 'expo-router';
import { processPhoto, importPhotoUrl } from '../features/recognition/photoService';
import { applyRecognition } from '../features/recognition/recognitionAdapter';
import { suggestDetails } from '../features/recognition/suggestDetails';
import { cutOutGarment } from '../features/recognition/cutoutService';
import { garmentUri } from '../features/wardrobe/garmentImage';
import { photoToJpeg } from '../services/photoJpeg';
import { confirmAction } from '../components/confirm';
import { StatusBar } from 'expo-status-bar';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { WARDROBE as DEMO_ITEMS } from '../features/suggest/outfitRecommendations';
import {
  OCCASIONS,
  WARDROBE_CATEGORIES,
  addPersonalItem,
  filterWardrobeItems,
  moveToRecentlyDeleted,
  permanentlyDeleteItem,
  restoreDeletedItem,
  setItemAvailability,
  setWardrobeMode,
  updatePersonalItem,
} from '../features/wardrobe/wardrobeModel';
import {
  deleteWardrobePhoto,
  saveWardrobePhoto,
  wardrobePhotoExists,
} from '../features/wardrobe/wardrobeStorage';

const CATEGORY_LABELS = {
  all: 'All pieces',
  onepiece: 'Dresses & suits',
  top: 'Tops',
  bottom: 'Bottoms',
  shoes: 'Shoes',
  layer: 'Outerwear & layers',
  accessory: 'Accessories',
};
const COLOR_FAMILIES = ['Neutrals', 'Earth Tones', 'Pastels', 'Brights', 'Darks', 'Monochrome'];
const FITS = ['Slim/Fitted', 'Regular', 'Relaxed', 'Oversized'];
const SEASONS = ['Spring', 'Summer', 'Fall', 'Winter'];
const WEATHER_TAGS = [
  { id: 'cold', label: 'Cold' },
  { id: 'mild', label: 'Mild' },
  { id: 'hot', label: 'Hot' },
  { id: 'rainy', label: 'Rainy' },
];
const COLORS = {
  background: '#FAF9F6',
  ink: '#202B27',
  muted: '#6C7771',
  green: '#27483C',
  lime: '#E8EDDF',
  line: '#DCE3DC',
  white: '#FFFFFF',
  error: '#9B3F35',
};

function createItemId() {
  return `item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function toggleValue(values, value) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}

function ActionButton({ title, onPress, secondary = false, disabled = false, accessibilityLabel }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,
        secondary && styles.actionButtonSecondary,
        disabled && styles.disabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      <Text style={[styles.actionButtonText, secondary && styles.actionButtonTextSecondary]}>
        {title}
      </Text>
    </Pressable>
  );
}

function FilterDropdown({
  label,
  options,
  selected,
  expanded,
  onToggle,
  onSelect,
  multi = false,
  formControl = false,
}) {
  const isSelected = (option) => (
    Array.isArray(selected) ? selected.includes(option.value) : option.value === selected
  );
  const selectedLabel = options.filter(isSelected).map((option) => option.label).join(', ') || 'Select...';

  return (
    <View style={formControl ? styles.formDropdownGroup : styles.filterDropdownGroup}>
      <Text style={formControl ? styles.formLabel : styles.filterDropdownLabel}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? 'Close' : 'Open'} ${label} dropdown: ${selectedLabel}`}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={styles.filterDropdownTrigger}
      >
        <Text numberOfLines={1} style={styles.filterDropdownValue}>{selectedLabel}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={COLORS.green} />
      </Pressable>
      {expanded ? (
        <ScrollView
          style={styles.filterDropdownMenu}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
        >
          {options.map((option) => (
            <Pressable
              key={String(option.value)}
              accessibilityRole={multi ? 'checkbox' : 'button'}
              accessibilityState={{ checked: isSelected(option), selected: isSelected(option) }}
              onPress={() => onSelect(option.value)}
              style={styles.filterDropdownOption}
            >
              <Text style={styles.filterDropdownOptionText}>{option.label}</Text>
              {isSelected(option) ? (
                <Ionicons name="checkmark" size={16} color={COLORS.green} />
              ) : null}
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

function ChoiceDropdown({ label, values, selected, onSelect, multi = false }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <FilterDropdown
      label={label}
      options={values.map((value) => ({ value, label: value }))}
      selected={selected}
      expanded={expanded}
      onToggle={() => setExpanded((current) => !current)}
      onSelect={onSelect}
      multi={multi}
      formControl
    />
  );
}

function WardrobeCard({ item, mode, onEdit, onToggleAvailability, onDelete, photoMissing }) {
  return (
    <View style={styles.itemCard}>
      <View style={styles.itemImageWrap}>
        {garmentUri(item) && !photoMissing ? (
          <Image
            accessibilityLabel={`${item.name} clothing photo`}
            source={itemImageSource(garmentUri(item))}
            style={[styles.itemImage, (item.cutoutUri || item.demo) && styles.itemGarment]}
            resizeMode={item.cutoutUri || item.demo ? 'contain' : 'cover'}
            onError={onEdit.markPhotoMissing}
          />
        ) : (
          <View style={[styles.itemPlaceholder, item.colorHex && { backgroundColor: item.colorHex }]}>
            <Text style={styles.itemPlaceholderText}>
              {photoMissing ? 'PHOTO\nMISSING' : item.category.toUpperCase()}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.itemDetails}>
        <View style={styles.itemTitleRow}>
          <Text style={styles.itemName}>{item.name}</Text>
          <Text style={[styles.availabilityTag, item.available ? styles.availableTag : styles.unavailableTag]}>
            {item.available ? 'AVAILABLE' : 'UNAVAILABLE'}
          </Text>
        </View>
        <Text style={styles.itemMeta}>
          {[CATEGORY_LABELS[item.category], item.clothingType, item.color, item.fit]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {item.size ? <Text style={styles.itemMeta}>Size {item.size}{item.sizeSystem ? ` · ${item.sizeSystem}` : ''}</Text> : null}
        {mode === 'demo' ? <Text style={styles.demoLabel}>DEMO PIECE · {(item.occasions || []).join(', ')}</Text> : null}
        {mode === 'personal' && !item.occasions?.length ? <Text style={styles.needsOccasion}>Not in outfits yet: edit it and pick an occasion.</Text> : null}
        <View style={styles.itemActions}>
          <ActionButton
            title={item.available ? 'Mark unavailable' : 'Mark available'}
            secondary
            onPress={() => onToggleAvailability(!item.available)}
          />
          {mode === 'demo' && ['top', 'layer'].includes(item.category) ? <ActionButton title="Try on" secondary onPress={() => router.push({ pathname: '/try-on', params: { demo: '1', items: item.id } })} /> : null}
          {mode === 'personal' ? (
            <>
              <ActionButton title="Edit" secondary onPress={onEdit.open} />
              {item.photoUri && ['top', 'layer'].includes(item.category) ? <ActionButton title="Try on" secondary onPress={() => router.push({ pathname: '/try-on', params: { items: item.id } })} /> : null}
              {item.photoUri ? <ActionButton title="Fairness check" secondary onPress={() => router.push({ pathname: '/analysis', params: { items: item.id } })} /> : null}
              <ActionButton title="Delete" secondary onPress={onDelete} />
            </>
          ) : null}
        </View>
      </View>
    </View>
  );
}

export default function WardrobeScreen({
  wardrobeState,
  storageError = '',
  onWardrobeChange,
  onClose,
}) {
  const { item: initialItem } = useLocalSearchParams();
  const { mode } = wardrobeState;
  const demoItems = DEMO_ITEMS.map((item) => ({
    ...item,
    available: wardrobeState.demoAvailability[item.id] ?? true,
  }));
  const allItems = mode === 'demo' ? demoItems : wardrobeState.personalItems;
  const [view, setView] = useState('active');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [fitFilter, setFitFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState(null);
  const [openFilters, setOpenFilters] = useState({});
  const [sort, setSort] = useState('recent');
  const [editingItem, setEditingItem] = useState(null);
  const [form, setForm] = useState(null);
  const [photoDraftUri, setPhotoDraftUri] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoChanged, setPhotoChanged] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [missingPhotos, setMissingPhotos] = useState([]);
  const [notice, setNotice] = useState('');
  const typed = useRef(new Set());
  const [photoError, setPhotoError] = useState('');
  const [cutout, setCutout] = useState({ state: 'none', uri: '', note: '' });
  const cutoutRun = useRef(0);

  useEffect(() => {
    const item = wardrobeState.personalItems.find((entry) => entry.id === initialItem);
    if (item) openEditItem(item);
    // Apply deep-link selection once; edits remain in the review form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialItem]);

  const visibleItems = view === 'deleted'
    ? wardrobeState.recentlyDeleted
    : filterWardrobeItems(allItems, {
      search,
      category,
      colorFamily: colorFilter,
      fit: fitFilter,
      clothingType: typeFilter,
      availability: availabilityFilter,
      sort,
    });

  function openNewItem() {
    typed.current = new Set();
    setEditingItem(null);
    setForm({
      id: createItemId(),
      name: '',
      category: 'top',
      clothingType: '',
      color: '',
      colorFamily: '',
      colorHex: '',
      fit: '',
      size: '',
      sizeSystem: '',
      styleTags: [],
      seasons: [],
      weatherTags: [],
      weatherNotes: '',
      warmth: '',
      coverage: '',
      waterproof: false,
      occasions: [],
      available: true,
      photoUri: null,
      cutoutUri: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    setCutout({ state: 'none', uri: '', note: '' });
    setPhotoDraftUri('');
    setPhotoChanged(false);
    setFormError('');
    setPhotoError('');
    setView('edit');
  }

  function openEditItem(item) {
    // Details already saved count as the user's own, so reading the photo again keeps them.
    typed.current = new Set(['name', 'category', 'clothingType', 'color', 'colorFamily', 'material', 'design', 'fit', 'occasions', 'styleTags', 'weatherTags', 'warmth', 'coverage'].filter((key) => (Array.isArray(item[key]) ? item[key].length : item[key])));
    setEditingItem(item);
    setForm({
      ...item,
      styleTags: item.styleTags || [],
      seasons: item.seasons || [],
      weatherTags: item.weatherTags || [],
      occasions: item.occasions || [],
      waterproof: item.waterproof === true,
    });
    setCutout(item.cutoutUri ? { state: 'done', uri: item.cutoutUri, note: '' } : { state: 'none', uri: '', note: '' });
    setPhotoDraftUri(resolveImageUri(item.photoUri) || '');
    setPhotoChanged(false);
    setFormError('');
    setPhotoError('');
    setView('edit');
  }

  function closeForm() {
    cutoutRun.current += 1;
    setForm(null);
    setEditingItem(null);
    setPhotoDraftUri('');
    setPhotoChanged(false);
    setFormError('');
    setView('active');
  }

  async function choosePhoto(fromCamera) {
    setPhotoError('');
    try {
      if (fromCamera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setPhotoError('Camera access was not granted. You can still choose a photo from your library.');
          return;
        }
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [4, 5],
          quality: 0.9,
        })
        : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          allowsEditing: true,
          aspect: [4, 5],
          quality: 0.9,
        });
      if (result.canceled) return;
      const asset = result.assets?.[0];
      if (!asset?.uri || (asset.type && asset.type !== 'image')) {
        setPhotoError('The selected file is not a supported clothing image.');
        return;
      }
      const { uri } = await photoToJpeg(asset);
      setPhotoDraftUri(uri);
      setPhotoChanged(true);
      await Promise.all([removeBackground(uri), recognizePhoto(uri)]);
    } catch (error) {
      setPhotoError(fromCamera ? 'No camera is available here. Choose a photo from your library instead.' : `The clothing photo could not be opened: ${error.message}`);
    }
  }

  // Every new photo becomes a garment: the background is removed as soon as the photo is chosen.
  async function removeBackground(uri) {
    const run = ++cutoutRun.current;
    setForm((current) => (current ? { ...current, cutoutUri: null } : current));
    setCutout({ state: 'working', uri: '', note: '' });
    try {
      const garment = await cutOutGarment(uri);
      if (run !== cutoutRun.current) return;
      if (!garment) { setCutout({ state: 'failed', uri: '', note: 'FitCheck couldn’t separate this piece cleanly, so the full photo will be used. A plainer background usually helps.' }); return; }
      setCutout({ state: 'done', uri: garment.uri, note: '' });
      setForm((current) => (current ? { ...current, cutoutUri: garment.uri, garmentColor: garment.color } : current));
    } catch {
      if (run === cutoutRun.current) setCutout({ state: 'failed', uri: '', note: 'The background couldn’t be removed right now, so the full photo will be used.' });
    }
  }

  // Fill in what the photo shows, but never replace something the user typed or chose.
  function fillFrom(current, tags, extra) {
    const suggested = suggestDetails(tags);
    const filled = { ...applyRecognition(current, tags), ...extra };
    // Suggestions only fill blanks, so the piece can appear in outfits right away.
    const blank = (value) => value === '' || value === undefined || value === null || (Array.isArray(value) && !value.length);
    for (const [key, value] of Object.entries(suggested)) if (blank(filled[key])) filled[key] = value;
    const next = filled;
    for (const key of typed.current) next[key] = current[key];
    return next;
  }
  async function recognizePhoto(uri = photoDraftUri) {
    if (!uri || busy) return;
    setBusy(true); setPhotoError('');
    try {
      const { url, tags } = await processPhoto({ uri, fileName: 'clothing.jpg', mimeType: 'image/jpeg' });
      if (!tags) throw new Error('unavailable');
      setForm((current) => (current ? fillFrom(current, tags, { recognitionPhotoUrl: url }) : current));
    } catch { setPhotoError('FitCheck couldn’t read this photo right now. You can still fill in the details yourself.'); }
    finally { setBusy(false); }
  }
  async function importUrl() {
    if (busy || !photoUrl.trim()) return;
    setBusy(true); setPhotoError('');
    try {
      const result = await importPhotoUrl(photoUrl);
      setPhotoDraftUri(result.url); setPhotoChanged(true);
      void removeBackground(result.url);
      setForm((current) => (result.tags ? fillFrom(current, result.tags, { recognitionPhotoUrl: result.url }) : { ...current, recognitionPhotoUrl: result.url }));
      if (result.tagging_error) setPhotoError(result.tagging_error);
    } catch (error) { setPhotoError(error.message); }
    finally { setBusy(false); }
  }

  async function rotatePhoto(degrees) {
    if (!photoDraftUri) return;
    setBusy(true);
    setFormError('');
    try {
      const context = ImageManipulator.ImageManipulator.manipulate(photoDraftUri);
      context.rotate(degrees);
      const image = await context.renderAsync();
      const result = await image.saveAsync({
        format: ImageManipulator.SaveFormat.JPEG,
        compress: 0.9,
      });
      setPhotoDraftUri(result.uri);
      setPhotoChanged(true);
      await removeBackground(result.uri);
    } catch (error) {
      setPhotoError(`The photo could not be rotated: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function saveItem() {
    if (!form?.name.trim()) {
      setFormError('Add a name for this clothing item.');
      return;
    }
    setBusy(true);
    setFormError('');
    let newPhotoUri = null;
    try {
      let photoUri = form.photoUri || null;
      if (photoChanged) {
        photoUri = photoDraftUri
          ? await saveWardrobePhoto(photoDraftUri, form.id)
          : null;
        if (photoUri) newPhotoUri = photoUri;
      }
      const item = {
        ...form,
        name: form.name.trim(),
        color: form.color.trim(),
        clothingType: form.clothingType.trim(),
        styleTags: form.styleTags.filter(Boolean),
        weatherNotes: form.weatherNotes.trim(),
        photoUri,
        cutoutUri: photoUri ? form.cutoutUri || null : null,
        colorHex: form.garmentColor || form.colorHex || '',
        updatedAt: new Date().toISOString(),
      };
      const nextState = editingItem
        ? updatePersonalItem(wardrobeState, item)
        : addPersonalItem(wardrobeState, item);
      await onWardrobeChange(nextState);
      if (editingItem?.photoUri && editingItem.photoUri !== photoUri) {
        try {
          await deleteWardrobePhoto(editingItem.photoUri);
        } catch (error) {
          setNotice(`Item saved, but its replaced photo could not be removed: ${error.message}`);
        }
      }
      setMissingPhotos((current) => current.filter((id) => id !== item.id));
      closeForm();
      setNotice(item.occasions.length ? '' : `${item.name} is saved. To see it in outfits, edit it and pick at least one occasion.`);
    } catch (error) {
      if (newPhotoUri) {
        try {
          await deleteWardrobePhoto(newPhotoUri);
        } catch (cleanupError) {
          setFormError(`${error.message} The unused photo file also could not be cleaned up: ${cleanupError.message}`);
          setBusy(false);
          return;
        }
      }
      setFormError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleAvailability(item, available) {
    setNotice('');
    try {
      await onWardrobeChange(setItemAvailability(wardrobeState, mode, item.id, available));
    } catch (error) {
      setNotice(`Availability could not be updated: ${error.message}`);
    }
  }

  function deleteItem(item) {
    confirmAction({
      title: `Delete ${item.name}?`,
      message: 'It stays in Recently Deleted for 30 days, so you can bring it back.',
      confirmLabel: 'Delete',
      onConfirm: async () => {
        try {
          await onWardrobeChange(moveToRecentlyDeleted(wardrobeState, item.id));
          setNotice('');
        } catch (error) {
          setNotice(`The clothing item could not be deleted: ${error.message}`);
        }
      },
    });
  }

  async function restoreItem(item) {
    try {
      await onWardrobeChange(restoreDeletedItem(wardrobeState, item.id));
      setNotice('');
    } catch (error) {
      setNotice(`The clothing item could not be restored: ${error.message}`);
    }
  }

  function permanentlyDelete(item) {
    confirmAction({
      title: 'Delete permanently?',
      message: `${item.name} and its saved photo will be removed for good. This can't be undone.`,
      confirmLabel: 'Delete permanently',
      onConfirm: async () => {
        try {
          await onWardrobeChange(permanentlyDeleteItem(wardrobeState, item.id));
          if (item.photoUri) await deleteWardrobePhoto(item.photoUri);
          setNotice('');
        } catch (error) {
          setNotice(`The item was removed, but cleanup did not finish: ${error.message}`);
        }
      },
    });
  }

  async function switchMode(nextMode) {
    setNotice('');
    try {
      await onWardrobeChange(setWardrobeMode(wardrobeState, nextMode));
      setView('active');
      setCategory('');
    } catch (error) {
      setNotice(`Wardrobe mode could not be changed: ${error.message}`);
    }
  }

  function toggleFormList(key, value) {
    typed.current.add(key);
    setForm((current) => ({ ...current, [key]: toggleValue(current[key] || [], value) }));
  }

  function updateForm(key, value) {
    typed.current.add(key);
    setForm((current) => ({ ...current, [key]: value }));
  }

  function reportPhotoMissing(itemId) {
    setMissingPhotos((current) => current.includes(itemId) ? current : [...current, itemId]);
  }

  const dynamicColors = [...new Set(allItems.map((item) => item.colorFamily).filter(Boolean))];
  const dynamicFits = [...new Set(allItems.map((item) => item.fit).filter(Boolean))];
  const dynamicTypes = [...new Set(allItems.map((item) => item.clothingType).filter(Boolean))];

  const wardrobeTabs = (
    <View style={styles.tabRow}>
      {[
        { id: 'active', label: mode === 'demo' ? 'Demo pieces' : `My Pieces (${wardrobeState.personalItems.length})` },
        { id: 'collections', label: 'Wishlist' },
        ...(mode === 'personal' ? [{ id: 'deleted', label: `Recently Deleted (${wardrobeState.recentlyDeleted.length})` }] : []),
      ].map((tab) => {
        const selected = tab.id === view || (tab.id === 'active' && view === 'edit');
        return (
          <Pressable key={tab.id} accessibilityRole="tab" accessibilityState={{ selected }}
            onPress={() => { if (view === 'edit') closeForm(); setView(tab.id); }}
            style={[styles.tab, selected && styles.tabSelected]}>
            <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="dark" />
      {view === 'collections' ? (
        <>
          <View style={styles.content}>
            <View style={styles.topBar}>
              <Pressable accessibilityRole="button" onPress={onClose} style={styles.backButton}>
                <Text style={styles.backText}>← Home</Text>
              </Pressable>
              <View style={styles.brandGroup}>
                <View style={styles.brandMark}><Text style={styles.brandMarkText}>FC</Text></View>
                <View>
                  <Text style={styles.brandName}>FITCHECK</Text>
                  <Text style={styles.brandCaption}>WARDROBE</Text>
                </View>
              </View>
            </View>
            <View style={styles.hero}>
              <Text accessibilityRole="header" style={styles.title}>Wishlist.</Text>
              <Text style={styles.subtitle}>Clothes you’d like to own. When you get one, move it to your closet.</Text>
            </View>
            {wardrobeTabs}
          </View>
          <Collections embedded />
        </>
      ) : <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.content}>
          <View style={styles.topBar}>
            <Pressable accessibilityRole="button" onPress={onClose} style={styles.backButton}>
              <Text style={styles.backText}>← Home</Text>
            </Pressable>
            <View style={styles.brandGroup}>
              <View style={styles.brandMark}><Text style={styles.brandMarkText}>FC</Text></View>
              <View>
                <Text style={styles.brandName}>FITCHECK</Text>
                <Text style={styles.brandCaption}>WARDROBE</Text>
              </View>
            </View>
          </View>

          <View style={styles.hero}>
            <Text style={styles.eyebrow}>{mode === 'demo' ? 'EXPLORE THE SAMPLE CLOSET' : 'YOUR PERSONAL CLOSET'}</Text>
            <Text accessibilityRole="header" style={styles.title}>
              {view === 'deleted' ? 'Recently Deleted.' : view === 'edit' ? (editingItem ? 'Edit a piece.' : 'Add a piece.') : 'Wear what you own.'}
            </Text>
            <Text style={styles.subtitle}>
              {mode === 'demo'
                ? 'Demo pieces are examples only. They are kept separate from your personal clothes.'
                : 'Add the clothes you own. Pick at least one occasion for each piece so FitCheck can use it in outfits.'}
            </Text>
          </View>

          <View style={styles.modeRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: mode === 'personal' }}
              onPress={() => switchMode('personal')}
              style={[styles.modeChip, mode === 'personal' && styles.modeChipSelected]}
            >
              <Text style={[styles.modeChipText, mode === 'personal' && styles.modeChipTextSelected]}>Personal</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Switches to the separate sample wardrobe"
              accessibilityState={{ selected: mode === 'demo' }}
              onPress={() => switchMode('demo')}
              style={[styles.modeChip, mode === 'demo' && styles.modeChipSelected]}
            >
              <Text style={[styles.modeChipText, mode === 'demo' && styles.modeChipTextSelected]}>Demo Mode</Text>
            </Pressable>
          </View>

          {wardrobeTabs}

          {storageError ? <Text accessibilityRole="alert" style={styles.errorBanner}>{storageError}</Text> : null}
          {notice ? <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text> : null}

          {view === 'edit' && form ? (
            <View style={styles.form}>
              <Text style={styles.formIntro}>
                Start with a photo and FitCheck fills in the details. Check them before saving. Only the name and category are required.
              </Text>
              <Text style={styles.formLabel}>Photo of the clothing</Text>
              {photoDraftUri ? (
                <Image
                  accessibilityLabel="Preview of the clothing photo"
                  source={{ uri: form.cutoutUri || photoDraftUri }}
                  style={[styles.photoPreview, form.cutoutUri && styles.garmentPreview]}
                  resizeMode="contain"
                />
              ) : (
                <View style={styles.noPhotoPreview}>
                  <Text style={styles.itemPlaceholderText}>CLOTHING ONLY, NO PEOPLE</Text>
                </View>
              )}
              <View style={styles.formActionRow}>
                <ActionButton title={photoDraftUri ? 'Change photo' : 'Choose photo'} onPress={() => choosePhoto(false)} disabled={busy} />
                <ActionButton title="Take photo" secondary onPress={() => choosePhoto(true)} disabled={busy} />
              </View>
              {cutout.state === 'working' ? <Text accessibilityLiveRegion="polite" style={styles.formIntro}>Removing the background…</Text> : null}
              {cutout.state === 'failed' ? <Text accessibilityLiveRegion="polite" style={styles.formIntro}>{cutout.note}</Text> : null}
              {cutout.state === 'done' && form.cutoutUri ? <Text accessibilityLiveRegion="polite" style={styles.recognized}>✓ Background removed. This is how it looks in your outfits.</Text> : null}
              {busy ? <Text accessibilityLiveRegion="polite" style={styles.formIntro}>Reading your photo…</Text> : null}
              {!busy && form.recognition ? (
                <Text accessibilityLiveRegion="polite" style={styles.recognized}>
                  ✓ FitCheck filled in the details below, including occasions, so this piece can appear in outfits. Anything you chose yourself was kept. Please check them.
                </Text>
              ) : null}
              {photoDraftUri ? (
                <View style={styles.formActionRow}>
                  {cutout.state === 'done' ? <ActionButton title={form.cutoutUri ? 'Use full photo' : 'Use garment only'} secondary disabled={busy} onPress={() => setForm((current) => ({ ...current, cutoutUri: current.cutoutUri ? null : cutout.uri }))} />
                    : cutout.state !== 'working' ? <ActionButton title="Remove background" secondary disabled={busy} onPress={() => removeBackground(photoDraftUri)} /> : null}
                  <ActionButton title="Read photo again" secondary onPress={() => recognizePhoto()} disabled={busy} />
                  <ActionButton title="Rotate left" secondary onPress={() => rotatePhoto(-90)} disabled={busy} />
                  <ActionButton title="Rotate right" secondary onPress={() => rotatePhoto(90)} disabled={busy} />
                  <ActionButton
                    title="Remove photo"
                    secondary
                    disabled={busy}
                    onPress={() => {
                      cutoutRun.current += 1;
                      setCutout({ state: 'none', uri: '', note: '' });
                      setForm((current) => ({ ...current, cutoutUri: null }));
                      setPhotoDraftUri('');
                      setPhotoChanged(true);
                    }}
                  />
                </View>
              ) : (
                <>
                  <Text style={styles.formLabel}>Or paste an image link</Text>
                  <TextInput accessibilityLabel="Direct clothing image URL" value={photoUrl} onChangeText={setPhotoUrl} placeholder="https://…/clothing.jpg" placeholderTextColor="#88928B" style={styles.textInput} />
                  <ActionButton title="Use this link" onPress={importUrl} disabled={busy || !photoUrl.trim()} secondary />
                </>
              )}
              {photoError ? <Text accessibilityRole="alert" style={styles.formError}>{photoError}</Text> : null}
              <Text style={styles.formLabel}>Item name *</Text>
              <TextInput
                accessibilityLabel="Item name, required"
                autoCapitalize="words"
                onChangeText={(value) => updateForm('name', value)}
                placeholder="e.g. Linen camp shirt"
                placeholderTextColor="#88928B"
                style={styles.textInput}
                value={form.name}
              />

              <ChoiceDropdown
                key="category"
                label="Category *"
                values={WARDROBE_CATEGORIES.map((value) => CATEGORY_LABELS[value])}
                selected={CATEGORY_LABELS[form.category]}
                onSelect={(label) => updateForm(
                  'category',
                  WARDROBE_CATEGORIES.find((value) => CATEGORY_LABELS[value] === label),
                )}
              />
              <ChoiceDropdown
                key="occasions"
                label="Occasions · pick at least one to see it in outfits"
                values={OCCASIONS}
                selected={form.occasions}
                multi
                onSelect={(value) => toggleFormList('occasions', value)}
              />

              <Text style={styles.formLabel}>Clothing type</Text>
              <TextInput
                accessibilityLabel="Clothing type, optional"
                onChangeText={(value) => updateForm('clothingType', value)}
                placeholder="e.g. Button-down shirt"
                placeholderTextColor="#88928B"
                style={styles.textInput}
                value={form.clothingType}
              />
              <Text style={styles.formLabel}>Color</Text>
              <TextInput
                accessibilityLabel="Color, optional"
                onChangeText={(value) => updateForm('color', value)}
                placeholder="e.g. Sage"
                placeholderTextColor="#88928B"
                style={styles.textInput}
                value={form.color}
              />
              <ChoiceDropdown
                key="color-family"
                label="Color family"
                values={COLOR_FAMILIES}
                selected={form.colorFamily}
                onSelect={(value) => updateForm('colorFamily', form.colorFamily === value ? '' : value)}
              />
              {['top', 'bottom', 'layer'].includes(form.category) ? (
                <ChoiceDropdown
                  key="fit"
                  label="Fit"
                  values={[...new Set([...FITS, form.recognizedFit].filter(Boolean))]}
                  selected={form.fit}
                  onSelect={(value) => updateForm('fit', form.fit === value ? '' : value)}
                />
              ) : null}
              <Text style={styles.formLabel}>
                {form.category === 'shoes' ? 'Shoe size (optional)' : 'Size (optional)'}
              </Text>
              <TextInput
                accessibilityLabel={form.category === 'shoes' ? 'Shoe size, optional' : 'Garment size, optional'}
                onChangeText={(value) => updateForm('size', value)}
                placeholder={form.category === 'shoes' ? 'e.g. 8' : 'e.g. M or 30 × 32'}
                placeholderTextColor="#88928B"
                style={styles.textInput}
                value={form.size}
              />
              {form.category === 'shoes' ? (
                <ChoiceDropdown
                  key="shoe-size-system"
                  label="Shoe size system"
                  values={['US', 'UK', 'EU']}
                  selected={form.sizeSystem}
                  onSelect={(value) => updateForm('sizeSystem', form.sizeSystem === value ? '' : value)}
                />
              ) : null}
              <Text style={styles.formLabel}>Style tags · comma separated</Text>
              <TextInput
                accessibilityLabel="Style tags, optional"
                onChangeText={(value) => updateForm('styleTags', value.split(',').map((tag) => tag.trim()).filter(Boolean))}
                placeholder="e.g. classic, workwear"
                placeholderTextColor="#88928B"
                style={styles.textInput}
                value={form.styleTags.join(', ')}
              />
              <ChoiceDropdown
                key="season"
                label="Season"
                values={SEASONS}
                selected={form.seasons}
                multi
                onSelect={(value) => toggleFormList('seasons', value)}
              />
              <ChoiceDropdown
                key="conditions"
                label="Conditions · only when known"
                values={WEATHER_TAGS.map((tag) => tag.label)}
                selected={(form.weatherTags || []).map(
                  (id) => WEATHER_TAGS.find((tag) => tag.id === id)?.label,
                ).filter(Boolean)}
                multi
                onSelect={(label) => {
                  const id = WEATHER_TAGS.find((tag) => tag.label === label)?.id;
                  if (id) toggleFormList('weatherTags', id);
                }}
              />
              <ChoiceDropdown
                key="warmth"
                label="Warmth · optional, only when known"
                values={['Light', 'Warm']}
                selected={form.warmth || ''}
                onSelect={(value) => updateForm('warmth', form.warmth === value ? '' : value)}
              />
              <ChoiceDropdown
                key="coverage"
                label="Coverage · optional, only when known"
                values={['Minimal', 'Moderate', 'More']}
                selected={form.coverage || ''}
                onSelect={(value) => updateForm('coverage', form.coverage === value ? '' : value)}
              />
              <Text style={styles.formLabel}>Weather notes · only what you know</Text>
              <TextInput
                accessibilityLabel="Weather notes, optional"
                onChangeText={(value) => updateForm('weatherNotes', value)}
                placeholder="e.g. Lightweight; suitable for layering"
                placeholderTextColor="#88928B"
                style={styles.textInput}
                value={form.weatherNotes}
              />
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel="This garment is waterproof"
                accessibilityHint="Select only if the garment is labeled or verified as waterproof"
                accessibilityState={{ checked: form.waterproof }}
                onPress={() => updateForm('waterproof', !form.waterproof)}
                style={styles.checkRow}
              >
                <View style={[styles.checkbox, form.waterproof && styles.checkboxSelected]}>
                  {form.waterproof ? <Text style={styles.checkboxMark}>✓</Text> : null}
                </View>
                <Text style={styles.checkLabel}>Waterproof (only if verified)</Text>
              </Pressable>

              <Text style={styles.formLabel}>Material · a guess from the photo, please check</Text>
              <TextInput accessibilityLabel="Material, optional" value={form.material || ''} onChangeText={(value) => updateForm('material', value)} style={styles.textInput} />
              <Text style={styles.formLabel}>Pattern or design</Text>
              <TextInput accessibilityLabel="Pattern or design, optional" value={form.design || ''} onChangeText={(value) => updateForm('design', value)} style={styles.textInput} />
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel="Clothing item availability"
                accessibilityValue={{ text: form.available ? 'Available' : 'Unavailable' }}
                accessibilityState={{ checked: form.available }}
                onPress={() => updateForm('available', !form.available)}
                style={styles.availabilitySwitch}
              >
                <Text style={styles.formLabel}>Availability</Text>
                <Text style={styles.availabilityValue}>{form.available ? 'Available' : 'Unavailable'} · tap to change</Text>
              </Pressable>

              {formError ? <Text accessibilityRole="alert" style={styles.formError}>{formError}</Text> : null}
              <View style={styles.formActionRow}>
                <ActionButton title="Cancel" secondary onPress={closeForm} disabled={busy} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || cutout.state === 'working' }}
                  disabled={busy || cutout.state === 'working'}
                  onPress={saveItem}
                  style={[styles.saveButton, (busy || cutout.state === 'working') && styles.disabled]}
                >
                  {busy ? <ActivityIndicator color={COLORS.ink} /> : <Text style={styles.saveButtonText}>Save clothing</Text>}
                </Pressable>
              </View>
              <Text style={styles.privacyNote}>Photos here should show clothing only. They are sent to FitCheck’s recognition service to read the details. Try on is separate: it asks for a photo of you when you open it.</Text>
            </View>
          ) : view === 'deleted' ? (
            <View style={styles.list}>
              {visibleItems.length ? visibleItems.map((item) => (
                <View key={item.id} style={styles.deletedCard}>
                  <View style={styles.deletedCopy}>
                    <Text style={styles.itemName}>{item.name}</Text>
                    <Text style={styles.itemMeta}>
                      {CATEGORY_LABELS[item.category]} · {item.color || 'Color not provided'}
                    </Text>
                    <Text style={styles.retentionText}>
                      {Number.isFinite(Date.parse(item.deletedAt))
                        ? `Deleted ${new Date(item.deletedAt).toLocaleDateString()} · kept for up to 30 days`
                        : 'Deletion date unavailable · restore or delete permanently'}
                    </Text>
                    {item.photoUri && !wardrobePhotoExists(item.photoUri) ? (
                      <Text style={styles.missingPhotoText}>Saved clothing photo is missing.</Text>
                    ) : null}
                  </View>
                  <View style={styles.deletedActions}>
                    <ActionButton title="Restore" onPress={() => restoreItem(item)} />
                    <ActionButton title="Delete permanently" secondary onPress={() => permanentlyDelete(item)} />
                  </View>
                </View>
              )) : (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Nothing to recover.</Text>
                  <Text style={styles.emptyText}>Deleted personal clothing appears here for up to 30 days.</Text>
                </View>
              )}
            </View>
          ) : (
            <>
              {mode === 'personal' ? (
                <View style={styles.toolbar}>
                  <TextInput
                    accessibilityLabel="Search wardrobe"
                    onChangeText={setSearch}
                    placeholder="Search name, color, type, tags"
                    placeholderTextColor="#88928B"
                    style={styles.searchInput}
                    value={search}
                  />
                  <ActionButton title="+ Add" onPress={openNewItem} />
                </View>
              ) : null}
              <View style={styles.filterDropdowns}>
                <FilterDropdown
                  label="Category"
                  options={[
                    { value: '', label: CATEGORY_LABELS.all },
                    ...WARDROBE_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] })),
                  ]}
                  selected={category}
                  expanded={openFilters.category}
                  onToggle={() => setOpenFilters((current) => ({ ...current, category: !current.category }))}
                  onSelect={setCategory}
                />
              {mode === 'personal' ? (
                <>
                  <FilterDropdown
                    label="Availability"
                    options={[
                      { value: null, label: 'All' },
                      { value: true, label: 'Available' },
                      { value: false, label: 'Unavailable' },
                    ]}
                    selected={availabilityFilter}
                    expanded={openFilters.availability}
                    onToggle={() => setOpenFilters((current) => ({ ...current, availability: !current.availability }))}
                    onSelect={setAvailabilityFilter}
                  />
                  {dynamicColors.length ? (
                    <FilterDropdown
                      label="Color"
                      options={[
                        { value: '', label: 'Any color' },
                        ...dynamicColors.map((value) => ({ value, label: value })),
                      ]}
                      selected={colorFilter}
                      expanded={openFilters.color}
                      onToggle={() => setOpenFilters((current) => ({ ...current, color: !current.color }))}
                      onSelect={setColorFilter}
                    />
                  ) : null}
                  {dynamicFits.length ? (
                    <FilterDropdown
                      label="Fit"
                      options={[
                        { value: '', label: 'Any fit' },
                        ...dynamicFits.map((value) => ({ value, label: value })),
                      ]}
                      selected={fitFilter}
                      expanded={openFilters.fit}
                      onToggle={() => setOpenFilters((current) => ({ ...current, fit: !current.fit }))}
                      onSelect={setFitFilter}
                    />
                  ) : null}
                  {dynamicTypes.length ? (
                    <FilterDropdown
                      label="Type"
                      options={[
                        { value: '', label: 'Any type' },
                        ...dynamicTypes.map((value) => ({
                          value,
                          label: value.charAt(0).toUpperCase() + value.slice(1),
                        })),
                      ]}
                      selected={typeFilter}
                      expanded={openFilters.type}
                      onToggle={() => setOpenFilters((current) => ({ ...current, type: !current.type }))}
                      onSelect={setTypeFilter}
                    />
                  ) : null}
                </>
              ) : null}
              </View>
              <View style={styles.sortRow}>
                <Text style={styles.resultCount}>{visibleItems.length} {visibleItems.length === 1 ? 'piece' : 'pieces'}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Sort by ${sort === 'recent' ? 'name' : 'recently added'}`}
                  onPress={() => setSort((current) => current === 'recent' ? 'name' : 'recent')}
                  style={styles.sortButton}
                >
                  <Text style={styles.sortText}>Sort: {sort === 'recent' ? 'Recently added' : 'Name A–Z'}</Text>
                </Pressable>
              </View>
              <View style={styles.list}>
                {visibleItems.length ? visibleItems.map((item) => (
                  <WardrobeCard
                    key={item.id}
                    item={item}
                    mode={mode}
                    onEdit={{
                      open: () => openEditItem(item),
                      markPhotoMissing: () => reportPhotoMissing(item.id),
                    }}
                    photoMissing={missingPhotos.includes(item.id)}
                    onToggleAvailability={(available) => toggleAvailability(item, available)}
                    onDelete={() => deleteItem(item)}
                  />
                )) : (
                  <View style={styles.emptyState}>
                    <Text style={styles.emptyTitle}>
                      {mode === 'demo' ? 'No demo pieces match.' : 'A closet, made yours.'}
                    </Text>
                    <Text style={styles.emptyText}>
                      {mode === 'demo'
                        ? 'Try another category or reset your search.'
                        : 'Add a top, a favorite pair of shoes, or anything you reach for often.'}
                    </Text>
                    {mode === 'personal' ? <ActionButton title="Add your first piece" onPress={openNewItem} /> : null}
                  </View>
                )}
              </View>
            </>
          )}
        </View>
      </ScrollView>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  scrollContent: { flexGrow: 1, paddingBottom: 30 },
  content: { width: '100%', maxWidth: 680, alignSelf: 'center', paddingHorizontal: 20 },
  topBar: {
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },
  backButton: { minHeight: 44, justifyContent: 'center', paddingRight: 8 },
  backText: { color: COLORS.green, fontSize: 12, fontWeight: '700' },
  brandGroup: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandMark: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: COLORS.green },
  brandMarkText: { color: COLORS.lime, fontSize: 11, fontWeight: '800' },
  brandName: { color: COLORS.ink, fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  brandCaption: { marginTop: 3, color: COLORS.muted, fontSize: 8, fontWeight: '700', letterSpacing: 1 },
  recognized: { marginBottom: 12, padding: 10, borderRadius: 8, backgroundColor: '#E7EEE4', color: COLORS.green, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  needsOccasion: { marginTop: 5, color: COLORS.error, fontSize: 11, fontWeight: '700' },
  hero: { paddingTop: 23, paddingBottom: 17 },
  eyebrow: { color: '#627A68', fontSize: 9, fontWeight: '800', letterSpacing: 1.4 },
  title: { marginTop: 8, color: COLORS.ink, fontFamily: SERIF, fontSize: 32, lineHeight: 38, fontWeight: '600' },
  subtitle: { marginTop: 7, color: COLORS.muted, fontSize: 12, lineHeight: 18 },
  modeRow: { flexDirection: 'row', gap: 8, marginBottom: 15 },
  modeChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 15, borderWidth: 1, borderColor: COLORS.line, borderRadius: 20, backgroundColor: COLORS.white },
  modeChipSelected: { borderColor: COLORS.green, backgroundColor: COLORS.green },
  modeChipText: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  modeChipTextSelected: { color: COLORS.white },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 13 },
  tab: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabSelected: { borderBottomColor: COLORS.green },
  tabText: { color: COLORS.muted, fontSize: 11, fontWeight: '700' },
  tabTextSelected: { color: COLORS.green },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  searchInput: { minHeight: 46, flex: 1, paddingHorizontal: 13, borderWidth: 1, borderColor: COLORS.line, borderRadius: 8, backgroundColor: COLORS.white, color: COLORS.ink, fontSize: 12 },
  filterDropdowns: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  filterDropdownGroup: { flexBasis: '47%', flexGrow: 1, minWidth: 125 },
  formDropdownGroup: { width: '100%', marginBottom: 12 },
  filterDropdownLabel: { marginBottom: 5, color: COLORS.ink, fontSize: 11, fontWeight: '700' },
  filterDropdownTrigger: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingLeft: 11, paddingRight: 4, borderWidth: 1, borderColor: COLORS.line, borderRadius: 8, backgroundColor: COLORS.white },
  filterDropdownValue: { flex: 1, color: COLORS.ink, fontSize: 11, fontWeight: '600' },
  filterDropdownMenu: { maxHeight: 196, marginTop: 4, borderWidth: 1, borderColor: COLORS.line, borderRadius: 8, backgroundColor: COLORS.white },
  filterDropdownOption: { minHeight: 42, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 11, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  filterDropdownOptionText: { flex: 1, color: COLORS.ink, fontSize: 11 },
  formLabel: { marginBottom: 6, color: COLORS.ink, fontSize: 11, fontWeight: '800' },
  sortRow: { minHeight: 41, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resultCount: { color: COLORS.muted, fontSize: 11, fontWeight: '700' },
  sortButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 7 },
  sortText: { color: COLORS.green, fontSize: 11, fontWeight: '700' },
  list: { gap: 10, paddingBottom: 12 },
  itemCard: { flexDirection: 'row', gap: 12, padding: 11, borderWidth: 1, borderColor: COLORS.line, borderRadius: 9, backgroundColor: COLORS.white },
  itemImageWrap: { width: 104, height: 128, overflow: 'hidden', borderRadius: 9, backgroundColor: '#EDEBE4' },
  itemGarment: { width: '88%', height: '88%', margin: '6%' },
  garmentPreview: { width: 220, height: 250, backgroundColor: '#EDEBE4' },
  itemImage: { width: '100%', height: '100%' },
  itemPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 5, backgroundColor: '#E8ECE7' },
  itemPlaceholderText: { color: '#647168', fontSize: 8, lineHeight: 11, fontWeight: '800', letterSpacing: 0.6, textAlign: 'center' },
  itemDetails: { flex: 1, justifyContent: 'center' },
  itemTitleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 7 },
  itemName: { flex: 1, color: COLORS.ink, fontSize: 13, lineHeight: 18, fontWeight: '800' },
  availabilityTag: { overflow: 'hidden', paddingHorizontal: 6, paddingVertical: 4, borderRadius: 10, fontSize: 7, fontWeight: '800', letterSpacing: 0.4 },
  availableTag: { color: COLORS.green, backgroundColor: '#E7EEE4' },
  unavailableTag: { color: '#80534A', backgroundColor: '#F3E7E2' },
  itemMeta: { marginTop: 5, color: COLORS.muted, fontSize: 10, lineHeight: 14 },
  demoLabel: { marginTop: 5, color: COLORS.accent, fontSize: 8, fontWeight: '800', letterSpacing: 0.8 },
  itemActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 8 },
  actionButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 9, borderRadius: 7, backgroundColor: COLORS.green },
  actionButtonSecondary: { borderWidth: 1, borderColor: COLORS.line, backgroundColor: COLORS.white },
  actionButtonText: { color: COLORS.white, fontSize: 9, fontWeight: '800' },
  actionButtonTextSecondary: { color: COLORS.green },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.45 },
  emptyState: { alignItems: 'center', padding: 25, borderWidth: 1, borderColor: COLORS.line, borderRadius: 9, backgroundColor: COLORS.white },
  emptyTitle: { color: COLORS.ink, fontFamily: SERIF, fontSize: 22, fontWeight: '600', textAlign: 'center' },
  emptyText: { marginTop: 8, marginBottom: 12, color: COLORS.muted, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  deletedCard: { padding: 13, borderWidth: 1, borderColor: COLORS.line, borderRadius: 9, backgroundColor: COLORS.white },
  deletedCopy: { marginBottom: 9 },
  retentionText: { marginTop: 6, color: COLORS.muted, fontSize: 10, lineHeight: 14 },
  missingPhotoText: { marginTop: 5, color: COLORS.error, fontSize: 10, fontWeight: '600' },
  deletedActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  form: { paddingBottom: 20 },
  formIntro: { marginBottom: 14, color: COLORS.muted, fontSize: 11, lineHeight: 16 },
  textInput: { minHeight: 46, marginBottom: 13, paddingHorizontal: 12, borderWidth: 1, borderColor: COLORS.line, borderRadius: 8, backgroundColor: COLORS.white, color: COLORS.ink, fontSize: 12 },
  checkRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 12 },
  checkbox: { width: 22, height: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: COLORS.line, borderRadius: 5 },
  checkboxSelected: { borderColor: COLORS.green, backgroundColor: COLORS.green },
  checkboxMark: { color: COLORS.white, fontSize: 14, fontWeight: '800' },
  checkLabel: { color: COLORS.ink, fontSize: 11, fontWeight: '700' },
  photoPreview: { width: 142, height: 176, marginBottom: 9, borderRadius: 8, backgroundColor: '#E8ECE7' },
  noPhotoPreview: { width: 142, height: 100, alignItems: 'center', justifyContent: 'center', marginBottom: 9, borderRadius: 8, backgroundColor: '#E8ECE7' },
  formActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 9 },
  availabilitySwitch: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 9 },
  availabilityValue: { color: COLORS.green, fontSize: 11, fontWeight: '700' },
  saveButton: { minHeight: 46, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 8, backgroundColor: COLORS.lime },
  saveButtonText: { color: COLORS.ink, fontSize: 12, fontWeight: '800' },
  formError: { marginBottom: 10, color: COLORS.error, fontSize: 11, lineHeight: 16 },
  errorBanner: { marginBottom: 10, padding: 11, borderRadius: 8, backgroundColor: '#F9E8E4', color: COLORS.error, fontSize: 11, lineHeight: 16 },
  notice: { marginBottom: 10, padding: 11, borderRadius: 8, backgroundColor: '#F9E8E4', color: COLORS.error, fontSize: 11, lineHeight: 16 },
  privacyNote: { marginTop: 8, color: COLORS.muted, fontSize: 10, lineHeight: 15, textAlign: 'center' },
});
