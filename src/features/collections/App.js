import { router } from 'expo-router';
import { useFitCheck } from '../../fitcheckContext';
import { toCollectionItem, toWardrobeItem } from './collectionAdapter';
import React from 'react';
import { View, Text, TouchableOpacity, StatusBar } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import styles from './styles';
import { useItemList } from './useItemList';
import TabScreen from './TabScreen';
import { PageHeader } from '../../components/BackLink';
export default function App({ embedded = false }) {
    // Keep closet data available for duplicate checks and wishlist transfers.
    const { wardrobeState, persistWardrobe, wardrobeError } = useFitCheck();
    const controlled = (field) => ({
      items: (wardrobeState[field] || []).map(toCollectionItem),
      onChange: (updater) => persistWardrobe((state) => {
        const previous = (state[field] || []).map(toCollectionItem);
        const result = typeof updater === 'function' ? updater(previous) : updater;
        const records = result.map(toWardrobeItem);
        const removed = field === 'personalItems' ? (state[field] || []).filter((item) => !records.some((next) => next.id === item.id)) : [];
        return { ...state, [field]: records, recentlyDeleted: [...removed.map((item) => ({ ...item, deletedAt: new Date().toISOString() })), ...state.recentlyDeleted] };
      }).catch(() => {}),
    });
    const closetList = useItemList('@fitcheck/clothes', controlled('personalItems'));
    const wishlistList = useItemList('@fitcheck/wishlist', controlled('wishlistItems'));
    // Shared by the Wishlist Detail modal's single-item "Move to Closet"
    // button and the multi-select bulk action below.
    const moveToCloset = (selectedItems) => {
        selectedItems.forEach(({ id, createdAt, ...rest }) =>
        closetList.addItemObject(rest)
        );
        wishlistList.deleteItems(selectedItems.map((item) => item.id));
        };
        return (
        <View style={[styles.container, embedded && styles.embeddedContainer]}>
        <StatusBar barStyle="dark-content" />{wardrobeError ? <Text accessibilityRole="alert" style={{ padding: 18, color: '#8A392C' }}>{wardrobeError}</Text> : null}
        {!embedded ? (
            <>
                <View style={{ paddingHorizontal: 18 }}><PageHeader onBack={() => router.canGoBack() ? router.back() : router.replace('/')} /></View>
                <Text style={{ paddingHorizontal: 18, color: '#61675F' }}>Clothes you’d like to own. After you move one to your closet, pick an occasion for it so it shows up in outfits.</Text>
            </>
        ) : null}
        <TabScreen
            list = {wishlistList}
            fieldsConfig = {{ showWornAndLaundry: false, enableBulkDelete: true }}
            duplicateCheckItems = {[...closetList.items, ...wishlistList.items]}
            bulkActions = {[{
                key: 'moveToCloset',
                label: 'Move to Closet',
                onPress: moveToCloset,
            }]}
            renderExtraActions = {(item) => (
                <TouchableOpacity
                    style = {styles.moveToClosetButton}
                    onPress = {() => moveToCloset([item])}
                >
                    <Ionicons name = "arrow-undo-outline" size = {18} color = "#27483C" style = {{ marginRight: 8 }} />
                    <Text style = {styles.moveToClosetButtonText}> Move to Closet </Text>
                </TouchableOpacity>
            )}
        />
        </View>
    );
}
