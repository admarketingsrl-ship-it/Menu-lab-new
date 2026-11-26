import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import * as dotenv from 'dotenv';

dotenv.config();

const MODEL_NAME = 'gemini-4-hydrogen';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY non configurata sul server. Controlla Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeSvg(rawSvg: string): string {
  const match = rawSvg.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) {
    throw new Error("Il modello non ha restituito un'illustrazione SVG valida.");
  }

  let svg = match[0]
    // Remove potentially unsafe elements
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*\/?>/gi, '')
    .replace(/<link[^>]*\/?>/gi, '')
    // Remove inline event handlers and javascript: URLs
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|xlink:href)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '')
    .replace(/(href|xlink:href)\s*=\s*(?:"\s*data:text\/html[^"]*"|'\s*data:text\/html[^']*')/gi, '');

  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox\s*=/i.test(svg)) {
    svg = svg.replace(/<svg/i, '<svg viewBox="0 0 400 300"');
  }

  return svg;
}

const ALLOWED_DIETARY = new Set([
  'Vegetariano',
  'Vegano',
  'Senza Glutine',
  'Senza Lattosio',
]);

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  // Gemini AI Sommelier Proxy Endpoint
  app.post('/api/ai/ask', async (req, res) => {
    const { prompt, dishes } = req.body;

    try {
      const ai = getAiClient();
      const menuSummary = (Array.isArray(dishes) ? dishes : [])
        .map((d: any) => `- ${d.name} (${d.category}, ${d.price}€): ${d.description} [Allergeni: ${(d.allergens || []).join(', ')}]`)
        .join('\n');

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `Sei il sommelier, maitre e chef esperto di "MenuLab". Ecco l'elenco completo dei piatti disponibili nel nostro menu:\n${menuSummary}\n\nL'utente richiede:\n"${prompt}"\n\nFornisci una risposta accattivante, professionale, dettagliata e deliziosa in italiano, proponendo abbinamenti vino o menu impacchettati (es. menu degustazione) basati ESATTAMENTE sui piatti presenti nel menu sopra.`,
      });

      res.json({ text: response.text });
    } catch (err: any) {
      console.error('Server-side Gemini API Error (/api/ai/ask):', err);
      const status = typeof err?.status === 'number' ? err.status : 500;
      res.status(status).json({ error: err.message || 'Errore nella comunicazione con Gemini' });
    }
  });

  // Gemini Multimodal Menu Parser (Photo / PDF / Spreadsheet Text / Raw Text)
  app.post('/api/ai/parse-menu', async (req, res) => {
    const { fileBase64, mimeType, textContent, existingCategories, restaurantName } = req.body || {};

    if (!fileBase64 && !textContent) {
      return res.status(400).json({ error: 'Carica una foto, un PDF o un file/testo del menu da analizzare.' });
    }

    try {
      const ai = getAiClient();
      const catHint = Array.isArray(existingCategories) && existingCategories.length > 0
        ? `Categorie già presenti nel locale (riusa questi nomi esatti se corrispondono): ${existingCategories.join(', ')}.`
        : 'Usa nomi di categorie chiari e standard in italiano (es. Antipasti, Primi Piatti, Secondi Piatti, Pizze, Contorni, Dolci, Bevande).';

      const prompt = `Analizza attentamente questo menu${restaurantName ? ` del ristorante "${restaurantName}"` : ''} ed estrai TUTTI i piatti, pizze, panini, dolci, vini e bevande presenti, senza tralasciarne nessuno.
${catHint}

Regole di estrazione:
1. Estrai il nome esatto del piatto in modo pulito (senza numeri d'indice o simboli di valuta).
2. Estrai descrizione/ingredienti (se assente dal file originale, scrivi una breve descrizione coerente di max 10 parole in italiano).
3. Estrai il prezzo come numero decimale (es. 12.5). Se un piatto non ha prezzo indicato, imposta 0.
4. Associa la categoria corretta in italiano (es. "Antipasti", "Primi Piatti", "Pizze", "Dolci", "Bevande").
5. Deduci gli allergeni principali se evidenti dagli ingredienti o indicati nel menu (es. "Glutine", "Lattosio", "Uova", "Frutta a guscio", "Pesce", "Crostacei", "Solfiti"). Se non ce ne sono, usa array vuoto [].
6. Per dietary usa esclusivamente questi valori quando appropriato: "Vegetariano", "Vegano", "Senza Glutine", "Senza Lattosio".`;

      const contents = fileBase64 && mimeType
        ? {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: fileBase64,
                },
              },
              { text: prompt },
            ],
          }
        : `${prompt}\n\nContenuto testuale del menu:\n${String(textContent).slice(0, 80000)}`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedCategories: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Elenco ordinato delle categorie trovate nel menu.',
              },
              dishes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING, description: 'Nome del piatto o bevanda.' },
                    description: { type: Type.STRING, description: 'Ingredienti o breve descrizione del piatto.' },
                    price: { type: Type.NUMBER, description: 'Prezzo numerico in euro.' },
                    category: { type: Type.STRING, description: 'Categoria del piatto.' },
                    allergens: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Allergeni presenti.',
                    },
                    dietary: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                      description: 'Tag alimentari: Vegetariano, Vegano, Senza Glutine, Senza Lattosio.',
                    },
                    isSpecial: {
                      type: Type.BOOLEAN,
                      description: 'True se è evidenziato come specialità o piatto dello chef.',
                    },
                  },
                  required: ['name', 'description', 'price', 'category', 'allergens'],
                },
              },
            },
            required: ['detectedCategories', 'dishes'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);

      const dishes = Array.isArray(parsed.dishes)
        ? parsed.dishes
            .filter((d: any) => d && typeof d.name === 'string' && d.name.trim().length > 0)
            .map((d: any) => ({
              name: String(d.name).trim(),
              description: String(d.description || '').trim(),
              price: Number.isFinite(Number(d.price)) && Number(d.price) >= 0 ? Number(d.price) : 0,
              category: String(d.category || 'Altro').trim(),
              allergens: Array.isArray(d.allergens)
                ? d.allergens.map((a: any) => String(a).trim()).filter(Boolean)
                : [],
              dietary: Array.isArray(d.dietary)
                ? d.dietary
                    .map((t: any) => String(t).trim())
                    .filter((t: string) => ALLOWED_DIETARY.has(t))
                : [],
              isSpecial: Boolean(d.isSpecial),
            }))
        : [];

      const detectedCategoriesSet = new Set<string>(
        Array.isArray(parsed.detectedCategories)
          ? parsed.detectedCategories.map((c: any) => String(c).trim()).filter(Boolean)
          : []
      );
      dishes.forEach((d: any) => {
        if (d.category) detectedCategoriesSet.add(d.category);
      });

      res.json({
        detectedCategories: Array.from(detectedCategoriesSet),
        dishes,
      });
    } catch (err: any) {
      console.error('Server-side Gemini API Error (/api/ai/parse-menu):', err);
      const status = typeof err?.status === 'number' ? err.status : 500;
      res.status(status).json({ error: err.message || 'Errore durante la lettura del menu con Gemini' });
    }
  });

  // Gemini AI Custom Culinary Dish Illustration Endpoint (SVG vector illustration via gemini-4-hydrogen)
  app.post('/api/ai/generate-dish-image', async (req, res) => {
    const { name, description, category } = req.body || {};

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'Il nome del piatto è obbligatorio per generare l\'immagine AI.' });
    }

    try {
      const ai = getAiClient();
      const prompt = `Crea un'illustrazione vettoriale gastronomica di alta qualità in formato SVG (viewBox="0 0 400 300") che rappresenti esattamente questo piatto da ristorante:
- Nome piatto: ${name.trim()}
- Categoria: ${category || 'Piatto principale'}
- Ingredienti/Descrizione: ${description || name.trim()}

Requisiti stilistici e tecnici:
1. L'SVG deve avere esattamente viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg" e occupare l'intero canvas (sfondo da tavolo/tovaglia o gradiente caldo editoriale, ombra morbida del piatto o bicchiere, stoviglia elegante vista dall'alto o 3/4, ingredienti e guarnizioni riconoscibili e fedeli al piatto descritto).
2. Usa <defs> con <linearGradient> e <radialGradient> per dare tridimensionalità, luce naturale, riflessi e profondità appetitosa.
3. Rappresenta con cura gli ingredienti chiave (es. basilico verde brillante, pomodoro rosso vivo, mozzarella filante, pasta dorata, carne rosolata, crema, frutti di bosco, calice o cocktail con ghiaccio e agrume a seconda del piatto).
4. Mantieni l'SVG leggero, pulito e compatto (sotto i 4500 caratteri), SENZA scritte o testo, SENZA script o elementi HTML esterni.`;

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              svg: {
                type: Type.STRING,
                description: 'Codice SVG completo che inizia con <svg e termina con </svg>.',
              },
            },
            required: ['svg'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);
      const cleanSvg = sanitizeSvg(String(parsed.svg || ''));
      const base64Svg = Buffer.from(cleanSvg, 'utf-8').toString('base64');

      res.json({
        imageUrl: `data:image/svg+xml;base64,${base64Svg}`,
      });
    } catch (err: any) {
      console.error('Server-side Gemini API Error (/api/ai/generate-dish-image):', err);
      const status = typeof err?.status === 'number' ? err.status : 500;
      res.status(status).json({ error: err.message || 'Errore nella generazione dell\'immagine AI del piatto' });
    }
  });

  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });

  app.use(vite.middlewares);

  app.listen(3000, () => {
    console.log('Server running on http://localhost:3000');
  });
}

createServer();
