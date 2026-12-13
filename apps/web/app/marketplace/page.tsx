"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { parseUnits, zeroAddress } from "viem";

import { TxStatus } from "../../components/tx-status";
import { TokenPrice } from "../../components/token-price";
import { Alert, Badge, PageHeader, SkeletonRows, Stat } from "../../components/ui";
import { RequireWallet, useWallet } from "../../components/wallet";
import { erc20Abi, marketplaceAbi, nftAbi } from "../../lib/abi";
import { deployment } from "../../lib/config";
import { formatBps, formatDate, formatToken, shortAddress } from "../../lib/format";
import {
  parseInput,
  useChainTime,
  useListingHistory,
  useListings,
  useMarketplaceFee,
  useMyDomains,
  useRecentSales,
  useTokenAllowance,
  useTokenBalance,
  useTokenRail,
  useWiring,
  type SaleRow,
} from "../../lib/hooks";
import { useTwoStepWrite } from "../../lib/two-step";
import { useWriteFlow } from "../../lib/write";

const DEADLINES = [
  { days: 7, label: "أسبوع" },
  { days: 30, label: "شهر" },
  { days: 90, label: "3 أشهر" },
  { days: 365, label: "سنة" },
] as const;

const EVENT_LABELS: Readonly<Record<string, string>> = {
  listed: "عُرض للبيع",
  updated: "تحديث السعر",
  delisted: "أُلغي العرض",
  sold: "بيع",
  pruned: "أُزيل العرض",
};

const PRUNE_REASONS: Readonly<Record<number, string>> = {
  1: "الملكية انتقلت من البائع",
  2: "الاسم لم يعد نشطًا",
  3: "انتهت مدة العرض",
};

