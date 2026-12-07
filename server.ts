import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '15mb' }));

const PORT = Number(process.env.PORT) || 3000;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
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

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/analyze-delivery', async (req, res) => {
  try {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Third Umpire review.',
      });
      return;
    }

    const { mode, battingHand, ballColor, frames, cvMetrics } = req.body ?? {};
    if (!Array.isArray(frames) || frames.length === 0) {
      res.status(400).json({
        error: 'At least one keyframe image is required for analysis.',
      });
      return;
    }

    const imageParts: Array<{
      inlineData: { mimeType: string; data: string };
    }> = [];

    for (const rawUrl of frames.slice(0, 5)) {
      if (typeof rawUrl !== 'string') continue;
      const match = rawUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        imageParts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2],
          },
        });
      }
    }

    if (imageParts.length === 0) {
      res.status(400).json({
        error: 'Provided frame payloads did not contain valid image data.',
      });
      return;
    }

    const promptText = [
      `You are an elite ICC-certified Third Umpire reviewing a cricket wicket appeal.`,
      `Check Mode: ${String(mode || 'LBW')}`,
      `Batter Stance: ${battingHand === 'LHB' ? 'Left-Handed Batter (LHB)' : 'Right-Handed Batter (RHB)'}`,
      `Ball Type: ${String(ballColor || 'RED')}`,
      `Computer Vision Telemetry: ${JSON.stringify(cvMetrics ?? {})}`,
      `Inspect the chronological sequence of keyframes carefully:`,
      `- For LBW: verify pitching line, pad/bat impact order, whether bat hit ball first, and projected path toward the stumps.`,
      `- For TIP_CATCH: verify whether there is a visible gap or nick near the bat/glove, deflection after passing the bat, and whether the ball carried cleanly above the turf before being caught.`,
      `- For RUN_OUT: verify whether the bails are dislodged before the bat or foot is grounded behind the popping crease.`,
      `Return an authoritative, concise Third Umpire decision matching the JSON schema.`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [...imageParts, { text: promptText }],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        systemInstruction:
          'You are an objective cricket Third Umpire. Base your decision strictly on the visual evidence in the keyframes and the provided computer-vision metrics. Keep observations factual, crisp, and grounded in MCC Laws of Cricket.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            verdict: {
              type: Type.STRING,
              description:
                'Must be exactly one of: OUT, NOT_OUT, UMPIRES_CALL, INCONCLUSIVE',
            },
            confidence: {
              type: Type.NUMBER,
              description: 'Confidence score from 0 to 100.',
            },
            summary: {
              type: Type.STRING,
              description:
                'One-sentence clear on-field decision summary for the umpire.',
            },
            keyObservations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                '2 to 4 short bullet observations citing what is visible in the keyframes.',
            },
            ruleBreakdown: {
              type: Type.STRING,
              description:
                'Brief MCC Law 36 / 33 / 38 explanation supporting the call.',
            },
          },
          required: [
            'verdict',
            'confidence',
            'summary',
            'keyObservations',
            'ruleBreakdown',
          ],
        },
      },
    });

    const rawText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawText);

    const allowedVerdicts = new Set([
      'OUT',
      'NOT_OUT',
      'UMPIRES_CALL',
      'INCONCLUSIVE',
    ]);
    const verdict = allowedVerdicts.has(parsed.verdict)
      ? parsed.verdict
      : 'INCONCLUSIVE';

    res.json({
      verdict,
      confidence:
        typeof parsed.confidence === 'number'
          ? Math.max(0, Math.min(100, Math.round(parsed.confidence)))
          : 75,
      summary: String(
        parsed.summary || 'Visual review completed across submitted keyframes.',
      ),
      keyObservations: Array.isArray(parsed.keyObservations)
        ? parsed.keyObservations.slice(0, 4).map(String)
        : [],
      ruleBreakdown: String(parsed.ruleBreakdown || ''),
      checkedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : 'Unexpected Gemini API error.';
    res.status(502).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CreaseSight server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
