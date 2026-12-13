"use client";

import Link from "next/link";

import { Alert, Badge, PageHeader, SkeletonRows } from "../../components/ui";
import { RequireWallet, useWallet } from "../../components/wallet";
import { formatDate } from "../../lib/format";
import { useMyDomains } from "../../lib/hooks";

/**
 * The marketplace page reports the actual state: the repository ships an interface for a
 * first-party marketplace, and nothing implements or deploys it. So there are no listings to
 * show, and the page does not invent any. What does work is the ERC-721 transfer, which is the
 * real mechanism a name changes hands with today.
 */
export default function MarketplacePage() {
  const { address } = useWallet();
  const query = useMyDomains(address);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="السوق"
        title="السوق"
        description="عرض الأسماء للبيع يحتاج عقد سوق. هذا المستودع يعرّف الواجهة فقط، ولا ينفّذها ولا ينشرها."
      />

      <div className="grid-2">
        <div className="card stack">
          <div className="between">
            <h2 style={{ fontSize: "1.1rem" }}>حالة عقد السوق</h2>
            <Badge tone="warning">غير منفّذ</Badge>
          </div>
          <dl className="kv">
            <dt>الواجهة</dt>
            <dd className="mono">contracts/src/interfaces/IArabixMarketplace.sol</dd>
            <dt>التنفيذ</dt>
            <dd>لا يوجد عقد marketplace في <span className="mono">contracts/src</span>.</dd>
            <dt>النشر</dt>
            <dd>لا يوجد عنوان منشور، ولا متغيّر بيئة له.</dd>
            <dt>القوائم</dt>
            <dd>لا تُعرض أي قوائم، لأنه لا يوجد مصدر حقيقي لها.</dd>
          </dl>
          <Alert tone="info" title="ما الذي يعمل الآن بدلًا من ذلك؟">
            الأسماء هي رموز ERC-721 عادية، فيمكن نقل الملكية مباشرة من صفحة الاسم عبر{" "}
            <span className="mono">safeTransferFrom</span>. أي سوق ERC-721 خارجي يمكنه التعامل معها دون تغيير في
            السجل.
          </Alert>
        </div>

        <div className="card stack">
          <h2 style={{ fontSize: "1.1rem" }}>أسماء قابلة للنقل الآن</h2>
          <RequireWallet>
            {query.isPending ? (
              <SkeletonRows rows={3} />
            ) : query.isError ? (
              <Alert tone="danger" title="تعذّرت قراءة أسماء المحفظة">
                <span className="mono">{query.error instanceof Error ? query.error.message : String(query.error)}</span>
              </Alert>
            ) : (query.data?.domains.length ?? 0) === 0 ? (
              <p className="small muted">
                لا توجد أسماء في هذه المحفظة، فلا شيء لتحويله. ابحث عن اسم وسجّله أولًا.
              </p>
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {query.data?.domains.map((domain) => (
                  <div key={domain.tokenId.toString()} className="between">
                    <div>
                      <span className="domain-name">{domain.name}</span>
                      <span className="tiny muted" style={{ display: "block" }}>
                        ينتهي {formatDate(domain.expiry)}
                      </span>
                    </div>
                    <Link className="btn btn-sm" href={`/domain?name=${encodeURIComponent(domain.name)}#transfer`}>
                      نقل الملكية
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </RequireWallet>
        </div>
      </div>

      <Alert tone="warning" title="قبل نقل أي اسم">
        نقل الـ NFT ينقل حق تعديل السجلات فورًا، ويسقط تفويضات البائع على هذا الاسم. لا يوجد في العقد ضمان أو
        وسيط: من يملك الـ NFT يملك الاسم. لا ترسل اسمًا مقابل وعد دفع خارج السلسلة.
      </Alert>
    </div>
  );
}
