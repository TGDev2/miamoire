import React from 'react';
import { StyleSheet } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

/**
 * Leaves its place to the keyboard. Android draws the application under it: without
 * this, the field one types in is hidden, on a page as in a dialog. React Native's own
 * view does not see the keyboard of a dialog. Once shorter, the page scrolls by itself
 * to the field in use.
 */
export function KeyboardRoom({ children }: { children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView behavior="padding" automaticOffset style={styles.room}>
      {children}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({ room: { flex: 1 } });
