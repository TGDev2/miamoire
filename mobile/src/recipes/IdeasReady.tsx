import { usePathname, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';

import { useFeedback } from '../components/Feedback';
import * as haptics from '../haptics';
import { ideasReadyText } from './ideas';
import { useRecipes } from './RecipeContext';

/**
 * A generation takes most of a minute, and one goes elsewhere meanwhile. Its end
 * is said wherever one is; « Cuisiner » itself opens the results on its own.
 */
export function IdeasReady() {
  const router = useRouter();
  const pathname = usePathname();
  const { announce } = useFeedback();
  const { generation, suggestion, acknowledgeGeneration } = useRecipes();
  const previous = useRef(generation.status);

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

  return null;
}
