/**
 * Envío de mails por la API de Resend (HTTPS). El plan gratis de Render bloquea SMTP.
 * Configuración: RESEND_API_KEY y MAIL_REMITENTE. Ver docs/mail.md.
 */

export interface Mail {
  para: string;
  asunto: string;
  texto: string;
  responderA?: string[];
  adjuntos?: { nombre: string; contenido: Uint8Array }[];
  /** Si se repite dentro de las 24 h, Resend no lo manda de nuevo. */
  claveIdempotencia?: string;
}

export type EnviarMail = (mail: Mail) => Promise<void>;

/** null si falta configurar: en ese caso no se manda nada. */
export function enviadorDeMail(env: NodeJS.ProcessEnv = process.env): EnviarMail | null {
  const clave = env.RESEND_API_KEY?.trim();
  const remitente = env.MAIL_REMITENTE?.trim();
  if (!clave || !remitente) return null;
  return async (m) => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${clave}`,
        'Content-Type': 'application/json',
        ...(m.claveIdempotencia ? { 'Idempotency-Key': m.claveIdempotencia } : {}),
      },
      body: JSON.stringify({
        from: remitente,
        to: [m.para],
        subject: m.asunto,
        text: m.texto,
        reply_to: m.responderA,
        attachments: m.adjuntos?.map((a) => ({ filename: a.nombre, content: Buffer.from(a.contenido).toString('base64') })),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Resend respondió ${res.status}: ${(await res.text()).slice(0, 300)}`);
  };
}
