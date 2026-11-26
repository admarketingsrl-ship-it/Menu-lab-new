import { AiUsageRecord, Dish } from '../types';
import { recordAiTokenUsage } from './aiUsage';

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
  restaurantId?: string;
  fileBase64?: string;
  mimeType?: string;
  textContent?: string;
  existingCategories?: string[];
  restaurantName?: string;
}

export interface ParseMenuResult {
  detectedCategories: string[];
  dishes: ParsedAiDish[];
  usage?: AiUsageRecord;
}

export interface AiAgentAction {
  type: 'add_dish_to_cart' | 'call_waiter';
  payload: Record<string, any>;
}

export interface AiAgentPayload {
  restaurantId: string;
  restaurantName: string;
  tableNumber: string;
  tableOrderingEnabled?: boolean;
  dishes: Dish[];
  history: Array<{ sender: 'ai' | 'user'; text: string }>;
  message: string;
}

export interface AiAgentResponse {
  reply: string;
  actions: AiAgentAction[];
  recommendedDishIds: string[];
  usage?: AiUsageRecord;
}

export const runAiMenuAgent = async (payload: AiAgentPayload): Promise<AiAgentResponse> => {
  const response = await fetch('/api/ai/agent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `Errore server (${response.status}) durante la risposta dell'Agente AI.`);
  }

  const data = await response.json();
  if (data.usage && payload.restaurantId) {
    void recordAiTokenUsage(payload.restaurantId, {
      ...data.usage,
      feature: 'menu_agent',
    });
  }

  return {
    reply: data.reply || 'Ecco i miei consigli dal menu.',
    actions: Array.isArray(data.actions) ? data.actions : [],
    recommendedDishIds: Array.isArray(data.recommendedDishIds) ? data.recommendedDishIds : [],
    usage: data.usage,
  };
};

export const askAiSommelier = async (
  prompt: string,
  dishes: Dish[],
  restaurantId?: string
): Promise<string> => {
  try {
    const response = await fetch('/api/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, dishes, restaurantId }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Errore nella comunicazione con AI');
    }

    const data = await response.json();
    if (data.usage && restaurantId) {
      void recordAiTokenUsage(restaurantId, {
        ...data.usage,
        feature: 'other_ai',
      });
    }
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
  if (data.usage && payload.restaurantId) {
    void recordAiTokenUsage(payload.restaurantId, {
      ...data.usage,
      feature: 'menu_import',
    });
  }

  return {
    detectedCategories: Array.isArray(data.detectedCategories) ? data.detectedCategories : [],
    dishes: Array.isArray(data.dishes) ? data.dishes : [],
    usage: data.usage,
  };
};

export const generateDishImageWithAi = async (dish: {
  restaurantId?: string;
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

  if (data.usage && dish.restaurantId) {
    void recordAiTokenUsage(dish.restaurantId, {
      ...data.usage,
      feature: 'dish_image',
    });
  }

  return data.imageUrl;
};
