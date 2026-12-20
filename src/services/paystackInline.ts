/**
 * Loader for Paystack Inline JS v2 popup checkout (`resumeTransaction`).
 * Never fakes checkout success or hardcodes keys: requires a real accessCode
 * returned by the authenticated Vitecare backend from Paystack's API.
 */

interface PaystackTransactionCallbackPayload {
  reference?: string;
  trxref?: string;
  status?: string;
}

interface PaystackInlineInstance {
  resumeTransaction: (
    accessCode: string,
    callbacks?: {
      onSuccess?: (transaction: PaystackTransactionCallbackPayload) => void;
      onCancel?: () => void;
      onError?: (error: { message?: string }) => void;
    }
  ) => void;
}

type PaystackPopConstructor = new () => PaystackInlineInstance;

declare global {
  interface Window {
    PaystackPop?: PaystackPopConstructor;
  }
}

const PAYSTACK_INLINE_SRC = 'https://js.paystack.co/v2/inline.js';
let scriptPromise: Promise<boolean> | null = null;

function loadPaystackInlineScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (typeof window.PaystackPop === 'function') return Promise.resolve(true);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${PAYSTACK_INLINE_SRC}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(typeof window.PaystackPop === 'function'), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = PAYSTACK_INLINE_SRC;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => resolve(typeof window.PaystackPop === 'function');
    script.onerror = () => {
      scriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export async function openPaystackInlineCheckout(params: {
  accessCode: string;
  reference: string;
  onSuccess: (reference: string) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}): Promise<{ opened: true } | { opened: false; reason: string }> {
  if (!params.accessCode.trim()) {
    return { opened: false, reason: 'Paystack access code was not returned by the server.' };
  }

  const loaded = await loadPaystackInlineScript();
  if (!loaded || typeof window.PaystackPop !== 'function') {
    return {
      opened: false,
      reason: 'Paystack inline popup script could not load in this browser window.',
    };
  }

  try {
    const popup = new window.PaystackPop();
    popup.resumeTransaction(params.accessCode, {
      onSuccess: (tx) => {
        const ref = tx?.reference || tx?.trxref || params.reference;
        params.onSuccess(ref);
      },
      onCancel: () => {
        params.onCancel();
      },
      onError: (err) => {
        params.onError(err?.message || 'Paystack checkout reported an error.');
      },
    });
    return { opened: true };
  } catch (err) {
    return {
      opened: false,
      reason: err instanceof Error ? err.message : 'Unable to open Paystack inline checkout.',
    };
  }
}
