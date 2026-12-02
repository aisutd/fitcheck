const express = require('express');
const cors = require('cors');

function createApp({ apiKey = process.env.GROQ_API_KEY, fetchImpl = fetch } = {}) {
const app = express();


app.use(express.json({ limit: '48kb' }));
app.use(cors());

// ==========================================
// Insert your Groq API Key below
// ==========================================
const GROQ_API_KEY = apiKey;
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

// Fully open-ended AI Search Endpoint
app.post('/api/search-ai', async (req, res) => {
  const { query } = req.body;
  // Optional: the person's closet (names, colors and tags only) so the idea uses clothes they own.
  const closet = Array.isArray(req.body.closet) ? req.body.closet.slice(0, 100).filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
    .map((item) => ({ id: item.id.slice(0, 64), name: item.name.slice(0, 60), category: String(item.category || '').slice(0, 20), color: String(item.color || '').slice(0, 30),
      styles: Array.isArray(item.styles) ? item.styles.slice(0, 4).map((value) => String(value).slice(0, 30)) : [],
      occasions: Array.isArray(item.occasions) ? item.occasions.slice(0, 4).map((value) => String(value).slice(0, 30)) : [] })) : [];
  const owned = new Set(closet.map((item) => item.id));
  // Optional: the person's style quiz answers, as short labels ({ styles: ['Minimalist'], fit: ['Relaxed'], ... }).
  const style = req.body.style && typeof req.body.style === 'object' && !Array.isArray(req.body.style)
    ? Object.fromEntries(Object.entries(req.body.style).slice(0, 20).filter(([, value]) => Array.isArray(value))
      .map(([key, value]) => [String(key).slice(0, 40), value.slice(0, 6).map((label) => String(label).slice(0, 60))]))
    : {};


  if (typeof query !== 'string' || !query.trim() || query.length > 2000) {
    return res.status(400).json({ error: 'Query is required' });
  }

  if (!GROQ_API_KEY) return res.status(503).json({ error: 'AI search is not configured.' });
  try {
    const response = await fetchImpl(GROQ_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers: {
        'Authorization': `Bearer ${GROQ_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        messages: [
          {
            role: 'system',
            content: `You are an expert personal fashion stylist.
Given any user search query, create a creative, specific, and stylish outfit recommendation tailored precisely to what they are looking for.
You MUST respond strictly in valid JSON format matching this exact schema:
{
  "category": "A fitting vibe or category name for this specific search",
  "title": "A catchy outfit title",
  "items": ["Item 1", "Item 2", "Item 3", "Footwear/Accessory"],
  "styling_tip": "Short, expert fashion styling advice for this look"
}`
          },
          ...(Object.keys(style).length ? [{
            role: 'system',
            content: `The user took FitCheck's style quiz. Their answers: ${JSON.stringify(style)}
Match these preferences (styles, fit, colors, formality, how adventurous, and the weather answers when relevant) unless the request clearly asks for something else. Mention in the styling tip how the look fits their preferences.`,
          }] : []),
          ...(closet.length ? [{
            role: 'system',
            content: `The user's closet is listed below as JSON. Build the outfit from these pieces first.
Put the ids of the closet pieces you use in "closet_ids" (only ids from the list). Put only pieces they are missing in "items" (it may be empty).
Closet: ${JSON.stringify(closet)}
Respond with: {"category": string, "title": string, "closet_ids": [string], "items": [string], "styling_tip": string}`,
          }] : []),
          {
            role: 'user',
            content: query
          }
        ],
        temperature: 0.7,
        max_tokens: 600,
        response_format: { type: "json_object" }
      }),
    });

    const result = await response.json();

    if (result.error) {
      console.error('Groq API Error Response:', result.error);
      return res.status(500).json({ error: result.error.message });
    }

    const aiContent = JSON.parse(result.choices[0]?.message?.content || '{}');

    const closetIds = closet.length && Array.isArray(aiContent.closet_ids) ? [...new Set(aiContent.closet_ids.filter((id) => owned.has(id)))].slice(0, 6) : [];
    if (!Array.isArray(aiContent.items)) aiContent.items = closetIds.length ? [] : aiContent.items;
    if (!response.ok || typeof aiContent.category !== 'string' || typeof aiContent.title !== 'string' || !Array.isArray(aiContent.items) || !(aiContent.items.length || closetIds.length) || !aiContent.items.every((item) => typeof item === 'string') || typeof aiContent.styling_tip !== 'string') {
      return res.status(502).json({ error: 'The fashion service returned invalid outfit details.' });
    }
    // Preserve contributor response contract; never fabricate missing pieces.
    res.json({
      query,
      matched_category: aiContent.category,
      title: aiContent.title,
      items: aiContent.items,
      closet_ids: closetIds,
      styling_tip: aiContent.styling_tip
    });

  } catch (err) {
    console.error('Catch Block Server Error:', err);
    res.status(500).json({ error: 'Failed to connect to Groq API' });
  }
});

app.get('/health', (_req, res) => res.json({ ok: true, configured: Boolean(GROQ_API_KEY) }));
return app;
}
module.exports = { createApp };
if (require.main === module) createApp().listen(Number(process.env.SEARCH_PORT || 5001), process.env.SEARCH_HOST || '127.0.0.1');
