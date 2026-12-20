export interface VisionExtractionResult {
  extractedText: string;
  provider: 'google-cloud-vision' | 'plain-text-parser' | 'not-configured';
  configured: boolean;
  notes: string;
}

export function isGoogleVisionConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim());
}

export async function extractDocumentText(params: {
  buffer: Buffer;
  mimeType: string;
}): Promise<VisionExtractionResult> {
  if (params.mimeType === 'text/plain') {
    const text = params.buffer.toString('utf8').replace(/\s+/g, ' ').trim().slice(0, 3500);
    return {
      extractedText: text,
      provider: 'plain-text-parser',
      configured: isGoogleVisionConfigured(),
      notes: 'Extracted plain-text summary directly for medical context.',
    };
  }

  const apiKey = process.env.GOOGLE_CLOUD_VISION_API_KEY?.trim();
  if (!apiKey) {
    return {
      extractedText: '',
      provider: 'not-configured',
      configured: false,
      notes:
        'Google Cloud Vision API key (GOOGLE_CLOUD_VISION_API_KEY) is not configured yet for image/PDF OCR.',
    };
  }

  if (params.mimeType === 'application/pdf') {
    return {
      extractedText: '',
      provider: 'not-configured',
      configured: true,
      notes:
        'Google Cloud Vision key is configured; synchronous Vision OCR applies directly to image scans (PNG, JPEG, WEBP).',
    };
  }

  try {
    const resp = await fetch(
      `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [
            {
              image: { content: params.buffer.toString('base64') },
              features: [{ type: 'DOCUMENT_TEXT_DETECTION' }],
            },
          ],
        }),
        signal: AbortSignal.timeout(9000),
      }
    );

    if (!resp.ok) {
      return {
        extractedText: '',
        provider: 'google-cloud-vision',
        configured: true,
        notes: `Google Cloud Vision returned HTTP ${resp.status}.`,
      };
    }

    const json = (await resp.json()) as {
      responses?: Array<{
        fullTextAnnotation?: { text?: string };
        error?: { message?: string };
      }>;
    };

    const first = json.responses?.[0];
    if (first?.error?.message) {
      return {
        extractedText: '',
        provider: 'google-cloud-vision',
        configured: true,
        notes: first.error.message,
      };
    }

    const text = (first?.fullTextAnnotation?.text || '').trim().slice(0, 3500);
    return {
      extractedText: text,
      provider: 'google-cloud-vision',
      configured: true,
      notes: text
        ? 'Extracted clinical text using Google Cloud Vision OCR.'
        : 'Google Cloud Vision processed the image but detected no readable text.',
    };
  } catch (err) {
    return {
      extractedText: '',
      provider: 'google-cloud-vision',
      configured: true,
      notes: err instanceof Error ? err.message : 'Unable to reach Google Cloud Vision API.',
    };
  }
}
