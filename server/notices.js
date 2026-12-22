// Customer e-mails through the Resend HTTP API (no package). The key is read from RESEND_API_KEY only,
// at the moment of sending, and is never logged, returned or stored. One send() is one mail to one address
// (a notice the admin sends, an automatic mail from ./autoMail.js, or the test mail to the shop itself).
// Neither the key, the mail text nor the address ever goes into an error, a log line or the order's notice record.
export const FROM = "NOVO MARKET <orders@novomarket.us>";
export const REPLY_TO = "novomarketus@gmail.com";
export const TEST_MAIL_TO = "novomarketus@gmail.com";
export const MAX_BODY = 2000;
const API = "https://api.resend.com/emails";
const TIMEOUT_MS = 10000;

const oneLine = s => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 60);

// The subject is the server's: kind and the customer's language decide it, the admin cannot change it.
export const noticeSubject = (kind, lang, orderNum) => {
  const id = oneLine(orderNum);
  if (lang === "en") return kind === "pay" ? `[NOVO MARKET] Payment reminder for order ${id}` : `[NOVO MARKET] Shipping update for order ${id}`;
  return kind === "pay" ? `[NOVO MARKET] 주문 ${id} 입금 안내` : `[NOVO MARKET] 주문 ${id} 발송 안내`;
};

// The admin's edited text: a non-empty string, at most MAX_BODY characters. Returns the trimmed text or null.
export const cleanBody = raw => {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\r\n/g, "\n").trim();
  return t && t.length <= MAX_BODY ? t : null;
};

export const validEmail = e => typeof e === "string" && e.length <= 120 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

// getKey() is called per send so a key added in the project settings is used without a restart.
export const createMailer = ({ getKey, fetchImpl }) => ({
  ready: () => typeof getKey() === "string" && getKey().trim() !== "",
  // -> { ok: true } | { ok: false, code: "email_not_configured" | "email_failed", detail? }
  // attachments: [{ filename, content }] with base64 content, as Resend takes them.
  send: async ({ to, subject, text, attachments, timeoutMs = TIMEOUT_MS }) => {
    const key = getKey();
    if (typeof key !== "string" || !key.trim()) return { ok: false, code: "email_not_configured" };
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(API, {
        method: "POST",
        headers: { authorization: `Bearer ${key.trim()}`, "content-type": "application/json" },
        body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY_TO, subject, text, ...(attachments ? { attachments } : {}) }),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      if (!res || !res.ok) return { ok: false, code: "email_failed", detail: { status: res ? res.status : 0 } };
      return { ok: true };
    } catch {
      return { ok: false, code: "email_failed", detail: { status: 0 } };
    } finally {
      if (timer) clearTimeout(timer);
    }
  },
});

// The production mailer: the real key from the environment, the global fetch.
// Never with the emulators: a local run or test must not mail anyone, even with a key in the shell.
export const defaultMailer = createMailer({ getKey: () => (process.env.FIRESTORE_EMULATOR_HOST ? undefined : process.env.RESEND_API_KEY), fetchImpl: (...a) => fetch(...a) });

export const testMailText = at => `This is a test mail from the NOVO MARKET admin page.\nSent at ${new Date(at).toISOString()}.\nIf you can read this, customer notices will be delivered.`;
