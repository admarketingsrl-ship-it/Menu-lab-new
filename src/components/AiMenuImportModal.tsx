import React, { useState, useRef } from 'react';
import {
  X,
  Sparkles,
  Upload,
  FileText,
  Image as ImageIcon,
  CheckCircle,
  AlertCircle,
  Loader2,
  Wand2,
  RefreshCw,
  Trash2,
  Check,
  FileSpreadsheet,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { Dish } from '../types';
import { parseMenuWithAi, generateDishImageWithAi } from '../services/ai';

interface AiMenuImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportDishes: (dishes: Dish[], newCategories: string[]) => void;
  existingCategories: string[];
  restaurantName: string;
  restaurantId: string;
  currency?: string;
}

interface ReviewDishItem {
  tempId: string;
  selected: boolean;
  name: string;
  description: string;
  price: number;
  category: string;
  allergens: string[];
  dietary?: ('Vegetariano' | 'Vegano' | 'Senza Glutine' | 'Senza Lattosio')[];
  isSpecial?: boolean;
  image: string;
  imageStatus: 'idle' | 'generating' | 'done' | 'error';
  imageError?: string;
}

const DEFAULT_FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=600&q=80';

export const AiMenuImportModal: React.FC<AiMenuImportModalProps> = ({
  isOpen,
  onClose,
  onImportDishes,
  existingCategories,
  restaurantName,
  restaurantId,
  currency = '€',
}) => {
  const [step, setStep] = useState<'upload' | 'review' | 'done'>('upload');
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [pastedText, setPastedText] = useState<string>('');
  const [showTextInput, setShowTextInput] = useState(false);
  const [autoGenerateImages, setAutoGenerateImages] = useState(true);

  const [reviewDishes, setReviewDishes] = useState<ReviewDishItem[]>([]);
  const [detectedCategories, setDetectedCategories] = useState<string[]>([]);
  const [isBatchGenerating, setIsBatchGenerating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number }>({ current: 0, total: 0 });
  const [importedCount, setImportedCount] = useState(0);

  const abortGenerationRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const resetAll = () => {
    abortGenerationRef.current = true;
    setStep('upload');
    setIsParsing(false);
    setParseError(null);
    setSourceLabel('');
    setPastedText('');
    setShowTextInput(false);
    setReviewDishes([]);
    setDetectedCategories([]);
    setIsBatchGenerating(false);
    setBatchProgress({ current: 0, total: 0 });
    setImportedCount(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    abortGenerationRef.current = true;
    resetAll();
    onClose();
  };

  const generateImagesForItems = async (itemsToProcess: ReviewDishItem[], targetIndices?: number[]) => {
    const indices =
      targetIndices ??
      itemsToProcess
        .map((it, idx) => (it.selected && it.imageStatus !== 'done' ? idx : -1))
        .filter((idx) => idx !== -1);

    if (indices.length === 0) return;

    abortGenerationRef.current = false;
    setIsBatchGenerating(true);
    setBatchProgress({ current: 0, total: indices.length });

    let completed = 0;
    for (const idx of indices) {
      if (abortGenerationRef.current) break;

      const currentItem = itemsToProcess[idx];
      if (!currentItem) continue;

      setReviewDishes((prev) =>
        prev.map((d, i) =>
          i === idx ? { ...d, imageStatus: 'generating', imageError: undefined } : d
        )
      );

      try {
        const imageUrl = await generateDishImageWithAi({
          restaurantId,
          name: currentItem.name,
          description: currentItem.description,
          category: currentItem.category,
        });

        setReviewDishes((prev) =>
          prev.map((d, i) =>
            i === idx ? { ...d, image: imageUrl, imageStatus: 'done', imageError: undefined } : d
          )
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Errore generazione immagine AI';
        setReviewDishes((prev) =>
          prev.map((d, i) =>
            i === idx ? { ...d, imageStatus: 'error', imageError: msg } : d
          )
        );
      }

      completed += 1;
      setBatchProgress({ current: completed, total: indices.length });
    }

    setIsBatchGenerating(false);
  };

  const runMenuAnalysis = async (payload: {
    fileBase64?: string;
    mimeType?: string;
    textContent?: string;
    label: string;
  }) => {
    setIsParsing(true);
    setParseError(null);
    setSourceLabel(payload.label);

    try {
      const result = await parseMenuWithAi({
        restaurantId,
        fileBase64: payload.fileBase64,
        mimeType: payload.mimeType,
        textContent: payload.textContent,
        existingCategories,
        restaurantName,
      });

      if (!result.dishes || result.dishes.length === 0) {
        throw new Error(
          'Nessun piatto riconosciuto nel documento caricato. Prova con una foto più nitida, un PDF leggibile o incolla il testo.'
        );
      }

      const initialItems: ReviewDishItem[] = result.dishes.map((d, idx) => ({
        tempId: `ai_dish_${Date.now()}_${idx}`,
        selected: true,
        name: d.name,
        description: d.description || '',
        price: d.price,
        category: d.category || existingCategories[0] || 'Altro',
        allergens: d.allergens || [],
        dietary: d.dietary,
        isSpecial: d.isSpecial,
        image: '',
        imageStatus: 'idle',
      }));

      setDetectedCategories(result.detectedCategories);
      setReviewDishes(initialItems);
      setStep('review');
      setIsParsing(false);

      if (autoGenerateImages) {
        void generateImagesForItems(initialItems);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Errore durante la lettura del menu con AI.';
      setParseError(msg);
      setIsParsing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    const mime = file.type;

    try {
      // Images & PDF -> send base64 directly to Gemini multimodal
      if (
        mime.startsWith('image/') ||
        mime === 'application/pdf' ||
        /\.(jpg|jpeg|png|webp|pdf)$/i.test(lowerName)
      ) {
        const resolvedMime =
          mime ||
          (lowerName.endsWith('.pdf')
            ? 'application/pdf'
            : lowerName.endsWith('.png')
            ? 'image/png'
            : lowerName.endsWith('.webp')
            ? 'image/webp'
            : 'image/jpeg');

        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = String(reader.result || '');
            const commaIdx = result.indexOf(',');
            resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
          };
          reader.onerror = () => reject(new Error('Impossibile leggere il file selezionato.'));
          reader.readAsDataURL(file);
        });

        await runMenuAnalysis({
          fileBase64: base64,
          mimeType: resolvedMime,
          label: file.name,
        });
        return;
      }

      // Excel spreadsheets -> convert sheets to CSV text
      if (/\.(xlsx|xls)$/i.test(lowerName)) {
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const textParts = workbook.SheetNames.map((sheetName) => {
          const sheet = workbook.Sheets[sheetName];
          const csv = XLSX.utils.sheet_to_csv(sheet);
          return `--- Foglio: ${sheetName} ---\n${csv}`;
        });
        await runMenuAnalysis({
          textContent: textParts.join('\n\n'),
          label: file.name,
        });
        return;
      }

      // Plain text / CSV
      const text = await file.text();
      await runMenuAnalysis({
        textContent: text,
        label: file.name,
      });
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : 'Errore nella lettura del file.');
      setIsParsing(false);
    }
  };

  const handleAnalyzePastedText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pastedText.trim()) return;
    await runMenuAnalysis({
      textContent: pastedText.trim(),
      label: 'Testo incollato',
    });
  };

  const handleRegenerateSingleImage = async (idx: number) => {
    const item = reviewDishes[idx];
    if (!item) return;

    setReviewDishes((prev) =>
      prev.map((d, i) => (i === idx ? { ...d, imageStatus: 'generating', imageError: undefined } : d))
    );

    try {
      const imageUrl = await generateDishImageWithAi({
        restaurantId,
        name: item.name,
        description: item.description,
        category: item.category,
      });
      setReviewDishes((prev) =>
        prev.map((d, i) => (i === idx ? { ...d, image: imageUrl, imageStatus: 'done', imageError: undefined } : d))
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Errore generazione immagine AI';
      setReviewDishes((prev) =>
        prev.map((d, i) => (i === idx ? { ...d, imageStatus: 'error', imageError: msg } : d))
      );
    }
  };

  const handleConfirmImport = () => {
    abortGenerationRef.current = true;
    const selectedItems = reviewDishes.filter((d) => d.selected && d.name.trim());
    if (selectedItems.length === 0) return;

    const finalDishes: Dish[] = selectedItems.map((item, idx) => ({
      id: `${restaurantId}_ai_${Date.now()}_${idx}`,
      name: item.name.trim(),
      description: item.description.trim(),
      price: Number.isFinite(Number(item.price)) ? Number(item.price) : 0,
      category: item.category.trim() || existingCategories[0] || 'Altro',
      image: item.image || DEFAULT_FALLBACK_IMAGE,
      allergens: item.allergens || [],
      isAvailable: true,
      isSpecial: Boolean(item.isSpecial),
      dietary: item.dietary && item.dietary.length > 0 ? item.dietary : undefined,
    }));

    const existingLower = new Set(existingCategories.map((c) => c.toLowerCase()));
    const newCats = Array.from(
      new Set(
        [...detectedCategories, ...finalDishes.map((d) => d.category)]
          .map((c) => c.trim())
          .filter((c) => c && !existingLower.has(c.toLowerCase()))
      )
    );

    onImportDishes(finalDishes, newCats);
    setImportedCount(finalDishes.length);
    setStep('done');
  };

  const selectedCount = reviewDishes.filter((d) => d.selected).length;
  const generatedCount = reviewDishes.filter((d) => d.imageStatus === 'done').length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fadeIn"
      onClick={handleClose}
    >
      <div
        className="bg-white dark:bg-zinc-900 rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-zinc-200 dark:border-zinc-800 relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-600 text-white flex items-center justify-center shadow-lg shadow-amber-500/25 flex-shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-xl font-black text-zinc-900 dark:text-white truncate">
                Importa Menu con Intelligenza Artificiale
              </h3>
              <p className="text-xs text-zinc-500 truncate">
                Carica foto, PDF, file Excel o testo del menu attuale e abbina immagini AI ai piatti
              </p>
            </div>
          </div>

          <button
            onClick={handleClose}
            className="p-2 rounded-full text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            title="Chiudi"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          {step === 'upload' && (
            <div className="space-y-6">
              {parseError && (
                <div className="flex items-start gap-2.5 p-4 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-2xl text-red-700 dark:text-red-300 text-xs font-medium">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Supported Formats Pills */}
              <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/60 flex items-center gap-2.5">
                  <ImageIcon className="w-5 h-5 text-amber-500 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">Foto Menu</p>
                    <p className="text-[10px] text-zinc-500 truncate">JPG, PNG, WEBP</p>
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/60 flex items-center gap-2.5">
                  <FileText className="w-5 h-5 text-orange-500 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">PDF & Testo</p>
                    <p className="text-[10px] text-zinc-500 truncate">PDF, TXT</p>
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-700/60 flex items-center gap-2.5">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-500 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-zinc-900 dark:text-white truncate">Fogli Tabella</p>
                    <p className="text-[10px] text-zinc-500 truncate">XLSX, XLS, CSV</p>
                  </div>
                </div>
              </div>

              {/* Auto-generate AI images option */}
              <label className="flex items-start sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 cursor-pointer">
                <div className="flex items-start sm:items-center gap-3">
                  <Wand2 className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5 sm:mt-0" />
                  <div>
                    <p className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-white">
                      Genera automaticamente immagini AI per ogni piatto
                    </p>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                      L'AI creerà automaticamente un'illustrazione culinaria personalizzata abbinata a ogni voce del menu.
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={autoGenerateImages}
                  onChange={(e) => setAutoGenerateImages(e.target.checked)}
                  className="w-5 h-5 rounded text-amber-500 focus:ring-amber-500 flex-shrink-0 cursor-pointer"
                />
              </label>

              {/* Upload Dropzone */}
              <div className="relative border-2 border-dashed border-zinc-300 dark:border-zinc-700 rounded-3xl p-8 sm:p-10 text-center hover:border-amber-500 dark:hover:border-amber-500 transition-colors group bg-zinc-50/60 dark:bg-zinc-800/20">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.pdf,.xlsx,.xls,.csv,.txt"
                  onChange={handleFileChange}
                  disabled={isParsing}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full disabled:cursor-wait"
                />

                {isParsing ? (
                  <div className="flex flex-col items-center justify-center space-y-3 py-4">
                    <div className="w-16 h-16 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center">
                      <Loader2 className="w-8 h-8 animate-spin" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-black text-zinc-900 dark:text-white">
                        Analisi AI di "{sourceLabel}" in corso...
                      </p>
                      <p className="text-xs text-zinc-500">
                        Estrazione automatica di categorie, nomi, ingredienti, prezzi e allergeni.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center space-y-3">
                    <div className="w-16 h-16 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center group-hover:scale-110 transition-transform">
                      <Upload className="w-7 h-7" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm sm:text-base font-black text-zinc-900 dark:text-white">
                        Trascina qui la foto o il file del menu, oppure clicca per scegliere
                      </p>
                      <p className="text-xs text-zinc-500">
                        Funziona anche con foto scattate dal telefono al menù cartaceo!
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Optional Paste Text Toggle */}
              <div className="border-t border-zinc-200 dark:border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setShowTextInput((prev) => !prev)}
                  className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                >
                  {showTextInput ? 'Nascondi inserimento testo' : 'Oppure incolla direttamente il testo del tuo menu ➔'}
                </button>

                {showTextInput && (
                  <form onSubmit={handleAnalyzePastedText} className="mt-3 space-y-3 animate-fadeIn">
                    <textarea
                      rows={5}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder={'Es:\nANTIPASTI\nBruschetta al Pomodoro - Pane casereccio, pomodorini, basilico - €6,00\n\nPIZZE\nMargherita - Pomodoro San Marzano, fior di latte, basilico - €8,50'}
                      className="w-full px-4 py-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-800/60 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={isParsing || !pastedText.trim()}
                        className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold text-xs flex items-center gap-2 shadow-md cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4" />
                        Analizza Testo con AI
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {step === 'review' && (
            <div className="space-y-5">
              {/* Summary & Batch Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-800">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-black text-zinc-900 dark:text-white">
                      {reviewDishes.length} Piatti Estratti
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                      {selectedCount} selezionati
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      {generatedCount}/{reviewDishes.length} immagini AI pronte
                    </span>
                  </div>
                  {detectedCategories.length > 0 && (
                    <p className="text-[11px] text-zinc-500">
                      Categorie rilevate: <strong className="text-zinc-700 dark:text-zinc-300">{detectedCategories.join(', ')}</strong>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const allSelected = reviewDishes.every((d) => d.selected);
                      setReviewDishes((prev) => prev.map((d) => ({ ...d, selected: !allSelected })));
                    }}
                    className="px-3 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 text-xs font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    {reviewDishes.every((d) => d.selected) ? 'Deseleziona Tutti' : 'Seleziona Tutti'}
                  </button>

                  {isBatchGenerating ? (
                    <button
                      type="button"
                      onClick={() => {
                        abortGenerationRef.current = true;
                        setIsBatchGenerating(false);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Ferma ({batchProgress.current}/{batchProgress.total})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void generateImagesForItems(reviewDishes)}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                      Genera Immagini AI Mancanti
                    </button>
                  )}
                </div>
              </div>

              {/* Extracted Dishes Review List */}
              <div className="space-y-3">
                {reviewDishes.map((dish, idx) => (
                  <div
                    key={dish.tempId}
                    className={`p-3.5 sm:p-4 rounded-2xl border transition-all flex flex-col sm:flex-row gap-3.5 ${
                      dish.selected
                        ? 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 shadow-sm'
                        : 'bg-zinc-50 dark:bg-zinc-900/40 border-zinc-200/50 dark:border-zinc-800 opacity-60'
                    }`}
                  >
                    {/* Left: Checkbox + AI Image Thumbnail */}
                    <div className="flex items-start gap-3 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setReviewDishes((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, selected: !d.selected } : d))
                          )
                        }
                        className={`mt-1 w-5 h-5 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                          dish.selected
                            ? 'bg-amber-500 border-amber-500 text-white'
                            : 'border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800'
                        }`}
                        title="Includi nell'importazione"
                      >
                        {dish.selected && <Check className="w-3.5 h-3.5" />}
                      </button>

                      <div className="w-24 space-y-1.5">
                        <div className="w-24 h-20 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 overflow-hidden flex items-center justify-center relative">
                          {dish.imageStatus === 'generating' ? (
                            <div className="flex flex-col items-center gap-1 text-amber-500">
                              <Loader2 className="w-5 h-5 animate-spin" />
                              <span className="text-[9px] font-bold">Creazione AI</span>
                            </div>
                          ) : dish.image ? (
                            <img src={dish.image} alt={dish.name} className="w-full h-full object-cover" />
                          ) : (
                            <div className="flex flex-col items-center gap-1 text-zinc-400 px-1 text-center">
                              <ImageIcon className="w-5 h-5" />
                              <span className="text-[9px] font-medium leading-tight">Nessuna foto</span>
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={dish.imageStatus === 'generating'}
                          onClick={() => void handleRegenerateSingleImage(idx)}
                          className="w-full py-1 px-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 text-amber-700 dark:text-amber-300 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                        >
                          {dish.image ? (
                            <>
                              <RefreshCw className="w-3 h-3" />
                              Rigenera
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3 h-3" />
                              Genera AI
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Right: Editable Dish Fields */}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                        <input
                          type="text"
                          value={dish.name}
                          onChange={(e) =>
                            setReviewDishes((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, name: e.target.value } : d))
                            )
                          }
                          placeholder="Nome piatto"
                          className="sm:col-span-5 px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 text-xs font-bold text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />

                        <input
                          type="text"
                          value={dish.category}
                          onChange={(e) =>
                            setReviewDishes((prev) =>
                              prev.map((d, i) => (i === idx ? { ...d, category: e.target.value } : d))
                            )
                          }
                          placeholder="Categoria"
                          className="sm:col-span-4 px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 text-xs font-semibold text-zinc-700 dark:text-zinc-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />

                        <div className="sm:col-span-2 relative">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={dish.price}
                            onChange={(e) =>
                              setReviewDishes((prev) =>
                                prev.map((d, i) =>
                                  i === idx ? { ...d, price: parseFloat(e.target.value) || 0 } : d
                                )
                              )
                            }
                            className="w-full pl-3 pr-7 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 text-xs font-black text-amber-600 dark:text-amber-400 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-zinc-400">
                            {currency}
                          </span>
                        </div>

                        <div className="sm:col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setReviewDishes((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1.5 rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                            title="Rimuovi riga"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        rows={2}
                        value={dish.description}
                        onChange={(e) =>
                          setReviewDishes((prev) =>
                            prev.map((d, i) => (i === idx ? { ...d, description: e.target.value } : d))
                          )
                        }
                        placeholder="Descrizione / ingredienti..."
                        className="w-full px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60 text-xs text-zinc-600 dark:text-zinc-300 resize-none focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />

                      <div className="flex flex-wrap items-center gap-1.5">
                        {dish.allergens.map((alg) => (
                          <span
                            key={alg}
                            className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 text-[10px] font-semibold"
                          >
                            {alg}
                          </span>
                        ))}
                        {dish.dietary?.map((dt) => (
                          <span
                            key={dt}
                            className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 text-[10px] font-bold"
                          >
                            {dt}
                          </span>
                        ))}
                        {dish.imageStatus === 'error' && dish.imageError && (
                          <span className="text-[10px] text-red-500 font-semibold">
                            Errore immagine: {dish.imageError}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {step === 'done' && (
            <div className="py-10 text-center space-y-4 animate-fadeIn">
              <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto">
                <CheckCircle className="w-8 h-8" />
              </div>
              <h4 className="text-xl font-black text-zinc-900 dark:text-white">
                Importati {importedCount} Piatti con Successo!
              </h4>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
                Il menu di <strong>{restaurantName}</strong> è stato aggiornato con i piatti, le categorie e le immagini AI abbinate.
              </p>
              <button
                type="button"
                onClick={handleClose}
                className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm shadow-lg cursor-pointer"
              >
                Chiudi e Visualizza il Menu
              </button>
            </div>
          )}
        </div>

        {/* Footer for Review Step */}
        {step === 'review' && (
          <div className="px-5 sm:px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/95 flex flex-col sm:flex-row items-center justify-between gap-3">
            <button
              type="button"
              onClick={resetAll}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 text-xs font-bold cursor-pointer"
            >
              ← Carica un altro file
            </button>

            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleConfirmImport}
              className="w-full sm:w-auto px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-black text-xs sm:text-sm shadow-lg shadow-amber-500/25 flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle className="w-4 h-4" />
              Importa {selectedCount} Piatti nel Menu
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
