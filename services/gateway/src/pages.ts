/**
 * The gateway's own pages: errors, notices, the landing page and the forwarding page.
 *
 * These are the only pages the gateway itself authors, and they are deliberately plain: no
 * script, no font download, no image, no analytics, no cookie. The CSP on them is
 * `default-src 'none'` with inline styles only, so a page cannot become a channel even if a
 * future edit interpolates something it should not.
 *
 * Every value that reaches the HTML goes through `escapeHtml`. The only inputs are a label the
 * gateway already validated against the protocol's own rules and dates it formatted itself, so
 * there is nothing to escape in practice; the escaping is there so a later change that widens
 * the inputs cannot turn this file into an injection point.
 *
 * Arabic first, with an English line under each Arabic one, because the gateway is a public
 * front door and a visitor may arrive from either language.
 */

export interface PageFacts {
  readonly label?: string;
  readonly expiry?: string;
  readonly graceEndsAt?: string;
  readonly inGrace?: boolean;
  readonly host?: string;
  readonly detail?: string;
  readonly renewUrl?: string;
  readonly baseDomain?: string;
}

export interface PageInput {
  readonly status: number;
  readonly kind: PageKind;
  readonly facts?: PageFacts;
}

export type PageKind =
  | "invalid-label"
  | "wrong-host"
  | "unknown-subdomain"
  | "reserved"
  | "unknown-name"
  | "expired"
  | "no-content"
  | "unsafe-target"
  | "unsupported-content"
  | "content-unavailable"
  | "chain-unavailable"
  | "not-configured"
  | "rate-limited"
  | "method-not-allowed"
  | "bad-path"
  | "not-found"
  | "internal";

interface Copy {
  readonly titleAr: string;
  readonly titleEn: string;
  readonly messageAr: string;
  readonly messageEn: string;
}

