import { doc, setDoc, onSnapshot, increment, collection, addDoc } from 'firebase/firestore';
import { db } from './firebase';
import { AiFeatureKey, AiFeatureUsage, AiUsageRecord, RestaurantAiUsage } from '../types';

export const AI_FEATURE_LABELS: Record<AiFeatureKey, string> = {
  menu_agent: 'Agente Menu (Tavoli)',
  menu_import: 'Importa Menu AI',
  dish_image: 'Immagini Piatti AI',
  other_ai: 'Altre Funzioni AI',
};

export const getCurrentMonthKey = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
};

const emptyFeatureUsage = (): AiFeatureUsage => ({
  promptTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  requestsCount: 0,
});

export const createEmptyRestaurantAiUsage = (
  restaurantId: string,
  monthKey: string = getCurrentMonthKey()
): RestaurantAiUsage => ({
  restaurantId: restaurantId.toLowerCase(),
  monthKey,
  promptTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  requestsCount: 0,
  updatedAt: Date.now(),
  byFeature: {
    menu_agent: emptyFeatureUsage(),
    menu_import: emptyFeatureUsage(),
    dish_image: emptyFeatureUsage(),
    other_ai: emptyFeatureUsage(),
  },
});

const getStorageKey = (restaurantId: string, monthKey: string) =>
  `menulab_ai_usage_${restaurantId.toLowerCase()}_${monthKey}`;

const normalizeUsageDoc = (
  raw: Partial<RestaurantAiUsage> | undefined,
  restaurantId: string,
  monthKey: string
): RestaurantAiUsage => {
  const base = createEmptyRestaurantAiUsage(restaurantId, monthKey);
  if (!raw) return base;

  const rawByFeature = (raw.byFeature || {}) as Partial<Record<AiFeatureKey, Partial<AiFeatureUsage>>>;
  const mergeFeature = (key: AiFeatureKey): AiFeatureUsage => ({
    promptTokens: Number(rawByFeature[key]?.promptTokens || 0),
    outputTokens: Number(rawByFeature[key]?.outputTokens || 0),
    totalTokens: Number(rawByFeature[key]?.totalTokens || 0),
    requestsCount: Number(rawByFeature[key]?.requestsCount || 0),
  });

  return {
    restaurantId: restaurantId.toLowerCase(),
    monthKey,
    promptTokens: Number(raw.promptTokens || 0),
    outputTokens: Number(raw.outputTokens || 0),
    totalTokens: Number(raw.totalTokens || 0),
    requestsCount: Number(raw.requestsCount || 0),
    updatedAt: Number(raw.updatedAt || Date.now()),
    byFeature: {
      menu_agent: mergeFeature('menu_agent'),
      menu_import: mergeFeature('menu_import'),
      dish_image: mergeFeature('dish_image'),
      other_ai: mergeFeature('other_ai'),
    },
  };
};

export const getStoredAiUsage = (
  restaurantId: string,
  monthKey: string = getCurrentMonthKey()
): RestaurantAiUsage => {
  if (!restaurantId || typeof window === 'undefined') {
    return createEmptyRestaurantAiUsage(restaurantId || 'bellanapoli', monthKey);
  }
  try {
    const raw = localStorage.getItem(getStorageKey(restaurantId, monthKey));
    if (!raw) return createEmptyRestaurantAiUsage(restaurantId, monthKey);
    return normalizeUsageDoc(JSON.parse(raw), restaurantId, monthKey);
  } catch {
    return createEmptyRestaurantAiUsage(restaurantId, monthKey);
  }
};

const saveLocalAiUsage = (usage: RestaurantAiUsage) => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getStorageKey(usage.restaurantId, usage.monthKey), JSON.stringify(usage));
    window.dispatchEvent(
      new CustomEvent('menulab_ai_usage_updated', {
        detail: { restaurantId: usage.restaurantId, usage },
      })
    );
  } catch {}
};

let usageChannel: BroadcastChannel | null = null;
const getUsageChannel = (): BroadcastChannel | null => {
  if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return null;
  if (!usageChannel) {
    try {
      usageChannel = new BroadcastChannel('menulab_ai_usage_bus_v1');
    } catch {
      return null;
    }
  }
  return usageChannel;
};

