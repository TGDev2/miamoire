import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';

import { useFeedback } from '../components/Feedback';
import * as haptics from '../haptics';
import { ideasReadyText } from './ideas';
import { useRecipes } from './RecipeContext';
import { useDinner } from '../dinner/DinnerContext';

/**
 * A generation takes most of a minute, and one goes elsewhere meanwhile. Its end
 * is said wherever one is; « Mes envies » opens its results on its own, and « À table »
 * shows the dish of the evening.
 */
export function IdeasReady() {
  const router = useRouter();
  const pathname = usePathname();
  const { announce } = useFeedback();
  const { generation, suggestion, acknowledgeGeneration } = useRecipes();
  const previous = useRef(generation.status);
  const { dinner, searching } = useDinner();
  const wasSearching = useRef(searching);

  useEffect(() => {
    const was = previous.current;
    previous.current = generation.status;

    if ('running' !== was || 'ready' !== generation.status || '/cook' === pathname) return;

    const message = ideasReadyText(suggestion?.recipes.length ?? 0);
    if (null === message) return;

    haptics.success();
    announce({
      message,
      label: 'Voir',
      onPress: () => {
        acknowledgeGeneration();
        router.push('/recipes');
      },
    });
  }, [acknowledgeGeneration, announce, generation.status, pathname, router, suggestion]);

  useEffect(() => {
    const was = wasSearching.current;
    wasSearching.current = searching;

    if (!was || searching || 'ready' !== dinner?.state || '/today' === pathname) return;

    announce({ message: 'Le plat du soir est trouvé', label: 'Voir', onPress: () => router.navigate('/today') });
  }, [announce, dinner, pathname, router, searching]);

  return null;
}