const COPY: Readonly<Record<PageKind, Copy>> = {
  "invalid-label": {
    titleAr: "اسم غير صالح",
    titleEn: "That is not a valid name",
    messageAr: "اسم النطاق في العنوان لا يطابق قواعد التسجيل: حروف لاتينية صغيرة وأرقام وشُرَط داخلية، من ٣ إلى ٦٣ حرفًا.",
    messageEn: "The name in the address does not match the registration rules: lowercase a-z, digits and internal hyphens, 3 to 63 characters.",
  },
  "wrong-host": {
    titleAr: "عنوان غير معروف",
    titleEn: "This host is not served here",
    messageAr: "هذه البوابة تخدم أسماء .arabix تحت نطاق واحد فقط. العنوان الذي طلبته لا يتبعه، لذلك لم يُخدَم أي محتوى.",
    messageEn: "This gateway serves .arabix names under one domain only. The host you requested is not under it, so nothing was served.",
  },
  "unknown-subdomain": {
    titleAr: "النطاقات الفرعية غير مدعومة",
    titleEn: "Subdomains are not supported",
    messageAr: "الإصدار الحالي من بروتوكول Arabix يدعم اسمًا واحدًا لكل نطاق. لا يمكن خدمة نطاق فرعي لاسم.",
    messageEn: "This version of the Arabix protocol supports one label per name. A subdomain of a name cannot be served.",
  },
  reserved: {
    titleAr: "اسم محجوز للبنية التحتية",
    titleEn: "Reserved for infrastructure",
    messageAr: "هذا الاسم محجوز لعناوين تشغيل البوابة نفسها، ولا يُخدَم منه محتوى مستخدمين.",
    messageEn: "This label is reserved for the gateway's own infrastructure hosts, so no user content is served from it.",
  },
  "unknown-name": {
    titleAr: "الاسم غير مسجّل",
    titleEn: "This name is not registered",
    messageAr: "لا يوجد سجل لهذا الاسم على السلسلة. يمكن تسجيله من تطبيق Arabix إذا كان متاحًا.",
    messageEn: "There is no record for this name on chain. It can be registered from the Arabix app if it is available.",
  },
  expired: {
    titleAr: "انتهت صلاحية الاسم",
    titleEn: "This name has expired",
    messageAr: "توقّف عرض المحتوى عند تاريخ الانتهاء. يمكن للمالك تجديد الاسم، وبعد انتهاء فترة السماح يصبح متاحًا للتسجيل من جديد.",
    messageEn: "Content stopped being served at the expiry date. The owner can still renew; after the grace period the name becomes available again.",
  },
  "no-content": {
    titleAr: "لا يوجد موقع لهذا الاسم",
    titleEn: "This name has no website",
    messageAr: "الاسم مسجّل ويسري، لكنه لا يشير إلى محتوى IPFS ولا إلى رابط موقع. لا شيء لعرضه هنا.",
    messageEn: "The name is registered and live, but it points at neither IPFS content nor a website URL. There is nothing to show.",
  },
  "unsafe-target": {
    titleAr: "الرابط المسجّل مرفوض",
    titleEn: "The recorded website link was refused",
    messageAr: "سجل الرابط لهذا الاسم لا يجتاز فحص الأمان في البوابة، لذلك لم يتم التحويل إليه. البوابة لا تحوّل إلا إلى روابط https عامة.",
    messageEn: "The name's website record did not pass the gateway's safety check, so it was not forwarded. The gateway forwards only to public https URLs.",
  },
  "unsupported-content": {
    titleAr: "نوع المحتوى غير مدعوم",
    titleEn: "This content type is not served",
    messageAr: "سجل المحتوى لهذا الاسم يستخدم ترميزًا لا تخدمه هذه البوابة. حاليًا تُخدَم مواقع IPFS فقط.",
    messageEn: "The name's content hash uses a codec this gateway does not serve. Only IPFS websites are served today.",
  },
  "content-unavailable": {
    titleAr: "المحتوى غير متاح الآن",
    titleEn: "The content is not available right now",
    messageAr: "الاسم سليم، لكن لم يتمكن أي من بوابات IPFS المهيّأة من إرجاع المحتوى. المحتوى المعنون بالمحتوى يبقى متاحًا فقط ما دام أحدهم يحتفظ به.",
    messageEn: "The name is fine, but none of the configured IPFS gateways returned the content. Content-addressed data is only reachable while someone keeps it.",
  },
  "chain-unavailable": {
    titleAr: "تعذّر قراءة السلسلة",
    titleEn: "The chain could not be read",
    messageAr: "لم تتمكن البوابة من قراءة حالة الاسم من العقد. لا تُخدَم أسماء من ذاكرة قديمة، لذلك لا يوجد محتوى الآن.",
    messageEn: "The gateway could not read this name's state from the contracts. It never serves a name from a stale cache, so there is nothing to show.",
  },
  "not-configured": {
    titleAr: "البوابة بلا مصدر محتوى",
    titleEn: "No content source is configured",
    messageAr: "هذه البوابة تعمل بدون بوابة IPFS مهيّأة، لذلك تستطيع حلّ الأسماء والتحويل إلى المواقع لكنها لا تعرض محتوى IPFS.",
    messageEn: "This gateway is running without an IPFS gateway configured. It can resolve names and forward to websites, but it cannot serve IPFS content.",
  },
  "rate-limited": {
    titleAr: "طلبات كثيرة جدًا",
    titleEn: "Too many requests",
    messageAr: "تم تقييد الطلبات من هذا العنوان مؤقتًا. انتظر قليلًا ثم أعد المحاولة.",
    messageEn: "Requests from this address are temporarily limited. Wait a moment and try again.",
  },
  "method-not-allowed": {
    titleAr: "طريقة غير مسموحة",
    titleEn: "Method not allowed",
    messageAr: "البوابة تقرأ فقط: لا تقبل إرسال نماذج أو كتابة بيانات.",
    messageEn: "The gateway only reads. It accepts no form submissions and stores nothing.",
  },
  "bad-path": {
    titleAr: "مسار غير صالح",
    titleEn: "Invalid path",
    messageAr: "المسار المطلوب لا يمكن تمريره إلى مصدر المحتوى. لا تُمرَّر مسارات تحتوي على رجوع أو فواصل مُرمّزة.",
    messageEn: "The requested path cannot be passed to the content source. Paths with traversal or encoded separators are never forwarded.",
  },
  "not-found": {
    titleAr: "الصفحة غير موجودة",
    titleEn: "Page not found",
    messageAr: "هذا العنوان جزء من البوابة لا يعرض شيئًا. لعرض اسم، افتح نطاقه الفرعي أو استخدم المسار /n/.",
    messageEn: "This address is part of the gateway and shows nothing. To open a name, use its subdomain or the /n/ path.",
  },
  internal: {
    titleAr: "خطأ في البوابة",
    titleEn: "Gateway error",
    messageAr: "حدث خطأ غير متوقع أثناء معالجة الطلب. لم يُخدَم أي محتوى.",
    messageEn: "Something unexpected failed while handling the request. No content was served.",
  },
};

