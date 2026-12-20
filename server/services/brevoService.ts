export interface BrevoSendResult {
  sent: boolean;
  configured: boolean;
  messageId?: string;
  error?: string;
}

export function isBrevoConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY?.trim() && process.env.BREVO_SENDER_EMAIL?.trim());
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendBrevoEmail(params: {
  toEmail: string;
  toName?: string;
  subject: string;
  textContent: string;
  htmlContent?: string;
}): Promise<BrevoSendResult> {
  const apiKey = process.env.BREVO_API_KEY?.trim();
  const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim();
  const senderName = process.env.BREVO_SENDER_NAME?.trim() || 'Vitecare Health';

  if (!apiKey || !senderEmail) {
    return {
      sent: false,
      configured: false,
      error: 'Brevo email service is not configured (missing BREVO_API_KEY or BREVO_SENDER_EMAIL).',
    };
  }

  try {
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: params.toEmail, name: params.toName || params.toEmail }],
        subject: params.subject,
        textContent: params.textContent,
        htmlContent: params.htmlContent || `<p>${escapeHtml(params.textContent)}</p>`,
      }),
      signal: AbortSignal.timeout(7000),
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      return {
        sent: false,
        configured: true,
        error: `Brevo returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
      };
    }

    const data = (await resp.json().catch(() => ({}))) as { messageId?: string };
    return {
      sent: true,
      configured: true,
      messageId: data.messageId,
    };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Unable to send email via Brevo.',
    };
  }
}

export async function sendVerificationCodeEmail(params: {
  toEmail: string;
  toName: string;
  code: string;
  expiresInMinutes: number;
}): Promise<BrevoSendResult> {
  const safeName = escapeHtml(params.toName);
  const safeCode = escapeHtml(params.code);
  const textContent = [
    `Hello ${params.toName},`,
    '',
    'Welcome to Vitecare!',
    '',
    'Use the verification code below to activate your account:',
    '',
    params.code,
    '',
    `This code expires in ${params.expiresInMinutes} minutes and can only be used once.`,
    '',
    'If you did not request this account, you can ignore this email.',
  ].join('\n');

  const htmlContent = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 520px; margin: 0 auto; background: #FFF9F6; border: 1px solid #EFE1DA; border-radius: 16px; padding: 28px; color: #2A1F1D;">
      <p style="margin: 0 0 12px; font-size: 18px; font-weight: 700; color: #C44736;">Vitecare</p>
      <h1 style="margin: 0 0 12px; font-size: 20px; font-weight: 700;">Verify your Vitecare account</h1>
      <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.5; color: #4A3A36;">Hello ${safeName}, welcome to Vitecare! Use the 6-digit verification code below to activate your account:</p>
      <div style="background: #FCE9D9; border: 1px solid #EED3BC; border-radius: 12px; padding: 16px; text-align: center; margin: 18px 0;">
        <span style="font-size: 32px; font-weight: 700; letter-spacing: 8px; color: #2A1F1D; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">${safeCode}</span>
      </div>
      <p style="margin: 0 0 10px; font-size: 14px; color: #5C4B47;">This code expires in ${params.expiresInMinutes} minutes and can only be used once.</p>
      <p style="margin: 0; font-size: 13px; color: #7D6B67;">If you did not request this account, you can safely ignore this email.</p>
    </div>
  `.trim();

  return sendBrevoEmail({
    toEmail: params.toEmail,
    toName: params.toName,
    subject: 'Verify your Vitecare account',
    textContent,
    htmlContent,
  });
}
