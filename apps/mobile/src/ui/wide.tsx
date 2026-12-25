import React from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View, type ViewProps, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../lib/theme';

// ---------------------------------------------------------------------------------------------------------------
// Wide screens: an open folding phone, or a phone on its side. Pages keep a readable column in the middle and sheets
// stay card-sized. On an ordinary upright phone none of this changes anything: the screen is narrower than the limits.
// ---------------------------------------------------------------------------------------------------------------

/** A page's content: as wide as the screen, up to a comfortable reading width, in the middle. */
export const column: ViewStyle = { width: '100%', maxWidth: 640, alignSelf: 'center' };
/** A sheet or pop-up card from the bottom. */
export const sheetColumn: ViewStyle = { width: '100%', maxWidth: 520, alignSelf: 'center' };

/** True on an open folding phone or a phone on its side. */
export const useWide = () => useWindowDimensions().width >= 640;

/** The dimmed app behind a sheet: the whole screen, also beside a sheet that is narrower than it. */
export function Scrim({ onPress, dim = 0.35 }: { onPress: () => void; dim?: number }) {
  return <Pressable accessible={false} importantForAccessibility="no" onPress={onPress} style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(0,0,0,${dim})` }]} />;
}

/**
 * A page under the system's header bar. On iPhone Duo the clock and the Back button sit in a strip at the side, and the
 * now empty bar still covers the top of the page without reporting it, so the page starts a little lower there.
 */
export function HeaderPage({ children, testID }: Pick<ViewProps, 'children' | 'testID'>) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const sideStrip = Platform.OS === 'ios' && insets.top === 0 && insets.right > 70;
  return <SafeAreaView edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: t.ground, paddingTop: sideStrip ? 32 : 0 }} testID={testID}><View style={{ flex: 1 }}>{children}</View></SafeAreaView>;
}