const STYLE = `
:root {
  color-scheme: dark;
  --bg: #070d18;
  --bg-2: #0b1524;
  --panel: #0e1a2b;
  --line: #1d2f47;
  --text: #e8eef8;
  --muted: #93a6c0;
  --emerald: #34d399;
  --emerald-dim: #10b981;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: clamp(20px, 6vw, 64px) clamp(16px, 5vw, 40px);
  background:
    radial-gradient(1200px 600px at 85% -10%, rgba(16, 185, 129, 0.14), transparent 60%),
    radial-gradient(900px 500px at 0% 110%, rgba(52, 211, 153, 0.08), transparent 55%),
    linear-gradient(180deg, var(--bg-2), var(--bg));
  color: var(--text);
  font-family: "IBM Plex Sans Arabic", "Noto Sans Arabic", "Segoe UI", Tahoma, system-ui, sans-serif;
  font-size: 16px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}
main {
  width: 100%;
  max-width: 680px;
  background: linear-gradient(180deg, rgba(14, 26, 43, 0.96), rgba(11, 21, 36, 0.96));
  border: 1px solid var(--line);
  border-radius: 22px;
  padding: clamp(24px, 5vw, 44px);
  box-shadow: 0 30px 80px -40px rgba(0, 0, 0, 0.9), inset 0 1px 0 rgba(255, 255, 255, 0.04);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--muted);
  margin-bottom: clamp(20px, 4vw, 32px);
}
.brand .mark {
  width: 9px; height: 9px; border-radius: 3px;
  background: var(--emerald);
  box-shadow: 0 0 0 4px rgba(52, 211, 153, 0.16);
}
.brand .sep { color: #2b405c; }
.status {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: var(--emerald);
  background: rgba(16, 185, 129, 0.1);
  border: 1px solid rgba(16, 185, 129, 0.28);
  border-radius: 999px;
  padding: 3px 12px;
  margin: 0 0 18px;
}
h1 {
  font-size: clamp(24px, 4.6vw, 34px);
  line-height: 1.25;
  margin: 0 0 6px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.en-title {
  margin: 0 0 22px;
  color: var(--muted);
  font-size: clamp(14px, 2.6vw, 16px);
  font-family: ui-sans-serif, system-ui, sans-serif;
}
p.ar {
  margin: 0 0 10px;
  font-size: clamp(15px, 2.8vw, 17px);
  color: #cfdcee;
}
p.en {
  margin: 0 0 22px;
  font-size: 14px;
  line-height: 1.65;
  color: var(--muted);
  font-family: ui-sans-serif, system-ui, sans-serif;
}
.facts {
  margin: 0 0 22px;
  border-top: 1px solid var(--line);
  padding-top: 18px;
  display: grid;
  gap: 10px;
}
.facts div {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  align-items: baseline;
  justify-content: space-between;
}
.facts dt {
  color: var(--muted);
  font-size: 13px;
  margin: 0;
}
.facts dd {
  margin: 0;
  font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  color: #d7e3f4;
  direction: ltr;
  word-break: break-all;
  text-align: left;
}
.actions { display: flex; flex-wrap: wrap; gap: 12px; margin: 0 0 20px; }
a.button {
  display: inline-block;
  padding: 11px 20px;
  border-radius: 12px;
  background: var(--emerald-dim);
  color: #04140e;
  font-weight: 600;
  font-size: 14px;
  text-decoration: none;
  border: 1px solid rgba(52, 211, 153, 0.5);
}
a.button.secondary {
  background: transparent;
  color: var(--emerald);
  border-color: var(--line);
}
footer {
  margin: 0;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  color: #6f829c;
  font-size: 12px;
  line-height: 1.6;
  font-family: ui-sans-serif, system-ui, sans-serif;
}
footer code {
  font-family: "IBM Plex Mono", ui-monospace, monospace;
  color: #93a6c0;
  direction: ltr;
  unicode-bidi: embed;
}
@media (max-width: 480px) {
  main { border-radius: 18px; }
  .facts div { flex-direction: column; gap: 2px; }
  .facts dd { text-align: right; }
}
`;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

function brand(): string {
  return `<div class="brand"><span class="mark"></span>Arabix<span class="sep">/</span>بوابة الويب<span class="sep">/</span><span dir="ltr">gateway</span></div>`;
}

function facts(facts: PageFacts): string {
  const rows: string[] = [];
  if (facts.label !== undefined) {
    rows.push(`<div><dt>الاسم · name</dt><dd>${escapeHtml(facts.label)}.arabix</dd></div>`);
  }
  if (facts.expiry !== undefined) {
    rows.push(`<div><dt>انتهت في · expired on</dt><dd>${escapeHtml(facts.expiry)}</dd></div>`);
  }
  if (facts.graceEndsAt !== undefined) {
    rows.push(`<div><dt>نهاية فترة السماح · grace ends</dt><dd>${escapeHtml(facts.graceEndsAt)}</dd></div>`);
  }
  if (facts.host !== undefined) {
    rows.push(`<div><dt>المضيف المطلوب · requested host</dt><dd>${escapeHtml(facts.host)}</dd></div>`);
  }
  if (facts.detail !== undefined) {
    rows.push(`<div><dt>التفصيل · detail</dt><dd>${escapeHtml(facts.detail)}</dd></div>`);
  }
  return rows.length === 0 ? "" : `<dl class="facts">${rows.join("")}</dl>`;
}

