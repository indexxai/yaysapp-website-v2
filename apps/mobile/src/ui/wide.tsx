import React from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, type ViewProps, type ViewStyle } from 'react-native';
import { SafeAreaView as SystemSafeArea, useSafeAreaInsets, type Edge } from 'react-native-safe-area-context';
import { useTheme } from '../lib/theme';

// ---------------------------------------------------------------------------------------------------------------
// Wide screens: an open folding phone, or a phone on its side. Pages keep a readable column in the middle and sheets
// stay card-sized. On an ordinary upright phone none of this changes anything: the screen is narrower than the limits.
// ---------------------------------------------------------------------------------------------------------------

/** A page's content: as wide as the screen, up to a comfortable reading width, in the middle. */
const PAGE = 640;
export const column: ViewStyle = { width: '100%', maxWidth: PAGE, alignSelf: 'center' };
/** A sheet or pop-up card from the bottom. */
export const sheetColumn: ViewStyle = { width: '100%', maxWidth: 520, alignSelf: 'center' };

/** True on an open folding phone or a phone on its side. */
export const useWide = () => useWindowDimensions().width >= 640;

/**
 * The side insets a page has to keep. None when the screen is wide enough for a centred column to clear them by itself:
 * on an open iPhone Duo the clock strip is on the right only, and keeping it would push every page off centre.
 */
export function useSideInsets() {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  return (width - PAGE) / 2 >= Math.max(left, right) ? { left: 0, right: 0 } : { left, right };
}

const ALL: readonly Edge[] = ['top', 'right', 'bottom', 'left'];
/** The safe area for pages whose content sits in `column`s: in the true middle of a wide screen, clear of the clock on a narrow one. */
export function PageArea({ edges = ALL, style, testID, children }: Pick<ViewProps, 'style' | 'testID' | 'children'> & { edges?: readonly Edge[] }) {
  const side = useSideInsets();
  const free = !side.left && !side.right;
  return <SystemSafeArea edges={free ? edges.filter((e) => e === 'top' || e === 'bottom') : [...edges]} style={style} testID={testID}>{children as never}</SystemSafeArea>;
}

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
  return <PageArea edges={['bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: t.ground, paddingTop: sideStrip ? 32 : 0 }} testID={testID}>{children}</PageArea>;
}
