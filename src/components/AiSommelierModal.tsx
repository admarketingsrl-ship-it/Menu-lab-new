import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Sparkles,
  Send,
  Bot,
  User,
  Loader2,
  Plus,
  Bell,
  ShoppingBag,
  AlertCircle,
} from 'lucide-react';
import { Dish, RestaurantInfo, WaiterCall } from '../types';
import { runAiMenuAgent } from '../services/ai';
import { getStoredAiUsage } from '../services/aiUsage';

interface AiSommelierModalProps {
  isOpen: boolean;
  onClose: () => void;
  dishes: Dish[];
  restaurant: RestaurantInfo;
  tableNumber: string;
  onAddDishToCart?: (dish: Dish, quantity: number, notes?: string) => void;
  onTriggerWaiterCall?: (type: WaiterCall['type'], message: string) => void;
}

interface ChatMessage {
  sender: 'ai' | 'user';
  text: string;
  recommendedDishes?: Dish[];
  actionConfirmations?: string[];
  isError?: boolean;
}

export const AiSommelierModal: React.FC<AiSommelierModalProps> = ({
  isOpen,
  onClose,
  dishes,
  restaurant,
  tableNumber,
  onAddDishToCart,
  onTriggerWaiterCall,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      sender: 'ai',
      text: `Ciao! Sono l'Agente AI di ${restaurant.name} per il ${tableNumber}. Posso consigliarti piatti e abbinamenti in base ai tuoi gusti o allergeni${
        restaurant.tableOrderingEnabled ? ', aggiungerli direttamente al tuo carrello' : ''
      } oppure chiamare il cameriere per te!`,
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading, isOpen]);

  if (!isOpen) return null;

  const quickPrompts = restaurant.tableOrderingEnabled
    ? [
        'Consigliami un menu degustazione e aggiungi un piatto',
        'Quali piatti sono vegetariani o senza glutine?',
        'Cosa mi consigli di abbinare alle pizze?',
        'Chiama il cameriere per portare acqua naturale',
      ]
    : [
        'Consigliami un menu degustazione completo',
        'Quali piatti sono vegetariani o senza glutine?',
        'Cosa mi consigli di abbinare ai secondi?',
        'Chiedi al cameriere di portare olio piccante e pepe',
      ];

  const sendMessage = async (textToSend: string) => {
    const cleanText = textToSend.trim();
    if (!cleanText || loading) return;

    // Check monthly token allowance if configured
    const limit = Number(restaurant.aiMonthlyTokenLimit || 0);
    if (limit > 0) {
      const currentUsage = getStoredAiUsage(restaurant.id);
      if (currentUsage.totalTokens >= limit) {
        setMessages((prev) => [
          ...prev,
          { sender: 'user', text: cleanText },
          {
            sender: 'ai',
            isError: true,
            text: 'Questo locale ha raggiunto il limite mensile di utilizzo dell\'Agente AI. Chiedi pure assistenza al cameriere tramite il pulsante "Chiama"!',
          },
        ]);
        return;
      }
    }

    const historySnapshot = messages
      .filter((m) => !m.isError)
      .map((m) => ({ sender: m.sender, text: m.text }));

    setInput('');
    setMessages((prev) => [...prev, { sender: 'user', text: cleanText }]);
    setLoading(true);

    try {
      const result = await runAiMenuAgent({
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        tableNumber,
        tableOrderingEnabled: Boolean(restaurant.tableOrderingEnabled),
        dishes,
        history: historySnapshot,
        message: cleanText,
      });

      const confirmations: string[] = [];

      for (const action of result.actions) {
        if (action.type === 'add_dish_to_cart' && onAddDishToCart) {
          const matchedDish = dishes.find((d) => d.id === action.payload.dishId);
          if (matchedDish && matchedDish.isAvailable) {
            const qty = Number(action.payload.quantity || 1);
            const notes = action.payload.notes ? String(action.payload.notes) : undefined;
            onAddDishToCart(matchedDish, qty, notes);
            confirmations.push(`Aggiunto al carrello: ${qty}x ${matchedDish.name}`);
          }
        } else if (action.type === 'call_waiter' && onTriggerWaiterCall) {
          const reqType: WaiterCall['type'] =
            action.payload.requestType === 'request_bill' ? 'request_bill' : 'call_waiter';
          const reqMsg = String(action.payload.message || 'Richiesta da Agente AI');
          onTriggerWaiterCall(reqType, reqMsg);
          confirmations.push(
            reqType === 'request_bill'
              ? `Conto richiesto per ${tableNumber}`
              : `Cameriere avvisato: "${reqMsg}"`
          );
        }
      }

      const recommendedDishes = (result.recommendedDishIds || [])
        .map((id) => dishes.find((d) => d.id === id))
        .filter((d): d is Dish => Boolean(d));

      setMessages((prev) => [
        ...prev,
        {
          sender: 'ai',
          text: result.reply,
          recommendedDishes: recommendedDishes.length > 0 ? recommendedDishes : undefined,
          actionConfirmations: confirmations.length > 0 ? confirmations : undefined,
        },
      ]);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Errore nella comunicazione con l\'Agente AI.';
      setMessages((prev) => [
        ...prev,
        {
          sender: 'ai',
          isError: true,
          text: `Non riesco a rispondere al momento: ${errMsg}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-zinc-200 dark:border-zinc-800 flex flex-col h-[84vh] relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-amber-500 to-orange-600 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black truncate">
                Agente AI • {restaurant.name}
              </h3>
              <p className="text-[11px] text-white/85 truncate">
                {tableNumber} • Sommelier, Ordini & Assistenza al Tavolo
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-black/20 text-white hover:bg-black/40 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Chat Messages */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`flex items-start gap-2.5 sm:gap-3 ${
                m.sender === 'user' ? 'flex-row-reverse' : ''
              }`}
            >
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${
                  m.sender === 'user'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900'
                    : m.isError
                    ? 'bg-red-500 text-white'
                    : 'bg-amber-500 text-white'
                }`}
              >
                {m.sender === 'user' ? (
                  <User className="w-4 h-4" />
                ) : m.isError ? (
                  <AlertCircle className="w-4 h-4" />
                ) : (
                  <Bot className="w-4 h-4" />
                )}
              </div>

              <div className="max-w-[85%] space-y-2">
                <div
                  className={`rounded-2xl p-3.5 sm:p-4 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                    m.sender === 'user'
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 rounded-tr-none'
                      : m.isError
                      ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/50 rounded-tl-none'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 rounded-tl-none border border-zinc-200 dark:border-zinc-700'
                  }`}
                >
                  {m.text}
                </div>

                {/* Action Confirmations */}
                {m.actionConfirmations && m.actionConfirmations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {m.actionConfirmations.map((conf, cIdx) => (
                      <span
                        key={cIdx}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-bold"
                      >
                        {conf.includes('carrello') ? (
                          <ShoppingBag className="w-3.5 h-3.5" />
                        ) : (
                          <Bell className="w-3.5 h-3.5" />
                        )}
                        {conf}
                      </span>
                    ))}
                  </div>
                )}

                {/* Interactive Recommended Dishes */}
                {m.recommendedDishes && m.recommendedDishes.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {m.recommendedDishes.map((dish) => (
                      <div
                        key={dish.id}
                        className="p-2.5 rounded-2xl bg-white dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700 flex items-center gap-2.5 shadow-sm"
                      >
                        <img
                          src={dish.image}
                          alt={dish.name}
                          className="w-12 h-12 rounded-xl object-cover flex-shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                            {dish.name}
                          </p>
                          <p className="text-[11px] font-black text-amber-600 dark:text-amber-400">
                            {dish.price.toFixed(2)} {restaurant.currency || '€'}
                          </p>
                        </div>
                        {restaurant.tableOrderingEnabled && dish.isAvailable && onAddDishToCart && (
                          <button
                            type="button"
                            onClick={() => {
                              onAddDishToCart(dish, 1);
                              setMessages((prev) => [
                                ...prev,
                                {
                                  sender: 'ai',
                                  text: `Aggiunto 1x ${dish.name} al tuo carrello!`,
                                  actionConfirmations: [`Aggiunto al carrello: 1x ${dish.name}`],
                                },
                              ]);
                            }}
                            className="p-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white shadow-sm flex-shrink-0 cursor-pointer"
                            title="Aggiungi al carrello"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-amber-500 text-white flex items-center justify-center">
                <Bot className="w-4 h-4" />
              </div>
              <div className="bg-zinc-100 dark:bg-zinc-800 rounded-2xl p-3.5 flex items-center gap-2 text-zinc-500 text-xs sm:text-sm">
                <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                <span>L'Agente AI sta elaborando la risposta...</span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Quick Suggestions */}
        <div className="px-4 py-2 bg-zinc-50 dark:bg-zinc-800/50 border-t border-zinc-200 dark:border-zinc-800 flex gap-2 overflow-x-auto scrollbar-none">
          {quickPrompts.map((p, i) => (
            <button
              key={i}
              type="button"
              onClick={() => void sendMessage(p)}
              disabled={loading}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 text-[11px] font-medium whitespace-nowrap hover:bg-amber-50 hover:border-amber-300 transition-colors cursor-pointer disabled:opacity-50"
            >
              ✨ {p}
            </button>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={handleSend}
          className="p-3 sm:p-4 bg-white dark:bg-zinc-900 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2"
        >
          <input
            type="text"
            placeholder="Chiedi consigli, ordina piatti o chiama il cameriere..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="flex-1 px-4 py-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-xs sm:text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="p-3 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white shadow-md transition-all cursor-pointer"
          >
            <Send className="w-5 h-5" />
          </button>
        </form>
      </div>
    </div>
  );
};
