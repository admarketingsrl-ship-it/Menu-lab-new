import { Dish } from '../types';

export interface ParsedAiDish {
  name: string;
  description: string;
  price: number;
  category: string;
  allergens: string[];
  dietary?: ('Vegetariano' | 'Vegano' | 'Senza Glutine' | 'Senza Lattosio')[];
  isSpecial?: boolean;
}

export interface ParseMenuPayload {
  fileBase64?: string;
  mimeType?: string;
  textContent?: string;
  existingCategories?: string[];
  restaurantName?: string;
}

export interface ParseMenuResult {
  detectedCategories: string[];
  dishes: ParsedAiDish[];
}

export const askAiSommelier = async (prompt: string, dishes: Dish[]): Promise<string> => {
  try {
    const response = await fetch('/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, dishes }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Errore nella comunicazione con AI');
    }

    const data = await response.json();
    return data.text || 'Mi dispiace, non è stato possibile generare una risposta al momento.';
  } catch (err: unknown) {
    console.error('Gemini API Error:', err);
    if (err instanceof Error) {
      return `Errore AI: ${err.message}`;
    }
    return 'Errore nella comunicazione con l\'assistente AI. Riprova più tardi.';
  }
};

export const parseMenuWithAi = async (payload: ParseMenuPayload): Promise<ParseMenuResult> => {
  const response = await fetch('/api/ai/parse-menu', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Errore server (${response.status}) durante l'analisi del menu.`);
  }

  const data = await response.json();
  return {
    detectedCategories: Array.isArray(data.detectedCategories) ? data.detectedCategories : [],
    dishes: Array.isArray(data.dishes) ? data.dishes : [],
  };
};

export const generateDishImageWithAi = async (dish: {
  name: string;
  description?: string;
  category?: string;
}): Promise<string> => {
  const response = await fetch('/api/ai/generate-dish-image', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(dish),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Errore server (${response.status}) durante la generazione immagine.`);
  }

  const data = await response.json();
  if (!data.imageUrl) {
    throw new Error('Risposta AI priva di immagine generata.');
  }
  return data.imageUrl;
};
