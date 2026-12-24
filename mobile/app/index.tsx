import { Redirect } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ServerAddressField } from '../src/components/ServerAddressField';
import { Button, Loader } from '../src/components/ui';
import { useSession } from '../src/session/SessionContext';
import { colors, spacing, text } from '../src/theme';
import { KeyboardRoom } from '../src/design/KeyboardRoom';

export default function Entry() {
  const { isReady, isLoading, isUnreachable, retry } = useSession();

  if (isLoading) {
    return <Loader label="Chargement de votre stock" />;
  }

  // A transport failure is not a missing household: no redirect to setup, whose
  // "create a household" would replace the stored code.
  if (isUnreachable) {
    return (
      <KeyboardRoom>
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
      </KeyboardRoom>
    );
  }

  return <Redirect href={isReady ? '/today' : '/setup'} />;
}

const styles = StyleSheet.create({
  container: { padding: spacing.xl, paddingTop: spacing.xxl * 2, paddingBottom: spacing.xxl },
  title: { ...text.title },
  help: { ...text.small, marginTop: spacing.sm, marginBottom: spacing.md },
  serverBlock: { marginTop: spacing.xxl },
});