export function renderPage(input: PageInput): string {
  const copy = COPY[input.kind];
  const pageFacts = input.facts ?? {};

  const actions: string[] = [];
  if (input.kind === "expired" && pageFacts.renewUrl !== undefined) {
    actions.push(
      `<a class="button" href="${escapeHtml(pageFacts.renewUrl)}" rel="noopener noreferrer">تجديد الاسم · renew</a>`,
    );
  }

  const body = `${brand()}
<p class="status"><span dir="ltr">HTTP ${input.status}</span><span aria-hidden="true">·</span><span dir="ltr">${escapeHtml(input.kind)}</span></p>
<h1>${escapeHtml(copy.titleAr)}</h1>
<p class="en-title" dir="ltr">${escapeHtml(copy.titleEn)}</p>
<p class="ar">${escapeHtml(copy.messageAr)}</p>
<p class="en" dir="ltr">${escapeHtml(copy.messageEn)}</p>
${facts(pageFacts)}
${actions.length === 0 ? "" : `<div class="actions">${actions.join("")}</div>`}
<footer dir="ltr">Served by the Arabix resolution gateway. <code>.arabix</code> is not an ICANN top-level domain and is not part of public DNS. No cookies, no scripts, no tracking on this page.</footer>`;

  return shell(`${input.status} · ${copy.titleEn} · Arabix`, body);
}

export function renderLanding(baseDomain: string, appUrl: string | null): string {
  const example = `doctor.${baseDomain}`;
  const actions =
    appUrl === null
      ? ""
      : `<div class="actions"><a class="button" href="${escapeHtml(appUrl)}" rel="noopener noreferrer">تطبيق Arabix · open the app</a></div>`;

  const body = `${brand()}
<p class="status"><span dir="ltr">HTTP 200</span><span aria-hidden="true">·</span><span dir="ltr">gateway</span></p>
<h1>بوابة Arabix للويب</h1>
<p class="en-title" dir="ltr">Arabix Web2 resolution gateway</p>
<p class="ar">هذه البوابة تجعل أسماء <code dir="ltr">.arabix</code> قابلة للفتح في متصفح عادي، تحت نطاق واحد نملكه: كل اسم يُخدَم على نطاقه الفرعي.</p>
<p class="en" dir="ltr">This gateway makes <code>.arabix</code> names open in an ordinary browser, under one conventional domain: each name is served on its own subdomain.</p>
${facts({ detail: example })}
<p class="ar">لا تسجّل البوابة أي كوكيز ولا تشغّل أي سكربت من عندها، وتقرأ حالة الاسم من العقود في كل مرة قبل أن تخدم محتواه.</p>
<p class="en" dir="ltr">The gateway sets no cookies and runs no script of its own, and reads each name's state from the contracts before serving its content.</p>
${actions}
<footer dir="ltr">Served by the Arabix resolution gateway. <code>.arabix</code> is not an ICANN top-level domain and is not part of public DNS.</footer>`;

  return shell("Arabix gateway", body);
}

export function renderRedirect(target: string, label: string): string {
  const body = `${brand()}
<p class="status"><span dir="ltr">HTTP 302</span><span aria-hidden="true">·</span><span dir="ltr">forward</span></p>
<h1>جارٍ التحويل إلى موقع الاسم</h1>
<p class="en-title" dir="ltr">Forwarding to the name's own website</p>
<p class="ar">الاسم <code dir="ltr">${escapeHtml(label)}.arabix</code> يسجّل رابط موقع على السلسلة. البوابة تحوّل المتصفح إليه بدل عرض محتواه، فلا يُخدَم محتوى المستخدم من نطاق البوابة.</p>
<p class="en" dir="ltr">The name records a website URL on chain. The gateway forwards the browser to it instead of proxying it, so user content is never served from the gateway's domain.</p>
${facts({ label, detail: target })}
<div class="actions"><a class="button" href="${escapeHtml(target)}" rel="noopener noreferrer">متابعة · continue</a></div>
<footer dir="ltr">If the redirect does not happen automatically, use the link above. The destination is chosen by the name's owner and validated by the gateway.</footer>`;

  return shell("Forwarding · Arabix", body);
}
