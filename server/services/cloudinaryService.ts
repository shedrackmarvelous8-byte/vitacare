import crypto from 'node:crypto';

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim()
  );
}

function signCloudinaryParams(params: Record<string, string>, apiSecret: string): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
}

export async function uploadToCloudinary(params: {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  userId: string;
  docId: string;
}): Promise<
  | { ok: true; publicId: string; secureUrl: string }
  | { ok: false; configured: boolean; error: string }
> {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();

  if (!cloudName || !apiKey || !apiSecret) {
    return {
      ok: false,
      configured: false,
      error:
        'Cloudinary credentials are not configured yet (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
    };
  }

  const timestamp = String(Math.floor(Date.now() / 1000));
  const folder = `vitecare_private/${params.userId}`;
  const publicId = params.docId;
  const signable = {
    folder,
    public_id: publicId,
    timestamp,
    type: 'authenticated',
  };
  const signature = signCloudinaryParams(signable, apiSecret);

  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
  form.append('file', blob, params.filename);
  form.append('api_key', apiKey);
  form.append('timestamp', timestamp);
  form.append('folder', folder);
  form.append('public_id', publicId);
  form.append('type', 'authenticated');
  form.append('signature', signature);

  try {
    const resp = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/auto/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(12000),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      public_id?: string;
      secure_url?: string;
      error?: { message?: string };
    };

    if (!resp.ok || !data.public_id || !data.secure_url) {
      return {
        ok: false,
        configured: true,
        error: data.error?.message || `Cloudinary upload failed (HTTP ${resp.status}).`,
      };
    }

    return {
      ok: true,
      publicId: data.public_id,
      secureUrl: data.secure_url,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Unable to upload to Cloudinary.',
    };
  }
}

export async function deleteFromCloudinary(publicId: string): Promise<void> {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloudName || !apiKey || !apiSecret || !publicId) return;

  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = signCloudinaryParams({ public_id: publicId, timestamp, type: 'authenticated' }, apiSecret);

  const form = new FormData();
  form.append('public_id', publicId);
  form.append('type', 'authenticated');
  form.append('api_key', apiKey);
  form.append('timestamp', timestamp);
  form.append('signature', signature);

  try {
    await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    // Non-fatal cleanup
  }
}