function MarketplaceView() {
  const params = useSearchParams();
  const preselected = parseInput(params.get("name") ?? "").parsed;

  const marketplace = deployment?.marketplace ?? null;
  const { address, isConnected } = useWallet();
  const rail = useTokenRail();
  const fee = useMarketplaceFee();
  const listings = useListings();
  const history = useListingHistory(null, 12);
  const sales = useRecentSales(5);
  const mine = useMyDomains(address);
  const chainTime = useChainTime();
  const wiring = useWiring();

  const [chosenTokenId, setChosenTokenId] = useState<string>("");
  const [priceText, setPriceText] = useState("");
  const [deadlineDays, setDeadlineDays] = useState<number>(30);
  const [buyingId, setBuyingId] = useState<bigint | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const listing = useTwoStepWrite();
  const buying = useTwoStepWrite();
  const cancelling = useWriteFlow();

  const decimals = rail.data?.decimals ?? 6;
  const symbol = rail.data?.symbol ?? "USDC";
  const now = chainTime.data?.timestamp ?? 0n;

  const recentSales: SaleRow[] | undefined = sales.data;
  const myDomains = mine.data?.domains ?? [];
  // A name passed in the URL is the starting selection; picking another one wins.
  const selectedTokenId = chosenTokenId !== "" ? chosenTokenId : (preselected?.tokenId.toString() ?? "");
  const chosen = myDomains.find((domain) => domain.tokenId.toString() === selectedTokenId) ?? null;

  const buyerAllowance = useTokenAllowance(rail.data?.token ?? null, address, marketplace);
  const buyerBalance = useTokenBalance(rail.data?.token ?? null, address);

  function parsedPrice(): bigint | null {
    const trimmed = priceText.trim();
    if (trimmed.length === 0) return null;
    if (!/^\d+(\.\d{1,18})?$/.test(trimmed)) return null;
    try {
      const amount = parseUnits(trimmed, decimals);
      return amount > 0n ? amount : null;
    } catch {
      return null;
    }
  }

  function listChosen() {
    if (marketplace === null || chosen === null || address === undefined) return;
    const price = parsedPrice();
    if (price === null) {
      setFormError("اكتب سعرًا صحيحًا أكبر من صفر.");
      return;
    }
    setFormError(null);

    // A listing cannot outlive the name, and the contract enforces it: cap the deadline here so
    // the button does not build a transaction that is guaranteed to revert.
    const wanted = now + BigInt(deadlineDays) * 86400n;
    const expiresAt = wanted > chosen.expiry ? chosen.expiry : wanted;

    const nftAddress = wiring.wiring?.nft ?? null;
    if (nftAddress === null) {
      setFormError("تعذّر قراءة عنوان عقد الـ NFT من السجل.");
      return;
    }

    void listing.run(
      {
        // The approval belongs to the NFT contract, not the marketplace: sending it to the
        // marketplace would call a function that does not exist there.
        address: nftAddress,
        abi: nftAbi,
        functionName: "approve",
        args: [marketplace, chosen.tokenId],
      },
      {
        address: marketplace,
        abi: marketplaceAbi,
        functionName: "list",
        args: [chosen.tokenId, rail.data?.token ?? zeroAddress, price, expiresAt],
      },
    );
  }

  function buyListing(tokenId: bigint, price: bigint) {
    if (marketplace === null || rail.data === null || rail.data === undefined) return;
    setBuyingId(tokenId);

    const needsApproval = buyerAllowance.data === undefined || buyerAllowance.data < price;
    void buying.run(
      needsApproval
        ? {
            address: rail.data.token,
            abi: erc20Abi,
            functionName: "approve",
            args: [marketplace, price],
          }
        : null,
      {
        address: marketplace,
        abi: marketplaceAbi,
        functionName: "buy",
        args: [tokenId, price],
      },
    );
  }

  function cancelListing(tokenId: bigint) {
    if (marketplace === null) return;
    void cancelling.send({
      address: marketplace,
      abi: marketplaceAbi,
      functionName: "delist",
      args: [tokenId],
    });
  }

  if (marketplace === null) {
    return (
      <div className="stack" style={{ gap: 24 }}>
        <PageHeader
          eyebrow="السوق"
          title="السوق"
          description="عقد السوق غير مهيّأ في هذا البناء، فلا توجد قوائم ولا شراء. التحويل المباشر للـ NFT هو ما يعمل الآن."
        />
        <Alert tone="warning" title="لا يوجد عنوان سوق">
          اضبط <span className="mono">NEXT_PUBLIC_MARKETPLACE_ADDRESS</span> على عقد{" "}
          <span className="mono">ArabixMarketplace</span> المنشور. الواجهة لا تخترع عنوانًا ولا تعرض قوائم وهمية.
        </Alert>
        <Alert tone="info" title="ما الذي يعمل الآن؟">
          الأسماء رموز ERC-721 عادية، فيمكن نقل الملكية من صفحة الاسم عبر{" "}
          <span className="mono">safeTransferFrom</span>.
        </Alert>
      </div>
    );
  }

  const rows = listings.data?.rows ?? [];
  const activeRows = rows.filter((row) => row.live);
  const staleRows = rows.filter((row) => !row.live);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="السوق"
        title="السوق"
        description="عرض وشراء أسماء arabix مقابل USDC. الاسم يبقى في محفظة البائع حتى لحظة البيع، والبيع والدفع في معاملة واحدة."
        actions={
          <Link className="btn btn-ghost btn-sm" href="/dashboard">
            أسماءي
          </Link>
        }
      />

      {rail.data === null || rail.data === undefined ? (
        <Alert tone="warning" title="رمز الدفع غير مهيّأ">
          عقد التسجيل لا يعرّف رمز دفع، والسوق يقبل الرموز المسموح بها في الخزنة فقط. اضبط مسار الرمز أولًا.
        </Alert>
      ) : null}

      <div className="grid-2">
        <div className="card stack" style={{ gap: 16 }}>
          <div className="between">
            <h2 style={{ fontSize: "1.1rem" }}>اعرض اسمًا للبيع</h2>
            <Badge tone="info">تفويض ثم عرض</Badge>
          </div>

          <RequireWallet>
            {mine.isPending ? (
              <SkeletonRows rows={3} />
            ) : myDomains.length === 0 ? (
              <p className="small muted">
                لا توجد أسماء في هذه المحفظة. سجّل اسمًا أولًا، ثم اعرضه هنا.
              </p>
            ) : (
              <form
                className="stack"
                style={{ gap: 12 }}
                onSubmit={(event) => {
                  event.preventDefault();
                  listChosen();
                }}
              >
                <label className="field">
                  <span className="field-label">الاسم</span>
                  <select
                    className="select"
                    value={selectedTokenId}
                    onChange={(event) => setChosenTokenId(event.target.value)}
                  >
                    <option value="">اختر اسمًا</option>
                    {myDomains.map((domain) => (
                      <option key={domain.tokenId.toString()} value={domain.tokenId.toString()}>
                        {domain.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">السعر ({symbol})</span>
                  <input
                    className="input"
                    dir="ltr"
                    inputMode="decimal"
                    placeholder="250"
                    value={priceText}
                    onChange={(event) => setPriceText(event.target.value)}
                  />
                  <span className="field-hint">
                    المشتري يدفع هذا المبلغ بالضبط؛ الرسوم تُخصم من حصة البائع.
                  </span>
                </label>

                <label className="field">
                  <span className="field-label">مدة العرض</span>
                  <select
                    className="select"
                    value={deadlineDays}
                    onChange={(event) => setDeadlineDays(Number(event.target.value))}
                  >
                    {DEADLINES.map((option) => (
                      <option key={option.days} value={option.days}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {chosen === null ? null : (
                    <span className="field-hint">
                      ينتهي الاسم نفسه {formatDate(chosen.expiry)}، ولا يمكن أن يتجاوز العرض هذا التاريخ.
                    </span>
                  )}
                </label>

                {formError === null ? null : (
                  <p className="field-error" role="alert">
                    {formError}
                  </p>
                )}

                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={
                    listing.busy ||
                    chosen === null ||
                    rail.data === null ||
                    rail.data === undefined ||
                    wiring.wiring?.nft === null
                  }
                >
                  {listing.busy ? "جارٍ التنفيذ…" : "اعرض للبيع"}
                </button>
                <TxStatus flow={listing.prerequisite} explorerUrl={deployment?.explorerUrl ?? null} />
                <TxStatus flow={listing.action} explorerUrl={deployment?.explorerUrl ?? null} />
              </form>
            )}
          </RequireWallet>
        </div>

        <div className="card stack" style={{ gap: 14 }}>
          <h2 style={{ fontSize: "1.1rem" }}>الرسوم والملكية</h2>
          <div className="grid-2" style={{ gap: 16 }}>
            <Stat
              label="رسوم السوق"
              value={fee.data === undefined ? "—" : formatBps(fee.data.feeBps)}
              hint="تُخصم من حصة البائع، والسقف 10%"
            />
            <Stat
              label="الخزنة"
              value={rail.data === null || rail.data === undefined ? "—" : shortAddress(rail.data.treasury)}
              hint="رسوم التسجيل والسوق في نفس الحساب"
            />
            <Stat label="قوائم نشطة" value={activeRows.length.toString()} hint="يقرأها العقد بـ isListingLive" />
            <Stat label="قوائم منتهية" value={staleRows.length.toString()} hint="يمكن لأي أحد إزالتها بـ prune" />
          </div>
          <Alert tone="info" title="لا رسوم ملكية تلقائية">
            الـ ERC-721 لا يحمل خطاف رسوم ملكية، و<span className="mono">ERC-2981</span> إشارة غير ملزمة لا
            ينفّذها <span className="mono">transferFrom</span>. لذلك لا يفترض هذا السوق أي رسوم ملكية على نقل
            عادي: البائع يأخذ السعر ناقص رسوم السوق، وهذا كل شيء.
          </Alert>
        </div>
      </div>

      <div className="card stack" style={{ gap: 16 }}>
        <div className="between">
          <h2 style={{ fontSize: "1.1rem" }}>الأسماء المعروضة</h2>
          <span className="tiny muted">{rows.length === 0 ? "لا شيء بعد" : `${rows.length} عرض`}</span>
        </div>

        {listings.isPending ? (
          <SkeletonRows rows={3} />
        ) : listings.isError ? (
          <Alert tone="danger" title="تعذّرت قراءة القوائم">
            <span className="mono">
              {listings.error instanceof Error ? listings.error.message : String(listings.error)}
            </span>
          </Alert>
        ) : rows.length === 0 ? (
          <p className="small muted">لا توجد قوائم على هذا العقد. أول عرض سيظهر هنا فور تأكيد المعاملة.</p>
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {rows.map((row) => {
              const isMine = address !== undefined && row.seller.toLowerCase() === address.toLowerCase();
              return (
                <div key={row.tokenId.toString()} className="between" style={{ gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <Link className="domain-name" href={`/domain?name=${encodeURIComponent(row.name)}`}>
                      {row.name}
                    </Link>
                    <span className="tiny muted" style={{ display: "block" }}>
                      البائع {shortAddress(row.seller)} · ينتهي العرض {formatDate(row.expiresAt)}
                    </span>
                  </div>
                  <div className="row" style={{ gap: 10 }}>
                    <span className="price-tag">
                      <TokenPrice amount={row.price} decimals={decimals} symbol={symbol} />
                    </span>
                    {row.live ? <Badge tone="success">نشط</Badge> : <Badge tone="warning">غير قابل للتنفيذ</Badge>}
                    {isMine ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={cancelling.busy}
                        onClick={() => cancelListing(row.tokenId)}
                      >
                        إلغاء العرض
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={buying.busy || !row.live || !isConnected}
                        onClick={() => buyListing(row.tokenId, row.price)}
                      >
                        {buying.busy && buyingId === row.tokenId ? "جارٍ الشراء…" : "اشترِ"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {buyingId === null ? null : (
          <div className="stack" style={{ gap: 10 }}>
            <p className="tiny muted">
              شراء <span className="mono">{rows.find((row) => row.tokenId === buyingId)?.name ?? ""}</span> — تفويض
              المبلغ ثم الدفع:
            </p>
            <TxStatus flow={buying.prerequisite} explorerUrl={deployment?.explorerUrl ?? null} />
            <TxStatus flow={buying.action} explorerUrl={deployment?.explorerUrl ?? null} />
          </div>
        )}
        <TxStatus flow={cancelling} explorerUrl={deployment?.explorerUrl ?? null} />

        {isConnected && buyerBalance.data !== undefined ? (
          <p className="tiny muted">
            رصيدك: {formatToken(buyerBalance.data, decimals)} {symbol} · التفويض للسوق:{" "}
            {buyerAllowance.data === undefined ? "—" : `${formatToken(buyerAllowance.data, decimals)} ${symbol}`}
          </p>
        ) : null}
      </div>

      <div className="grid-2">
        <div className="card stack" style={{ gap: 12 }}>
          <h2 style={{ fontSize: "1.1rem" }}>آخر المبيعات</h2>
          {recentSales === undefined ? (
            <SkeletonRows rows={2} />
          ) : recentSales.length === 0 ? (
            <p className="small muted">لا مبيعات على هذا العقد بعد.</p>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {recentSales.map((sale: SaleRow) => (
                <div key={`${sale.tokenId.toString()}-${sale.blockNumber.toString()}`} className="between">
                  <span className="mono" dir="ltr">
                    {sale.name}
                  </span>
                  <span className="small">
                    <TokenPrice amount={sale.price} decimals={decimals} symbol={symbol} />
                    <span className="tiny muted" style={{ display: "block" }}>
                      {shortAddress(sale.buyer)} ← {shortAddress(sale.seller)}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card stack" style={{ gap: 12 }}>
          <h2 style={{ fontSize: "1.1rem" }}>سجل العروض</h2>
          {history.data === undefined ? (
            <SkeletonRows rows={3} />
          ) : history.data.length === 0 ? (
            <p className="small muted">لا أحداث عرض بعد.</p>
          ) : (
            <div className="timeline">
              {history.data.map((event) => (
                <div key={event.id} className="timeline-item">
                  <strong className="small">
                    {EVENT_LABELS[event.kind] ?? event.kind} · <span className="mono" dir="ltr">{event.name}</span>
                  </strong>
                  <span className="tiny muted" style={{ display: "block" }}>
                    {event.timestamp === null ? `الكتلة ${event.blockNumber.toString()}` : formatDate(event.timestamp)}
                    {event.price === null ? null : (
                      <span dir="ltr" style={{ unicodeBidi: "isolate" }}>
                        {` · ${formatToken(event.price, decimals)} ${symbol}`}
                      </span>
                    )}
                    {event.kind === "pruned" && event.reason !== null
                      ? ` · ${PRUNE_REASONS[event.reason] ?? "سبب غير معروف"}`
                      : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Alert tone="warning" title="قبل نقل أي اسم">
        نقل الـ NFT ينقل حق تعديل السجلات فورًا، ويسقط تفويضات البائع على هذا الاسم. لا يوجد في العقد ضمان أو
        وسيط: من يملك الـ NFT يملك الاسم. لا ترسل اسمًا مقابل وعد دفع خارج السلسلة.
      </Alert>
    </div>
  );
}

export default function MarketplacePage() {
  return (
    <Suspense fallback={<SkeletonRows rows={5} />}>
      <MarketplaceView />
    </Suspense>
  );
}
