import { Share } from 'react-native';

import { api } from '../api/client';
import type { RecipeRequestBody } from '../api/types';

/**
 * The same request, to paste into another assistant when the model of the
 * application does not answer, or when one prefers another. The server writes it
 * and no model is called. Closing the share sheet is not an error.
 */
export async function sharePrompt(body: RecipeRequestBody): Promise<void> {
  const { prompt } = await api.recipePrompt(body);
  await Share.share({ message: prompt });
}
