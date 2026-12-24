import {
  Archivo_400Regular,
  Archivo_500Medium,
  Archivo_600SemiBold,
  Archivo_700Bold,
} from '@expo-google-fonts/archivo';
import { Gabarito_500Medium, Gabarito_600SemiBold, Gabarito_800ExtraBold } from '@expo-google-fonts/gabarito';
import {
  MartianMono_400Regular,
  MartianMono_500Medium,
  MartianMono_600SemiBold,
} from '@expo-google-fonts/martian-mono';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { Stack, useRootNavigationState, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { FeedbackProvider } from '../src/components/Feedback';
import { SystemBarStrip } from '../src/design/layout';
import { face } from '../src/design/tokens';
import { presentationFor, routeForNotification } from '../src/notifications/routing';
import { useExpiryAlerts } from '../src/notifications/useExpiryAlerts';
import { DinnerProvider } from '../src/dinner/DinnerContext';
import { IdeasReady } from '../src/recipes/IdeasReady';
import { RecipeProvider } from '../src/recipes/RecipeContext';
import { SessionProvider, useSession } from '../src/session/SessionContext';
import { ShoppingSessionProvider } from '../src/shopping/ShoppingSessionContext';
import { colors, font } from '../src/theme';
import { TimerProvider } from '../src/timers/TimerProvider';

// Une alerte de péremption doit s'afficher même si l'application est ouverte :
// c'est souvent à ce moment-là qu'on décide du repas. Un minuteur, lui, sonne
// aussi : `presentationFor` décide selon la notification.
Notifications.setNotificationHandler({
  handleNotification: async (notification) =>
    presentationFor(notification.request.content.data as Record<string, unknown> | null),
});

export default function RootLayout() {
  // Les familles portent toute l'identité de l'interface : rendre avant
  // qu'elles soient prêtes ferait clignoter chaque écran de la police système
  // vers la sienne. On retient le rendu sur le givre, le temps du chargement —
  // il se compte en dizaines de millisecondes, les fichiers sont embarqués.
  const [fontsLoaded, fontError] = useFonts({
    [font.sans]: Archivo_400Regular,
    [font.sansMedium]: Archivo_500Medium,
    [font.sansSemiBold]: Archivo_600SemiBold,
    [font.sansBold]: Archivo_700Bold,
    [font.mono]: MartianMono_400Regular,
    [font.monoMedium]: MartianMono_500Medium,
    [font.monoSemiBold]: MartianMono_600SemiBold,
    [face.medium]: Gabarito_500Medium,
    [face.semiBold]: Gabarito_600SemiBold,
    [face.extraBold]: Gabarito_800ExtraBold,
  });

  // Une police introuvable ne doit pas bloquer l'application : on rend alors
  // avec les polices système plutôt que de laisser un écran vide définitif.
  if (!fontsLoaded && !fontError) {
    return <View style={{ flex: 1, backgroundColor: colors.ground }} />;
  }

  return (
    <SafeAreaProvider>
      <KeyboardProvider>
      {/* La pastille de succès vit au-dessus de la pile de navigation, et non
          dans un écran : une action engagée sur « Aujourd'hui » doit pouvoir
          s'annuler depuis le stock, et partir quoi qu'il arrive ensuite. */}
      <FeedbackProvider>
        <SessionProvider>
          <ExpiryAlerts />
          <NotificationRouting />
          <TimerProvider>
          <RecipeProvider>
          <DinnerProvider>
            <IdeasReady />
            <ShoppingSessionProvider>
              <StatusBar style="dark" />
              <Stack
                // A screen with a title is one not redrawn yet: nothing in it keeps the
                // buttons of the phone apart from what scrolls.
                screenLayout={({ children, options }) =>
                  false === options.headerShown ? (
                    children
                  ) : (
                    <View style={{ flex: 1 }}>
                      {children}
                      <SystemBarStrip color={colors.ground} />
                    </View>
                  )
                }
                screenOptions={{
                  headerStyle: { backgroundColor: colors.ground },
                  headerTitleStyle: { color: colors.ink, fontFamily: font.sansSemiBold, fontSize: 17 },
                  headerTintColor: colors.ink,
                  headerShadowVisible: false,
                  contentStyle: { backgroundColor: colors.ground },
                }}
              >
                <Stack.Screen name="index" options={{ headerShown: false }} />
                <Stack.Screen name="setup" options={{ headerShown: false }} />
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen name="add" options={{ headerShown: false }} />
                <Stack.Screen name="review" options={{ headerShown: false }} />
                <Stack.Screen name="cuts" options={{ headerShown: false }} />
                <Stack.Screen name="quick-consume" options={{ headerShown: false }} />
                <Stack.Screen name="meal-plan" options={{ title: 'Mon plan de repas' }} />
                <Stack.Screen name="meal-plan-entry/[id]" options={{ headerShown: false }} />
                <Stack.Screen name="shopping-review" options={{ headerShown: false }} />
                <Stack.Screen name="receipt" options={{ headerShown: false }} />
                <Stack.Screen name="shopping-advisor" options={{ headerShown: false }} />
                <Stack.Screen name="shopping-muted" options={{ headerShown: false }} />
                <Stack.Screen name="shopping-check" options={{ headerShown: false }} />
                <Stack.Screen name="item/[id]/index" options={{ headerShown: false }} />
                <Stack.Screen name="item/[id]/correct" options={{ headerShown: false }} />
                <Stack.Screen name="item/[id]/edit" options={{ headerShown: false }} />
                <Stack.Screen name="item/[id]/history" options={{ headerShown: false }} />
                <Stack.Screen name="set-aside" options={{ headerShown: false }} />
                <Stack.Screen name="recipes" options={{ headerShown: false }} />
                <Stack.Screen name="cook" options={{ headerShown: false }} />
                <Stack.Screen name="dinner/[index]" options={{ headerShown: false }} />
                <Stack.Screen name="recipe/[index]" options={{ headerShown: false }} />
                <Stack.Screen name="saved/index" options={{ title: 'Mes recettes' }} />
                <Stack.Screen name="saved/[id]" options={{ headerShown: false }} />
                <Stack.Screen name="recipe-import" options={{ title: 'Importer une recette' }} />
                <Stack.Screen name="cooking/[sessionId]" options={{ headerShown: false }} />
              </Stack>
            </ShoppingSessionProvider>
          </DinnerProvider>
          </RecipeProvider>
          </TimerProvider>
        </SessionProvider>
      </FeedbackProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

/**
 * Les alertes se resynchronisent au niveau de l'application, pas d'un écran.
 *
 * Le hook a besoin de la session : il doit donc vivre SOUS `SessionProvider`, ce
 * qui demande ce composant sans rendu plutôt qu'un appel dans `RootLayout`.
 * Il n'affiche rien, il écoute le retour au premier plan.
 */
function ExpiryAlerts() {
  const { household } = useSession();

  useExpiryAlerts(household !== null);

  return null;
}

/**
 * Toucher une notification mène à ce qu'elle annonce : l'aliment d'une alerte de
 * péremption, l'étape d'un minuteur.
 *
 * `useLastNotificationResponse` couvre les deux cas : l'appui application
 * ouverte, et celui qui la démarre à froid (la réponse est alors lue au
 * lancement). La réponse est effacée une fois traitée, et son identifiant
 * retenu : un nouveau rendu ou un retour sur l'application ne rejoue pas la navigation.
 * On attend que la navigation racine soit montée : pousser une route avant
 * ferait échouer le démarrage à froid.
 */
function NotificationRouting() {
  const router = useRouter();
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!navigationReady || !response) return;
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;

    const key = `${response.notification.request.identifier}@${response.notification.date}`;
    if (handled.current === key) return;
    handled.current = key;

    Notifications.clearLastNotificationResponse();

    const route = routeForNotification(
      response.notification.request.content.data as Record<string, unknown> | null,
    );
    if (route) router.push(route);
  }, [navigationReady, response, router]);

  return null;
}
