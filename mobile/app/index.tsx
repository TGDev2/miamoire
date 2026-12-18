import { Redirect } from 'expo-router';
import React from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ServerAddressField } from '../src/components/ServerAddressField';
import { Button, Loader } from '../src/components/ui';
import { useSession } from '../src/session/SessionContext';
import { colors, spacing, text } from '../src/theme';

export default function Entry() {
  const { isReady, isLoading, isUnreachable, retry } = useSession();

  if (isLoading) {
    return <Loader label="Chargement de votre stock" />;
  }

  // A transport failure is not a missing household: no redirect to setup, whose
  // "create a household" would replace the stored code.
  if (isUnreachable) {
    return (
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <Text style={styles.title} accessibilityRole="header">
            Serveur injoignable
          </Text>
          <Text style={styles.help}>
            Votre foyer est conservé sur ce téléphone. Vérifiez la connexion, puis réessayez.
          </Text>
          <Button label="Réessayer" icon="refresh" onPress={() => void retry()} />

          <View style={styles.serverBlock}>
            <ServerAddressField />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  return <Redirect href={isReady ? '/(tabs)' : '/setup'} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.ground },
  container: { padding: spacing.xl, paddingTop: spacing.xxl * 2, paddingBottom: spacing.xxl },
  title: { ...text.title },
  help: { ...text.small, marginTop: spacing.sm, marginBottom: spacing.md },
  serverBlock: { marginTop: spacing.xxl },
});