export const recordAiTokenUsage = async (
  restaurantId: string | undefined,
  record: AiUsageRecord
): Promise<void> => {
  if (!restaurantId || !record) return;
  const restIdLower = restaurantId.trim().toLowerCase();
  const monthKey = getCurrentMonthKey();

  const promptTok = Math.max(0, Number(record.promptTokens || 0));
  const outputTok = Math.max(0, Number(record.outputTokens || 0));
  const totalTok = Math.max(promptTok + outputTok, Number(record.totalTokens || 0));
  const feature: AiFeatureKey = record.feature || 'other_ai';
  const now = record.timestamp || Date.now();

  // 1. Update local storage & notify same-device tabs immediately
  const current = getStoredAiUsage(restIdLower, monthKey);
  const currentFeature = current.byFeature[feature] || emptyFeatureUsage();

  const updated: RestaurantAiUsage = {
    ...current,
    promptTokens: current.promptTokens + promptTok,
    outputTokens: current.outputTokens + outputTok,
    totalTokens: current.totalTokens + totalTok,
    requestsCount: current.requestsCount + 1,
    updatedAt: now,
    byFeature: {
      ...current.byFeature,
      [feature]: {
        promptTokens: currentFeature.promptTokens + promptTok,
        outputTokens: currentFeature.outputTokens + outputTok,
        totalTokens: currentFeature.totalTokens + totalTok,
        requestsCount: currentFeature.requestsCount + 1,
      },
    },
  };

  saveLocalAiUsage(updated);
  try {
    getUsageChannel()?.postMessage({ restaurantId: restIdLower, usage: updated });
  } catch {}

  // 2. Persist atomically to Firestore
  try {
    if (db) {
      const summaryRef = doc(db, 'restaurants', restIdLower, 'aiUsage', monthKey);
      await setDoc(
        summaryRef,
        {
          restaurantId: restIdLower,
          monthKey,
          updatedAt: now,
          promptTokens: increment(promptTok),
          outputTokens: increment(outputTok),
          totalTokens: increment(totalTok),
          requestsCount: increment(1),
          byFeature: {
            [feature]: {
              promptTokens: increment(promptTok),
              outputTokens: increment(outputTok),
              totalTokens: increment(totalTok),
              requestsCount: increment(1),
            },
          },
        },
        { merge: true }
      );

      // Append audit log entry
      const logsCol = collection(db, 'restaurants', restIdLower, 'aiUsageLogs');
      await addDoc(logsCol, {
        restaurantId: restIdLower,
        monthKey,
        feature,
        model: record.model || 'gemini-4-hydrogen',
        promptTokens: promptTok,
        outputTokens: outputTok,
        totalTokens: totalTok,
        timestamp: now,
      });
    }
  } catch (err) {
    console.warn('Impossibile sincronizzare i consumi token AI su Firestore:', err);
  }
};

export const resetRestaurantAiUsage = async (
  restaurantId: string,
  monthKey: string = getCurrentMonthKey()
): Promise<RestaurantAiUsage> => {
  const restIdLower = restaurantId.trim().toLowerCase();
  const empty = createEmptyRestaurantAiUsage(restIdLower, monthKey);
  saveLocalAiUsage(empty);

  try {
    getUsageChannel()?.postMessage({ restaurantId: restIdLower, usage: empty });
  } catch {}

  try {
    if (db) {
      const summaryRef = doc(db, 'restaurants', restIdLower, 'aiUsage', monthKey);
      await setDoc(summaryRef, empty);
    }
  } catch (err) {
    console.warn('Impossibile resettare i consumi token AI su Firestore:', err);
  }

  return empty;
};

export const subscribeToRestaurantAiUsage = (
  restaurantId: string,
  onUpdate: (usage: RestaurantAiUsage) => void,
  monthKey: string = getCurrentMonthKey()
): (() => void) => {
  const restIdLower = restaurantId.trim().toLowerCase();
  onUpdate(getStoredAiUsage(restIdLower, monthKey));

  const handleLocalEvent = (e: Event) => {
    const customEvt = e as CustomEvent<{ restaurantId: string; usage: RestaurantAiUsage }>;
    if (customEvt.detail?.restaurantId === restIdLower && customEvt.detail.usage.monthKey === monthKey) {
      onUpdate(customEvt.detail.usage);
    }
  };

  const handleStorageEvent = (e: StorageEvent) => {
    if (e.key === getStorageKey(restIdLower, monthKey) && e.newValue) {
      try {
        onUpdate(normalizeUsageDoc(JSON.parse(e.newValue), restIdLower, monthKey));
      } catch {}
    }
  };

  const ch = getUsageChannel();
  const handleChannelMsg = (e: MessageEvent<{ restaurantId: string; usage: RestaurantAiUsage }>) => {
    if (e.data?.restaurantId === restIdLower && e.data.usage.monthKey === monthKey) {
      saveLocalAiUsage(e.data.usage);
      onUpdate(e.data.usage);
    }
  };

  window.addEventListener('menulab_ai_usage_updated', handleLocalEvent);
  window.addEventListener('storage', handleStorageEvent);
  ch?.addEventListener('message', handleChannelMsg);

  let unsubFirestore: (() => void) | null = null;
  try {
    if (db) {
      const summaryRef = doc(db, 'restaurants', restIdLower, 'aiUsage', monthKey);
      unsubFirestore = onSnapshot(
        summaryRef,
        (snap) => {
          if (snap.exists()) {
            const normalized = normalizeUsageDoc(snap.data() as Partial<RestaurantAiUsage>, restIdLower, monthKey);
            saveLocalAiUsage(normalized);
            onUpdate(normalized);
          }
        },
        (err) => {
          console.warn(`Firestore AI usage listener error for ${restIdLower}:`, err.message);
        }
      );
    }
  } catch {}

  return () => {
    window.removeEventListener('menulab_ai_usage_updated', handleLocalEvent);
    window.removeEventListener('storage', handleStorageEvent);
    ch?.removeEventListener('message', handleChannelMsg);
    if (unsubFirestore) unsubFirestore();
  };
};

// Indicative Flash-tier cost estimation (in EUR per 1M tokens) for SuperAdmin visibility
export const estimateAiCostEur = (promptTokens: number, outputTokens: number): number => {
  const inputCostUsd = (promptTokens / 1_000_000) * 0.15;
  const outputCostUsd = (outputTokens / 1_000_000) * 0.6;
  return (inputCostUsd + outputCostUsd) * 0.92;
};

export const formatTokens = (count: number): string => {
  return Math.round(count || 0).toLocaleString('it-IT');
};
