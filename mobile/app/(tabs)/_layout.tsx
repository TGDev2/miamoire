import { Redirect, Tabs } from 'expo-router';
import React from 'react';

import { Loader } from '../../src/components/ui';
import { TabBar } from '../../src/navigation/TabBar';
import { TABS } from '../../src/navigation/tabs';
import { useSession } from '../../src/session/SessionContext';
import { colors } from '../../src/theme';

export default function TabsLayout() {
  const { isReady, isLoading, isUnreachable } = useSession();

  if (isLoading) return <Loader />;
  // During an outage, a notification or a deep link lands on the retry screen, not on setup.
  if (isUnreachable) return <Redirect href="/" />;
  if (!isReady) return <Redirect href="/setup" />;

  return (
    <Tabs
      initialRouteName="today"
      // « Cuisiner », the household and the scanner have no tab: « back » returns
      // to the screen that opened them, not to the first tab.
      backBehavior="history"
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        // Each screen carries its title in the page.
        headerShown: false,
        sceneStyle: { backgroundColor: colors.ground },
      }}
    >
      {TABS.map(({ route, label }) => (
        <Tabs.Screen key={route} name={route} options={{ title: label }} />
      ))}
      <Tabs.Screen name="scan" options={{ title: 'Scanner' }} />
      <Tabs.Screen name="cook" options={{ title: 'Cuisiner' }} />
      <Tabs.Screen name="profile" options={{ title: 'Mon foyer' }} />
    </Tabs>
  );
}
