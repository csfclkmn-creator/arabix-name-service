"use client";

import Link from "next/link";

import { SearchForm } from "../components/search-form";
import { Price } from "../components/price";
import { Alert, Badge, SkeletonRows, Stat } from "../components/ui";
import { isConfigured } from "../lib/config";
import { formatDate } from "../lib/format";
import { useChainTime, useWiring } from "../lib/hooks";
import { usePrice } from "../lib/hooks";

export default function LandingPage() {
  const wiring = useWiring().wiring;
  const now = useChainTime().data?.timestamp ?? 0n;
  const price3 = usePrice("abc", 1);
  const price4 = usePrice("abcd", 1);
  const price5 = usePrice("abcde", 1);

  const examples = ["doctor.arabix", "shop.arabix", "medroute.arabix"];

  return (
    <div className="stack" style={{ gap: 48 }}>
      <section className="hero">
        <div className="hero-grid">
          <div className="stack" style={{ gap: 22 }}>
            <span className="eyebrow">Base Sepolia · مساحة أسماء .arabix</span>
            <h1>
              اسم واحد يختصر
              <br />
              كل عناوينك.
            </h1>
            <p className="lead">
              سجّل اسمًا مثل <span className="mono">doctor.arabix</span> مرة واحدة، ووجّهه إلى محفظتك وموقعك
              ومحتوى IPFS وسجلات النص. الملكية NFT على السلسلة، والتجديد السنوي بشروط معلنة في العقد نفسه.
            </p>
            <SearchForm />
            <div className="row small muted">
              <span>جرّب:</span>
              {examples.map((name) => (
                <Link key={name} className="mono" href={`/search?name=${name}`}>
                  {name}
                </Link>
              ))}
            </div>
            {isConfigured ? null : (
              <Alert tone="warning" title="هذا البناء غير موصول بعقود">
                لا توجد عناوين عقود في متغيّرات البيئة، لذلك القراءات معطّلة. شغّل سلسلة محلية بسكربت{" "}
                <span className="mono">scripts/dev-chain.mjs</span> لملء <span className="mono">.env.local</span>.
              </Alert>
            )}
          </div>

          <div className="card stack" style={{ gap: 18 }}>
            <div className="between">
              <h2 style={{ fontSize: "1.05rem" }}>شروط السلسلة الآن</h2>
              <Badge tone="success">قراءات مباشرة</Badge>
            </div>
            {wiring === null ? (
              <SkeletonRows rows={4} />
            ) : (
              <div className="grid-2" style={{ gap: 14 }}>
                <Stat label="سعر 3 أحرف / سنة" value={price3.data === undefined ? "—" : <Price wei={price3.data} />} />
                <Stat label="سعر 4 أحرف / سنة" value={price4.data === undefined ? "—" : <Price wei={price4.data} />} />
                <Stat label="سعر 5+ أحرف / سنة" value={price5.data === undefined ? "—" : <Price wei={price5.data} />} />
                <Stat label="فترة السماح" value={`${Number(wiring.gracePeriod) / 86400} يوم`} />
                <Stat label="أقل طول للاسم" value={`${wiring.minLabelLength.toString()} أحرف`} />
                <Stat
                  label="وقت السلسلة"
                  value={now === 0n ? "—" : formatDate(now)}
                  hint={now === 0n ? undefined : "block.timestamp"}
                />
              </div>
            )}
            <p className="tiny" style={{ color: "var(--muted-2)" }}>
              الأسعار تُقرأ من <span className="mono">ArabixRegistrar.priceOf</span>، وفترة السماح من{" "}
              <span className="mono">ArabixRegistry.gracePeriod</span>. لا يوجد سعر مكتوب داخل الواجهة.
            </p>
          </div>
        </div>
      </section>

      <section className="stack" style={{ gap: 20 }}>
        <h2>ما الذي يفعله الاسم؟</h2>
        <div className="grid-3">
          {[
            {
              icon: "◈",
              title: "عنوان محفظة",
              body: "سجل addr يوجّه الاسم إلى عنوان EVM، ويُقرأ من عقد الـ resolver فقط إذا كان الاسم نشطًا.",
            },
            {
              icon: "◇",
              title: "موقع على IPFS",
              body: "سجل contenthash من نوع IPFS. تذكّر أن الـ CID عنوان وليس وعدًا بالاستضافة: المحتوى يبقى ما دام مثبّتًا.",
            },
            {
              icon: "◎",
              title: "موقع تقليدي",
              body: "سجل نصي باسم url يُقرأ كما هو. الواجهة تعرضه، ولا تفتحه بدلًا منك.",
            },
            {
              icon: "▤",
              title: "سجلات نصية",
              body: "url وemail وavatar وdescription وغيرها، كلها مكتوبة على السلسلة ومربوطة بملكية الاسم.",
            },
            {
              icon: "▣",
              title: "metadata مخصّصة",
              body: "مفاتيح خاصة بتطبيقك. لا يمكن تعداد المفاتيح من العقد، فتُقرأ بمفتاح تحدده أنت.",
            },
            {
              icon: "◭",
              title: "ملكية NFT",
              body: "كل اسم ERC-721 قابل للنقل. نقل الـ NFT ينقل حق تعديل السجلات فورًا، ويسقط تفويضات البائع.",
            },
          ].map((feature) => (
            <article key={feature.title} className="card card-tight feature">
              <span className="feature-icon" aria-hidden="true">
                {feature.icon}
              </span>
              <h3>{feature.title}</h3>
              <p className="small muted">{feature.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="card stack" style={{ gap: 22 }}>
        <h2>كيف يعمل التسجيل؟</h2>
        <div className="grid-2" style={{ gap: 22 }}>
          {[
            ["ابحث عن الاسم", "الواجهة توحّد الاسم وتتحقق منه محليًا بنفس قواعد العقد، ثم تسأل السجل عن توفّره."],
            ["اقرأ السعر", "السعر يأتي من registrar.priceOf للاسم القياسي وعدد السنوات الذي تختاره."],
            ["اربط المحفظة ووافق", "المحفظة توقّع معاملة register بالقيمة المطلوبة. لا نطلب أبدًا كلمات الاسترداد أو المفاتيح."],
            ["تأكيد الملكية", "بعد وصول الإيصال نقرأ ownerOf من عقد الـ NFT: التأكيد من السلسلة، لا من الواجهة."],
          ].map(([title, body], index) => (
            <div className="step" key={title}>
              <span className="step-num">{index + 1}</span>
              <div>
                <h3 style={{ fontSize: "1rem" }}>{title}</h3>
                <p className="small muted">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card stack" style={{ gap: 14 }}>
        <div className="between">
          <h2>حدود معروفة</h2>
          <Badge tone="warning">معلنة صراحة</Badge>
        </div>
        <ul className="small muted" style={{ margin: 0, paddingInlineStart: 20, lineHeight: 2 }}>
          <li>الأسماء العربية غير مدعومة في هذا الإصدار من العقد: a-z و0-9 والشرطة الداخلية فقط، من 3 إلى 63 بايت.</li>
          <li>لا يوجد عقد سوق (marketplace) منفّذ أو منشور، فصفحة السوق تعرض الحالة بدل قوائم وهمية.</li>
          <li>لا يوجد نشر على شبكة عامة من هذا المستودع، ولا مفاتيح خاصة، ولا أموال حقيقية.</li>
          <li>السجل يُقرأ من أحداث العقود مباشرة، بدون indexer، لذلك يقتصر على نطاق الكتل المضبوط في البناء.</li>
        </ul>
      </section>
    </div>
  );
}
