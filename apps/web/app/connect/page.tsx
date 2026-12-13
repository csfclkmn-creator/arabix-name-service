"use client";

import { Alert, PageHeader, Stat } from "../../components/ui";
import { ChainNotice, ConnectPanel, useWallet } from "../../components/wallet";
import { activeChain } from "../../lib/chains";
import { deployment, rpcUrl } from "../../lib/config";
import { formatEth } from "../../lib/format";
import { useNativeBalance } from "../../lib/hooks";

export default function ConnectPage() {
  const { address, isConnected, connector } = useWallet();
  const balance = useNativeBalance(address);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="المحفظة"
        title="ربط المحفظة"
        description="الربط يفتح فقط عنوانك العام وتوقيع المعاملات. التطبيق لا يطلب كلمات الاسترداد ولا المفاتيح الخاصة، ولا يوقّع أي شيء بدون ضغطك."
      />

      <div className="grid-2">
        <div className="card stack">
          <h2 style={{ fontSize: "1.05rem" }}>الاتصال</h2>
          <ConnectPanel />
          <ChainNotice />
        </div>

        <div className="card stack">
          <h2 style={{ fontSize: "1.05rem" }}>حالة الاتصال</h2>
          <dl className="kv">
            <dt>الحالة</dt>
            <dd>{isConnected ? "مربوطة" : "غير مربوطة"}</dd>
            <dt>العنوان</dt>
            <dd className="mono">{address ?? "—"}</dd>
            <dt>الموصّل</dt>
            <dd>{connector?.name ?? "—"}</dd>
            <dt>الرصيد</dt>
            <dd>{balance.data === undefined ? "—" : `${formatEth(balance.data, 5)} ETH`}</dd>
            <dt>الشبكة</dt>
            <dd>
              {activeChain.name} ({activeChain.id})
            </dd>
            <dt>RPC</dt>
            <dd className="mono">{rpcUrl}</dd>
            <dt>السجل</dt>
            <dd className="mono">{deployment?.registry ?? "غير مضبوط"}</dd>
            <dt>المسجّل</dt>
            <dd className="mono">{deployment?.registrar ?? "غير مضبوط"}</dd>
          </dl>
          <Stat
            label="نطاق مسح السجل"
            value={`من الكتلة ${deployment?.fromBlock.toString() ?? "0"}`}
            hint="اضبطه عبر NEXT_PUBLIC_DEPLOY_BLOCK"
          />
        </div>
      </div>

      <Alert tone="info" title="لماذا محفظة المتصفح فقط؟">
        الموصّلات المعروضة هي محافظ EIP-1193 المثبّتة في المتصفح. موصّل WalletConnect يحتاج معرّف مشروع (projectId)
        يُدار خارج هذا المستودع، ولم يُضَف عمدًا حتى لا يُشحن مفتاح في حزمة الواجهة.
      </Alert>
    </div>
  );
}
