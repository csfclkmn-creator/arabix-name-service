/**
 * Admin metrics: pure derivations over decoded chain events.
 *
 * Every number the dashboard shows is computed here from data that was read from the contracts,
 * so the rules are testable without a chain and identical in the browser, in tests and in the
 * end-to-end harness. Nothing in this file invents a value: a metric that cannot be derived from
 * the events it was given is reported as unavailable by the caller, not defaulted to zero.
 *
 * Two modelling rules matter and are applied everywhere below:
 *
 * 1. Revenue comes from the registrar's payment events (`PaymentCollected` for the native rail,
 *    `TokenPaymentCollected` for the token rail), never from the `paid` field of `Registered` or
 *    `Renewed`. Those two events carry whichever unit the caller paid in, wei or token base
 *    units, with nothing in the event saying which, so summing them would add dollars to ether.
 * 2. A payment is attributed to a registration or a renewal by the lifecycle event that shares
 *    its transaction, which is how the contract writes them: the payment and the name write
 *    happen in one transaction.
 */

export type LifecycleKind = "registered" | "renewed" | "reclaimed";

/** One lifecycle event, as decoded from the registry's logs. */
export interface LifecycleEvent {
  readonly kind: LifecycleKind;
  readonly tokenId: bigint;
  readonly label: string;
  readonly expiry: bigint;
  readonly blockNumber: bigint;
  readonly txHash: string;
}

/** One payment, as decoded from the registrar's logs. */
export interface PaymentEvent {
  readonly tokenId: bigint;
  readonly amount: bigint;
  readonly rail: "native" | "token";
  readonly blockNumber: bigint;
  readonly txHash: string;
}

/** Marketplace events, as decoded from the marketplace's logs. */
export interface MarketplaceEvent {
  readonly kind: "listed" | "sold" | "delisted" | "pruned";
  readonly tokenId: bigint;
  readonly price: bigint;
  readonly fee: bigint;
  readonly blockNumber: bigint;
  readonly txHash: string;
}

/** A name's current indexed state, collapsed from its lifecycle events. */
export interface NameState {
  readonly tokenId: bigint;
  readonly label: string;
  readonly expiry: bigint;
  readonly lastKind: LifecycleKind;
  readonly lastBlock: bigint;
}

export type Lifecycle = "active" | "grace" | "reclaimable";

/**
 * Collapse lifecycle events into one row per name.
 *
 * `reclaimed` never describes a name's current state on its own: the registry burns the old token
 * and writes a new record for the same tokenId in the same transaction, emitting `Reclaimed` and
 * then `Registered`. Treating the reclaim as the last word would report a live name as having no
 * expiry, so reclaims are counted as history and skipped here.
 */
export function collapseNames(events: readonly LifecycleEvent[]): NameState[] {
  const byToken = new Map<string, NameState>();
  for (const event of events) {
    if (event.kind === "reclaimed") continue;
    const key = event.tokenId.toString();
    const current = byToken.get(key);
    if (current === undefined || event.blockNumber >= current.lastBlock) {
      byToken.set(key, {
        tokenId: event.tokenId,
        label: event.label,
        expiry: event.expiry,
        lastKind: event.kind,
        lastBlock: event.blockNumber,
      });
    }
  }
  return [...byToken.values()];
}

/** Where a name sits in the lifecycle at `now` (chain time, in seconds). */
export function classifyLifecycle(expiry: bigint, now: bigint, gracePeriod: bigint): Lifecycle {
  if (expiry >= now) return "active";
  if (expiry + gracePeriod >= now) return "grace";
  return "reclaimable";
}

export interface NameSummary {
  readonly total: number;
  readonly active: number;
  readonly grace: number;
  readonly reclaimable: number;
  /**
   * Past its expiry date, whether or not it is still inside the grace window: grace plus
   * reclaimable. This is the ordinary meaning of "expired". The registry's own `expired()` is
   * narrower — it means past expiry *and* past grace — so both numbers are shown separately and
   * this one names its definition.
   */
  readonly expired: number;
  readonly expiringSoon: number;
}

/** Counts by lifecycle state, plus how many active names expire within `windowDays`. */
export function summarizeNames(
  names: readonly NameState[],
  now: bigint,
  gracePeriod: bigint,
  windowDays = 30,
): NameSummary {
  const window = BigInt(windowDays) * 86_400n;
  let active = 0;
  let grace = 0;
  let reclaimable = 0;
  let expiringSoon = 0;

  for (const name of names) {
    const state = classifyLifecycle(name.expiry, now, gracePeriod);
    if (state === "active") {
      active += 1;
      if (name.expiry - now <= window) expiringSoon += 1;
    } else if (state === "grace") {
      grace += 1;
    } else {
      reclaimable += 1;
    }
  }

  return { total: names.length, active, grace, reclaimable, expired: grace + reclaimable, expiringSoon };
}

export interface RenewalSummary {
  readonly total: number;
  readonly recent: number;
  readonly uniqueNames: number;
  readonly windowDays: number;
}

/** Renewal counts. `recent` covers the trailing `windowDays`, measured in chain time. */
export function summarizeRenewals(
  events: readonly LifecycleEvent[],
  blockTimes: ReadonlyMap<string, bigint>,
  now: bigint,
  windowDays = 30,
): RenewalSummary {
  const window = BigInt(windowDays) * 86_400n;
  const renewed = events.filter((event) => event.kind === "renewed");
  const names = new Set<string>();
  let recent = 0;

  for (const event of renewed) {
    names.add(event.tokenId.toString());
    const at = blockTimes.get(event.blockNumber.toString());
    if (at !== undefined && now - at <= window) recent += 1;
  }

  return { total: renewed.length, recent, uniqueNames: names.size, windowDays };
}

export interface RevenueSummary {
  /** Native-currency fees, in wei. */
  readonly native: bigint;
  /** Token fees, in the token's base units. */
  readonly token: bigint;
  readonly nativePayments: number;
  readonly tokenPayments: number;
  readonly registrations: { readonly native: bigint; readonly token: bigint };
  readonly renewals: { readonly native: bigint; readonly token: bigint };
}

/**
 * Revenue split by rail and by what the payment bought. A payment is a registration or a
 * renewal according to the lifecycle event in the same transaction; a payment with no lifecycle
 * event in its transaction is counted in the rail totals but in neither subtotal, which is why
 * the two subtotals can be smaller than the totals.
 */
export function summarizeRevenue(
  events: readonly LifecycleEvent[],
  payments: readonly PaymentEvent[],
): RevenueSummary {
  const lifecycleByTx = new Map<string, LifecycleKind>();
  for (const event of events) {
    const key = `${event.txHash.toLowerCase()}:${event.tokenId.toString()}`;
    // A reclaim transaction writes both Reclaimed and Registered; the registration is what the
    // payer bought.
    if (event.kind === "reclaimed" && lifecycleByTx.has(key)) continue;
    lifecycleByTx.set(key, event.kind);
  }

  let native = 0n;
  let token = 0n;
  let nativePayments = 0;
  let tokenPayments = 0;
  let nativeRegistrations = 0n;
  let tokenRegistrations = 0n;
  let nativeRenewals = 0n;
  let tokenRenewals = 0n;

  for (const payment of payments) {
    const kind = lifecycleByTx.get(`${payment.txHash.toLowerCase()}:${payment.tokenId.toString()}`);
    if (payment.rail === "native") {
      native += payment.amount;
      nativePayments += 1;
      if (kind === "registered") nativeRegistrations += payment.amount;
      if (kind === "renewed") nativeRenewals += payment.amount;
    } else {
      token += payment.amount;
      tokenPayments += 1;
      if (kind === "registered") tokenRegistrations += payment.amount;
      if (kind === "renewed") tokenRenewals += payment.amount;
    }
  }

  return {
    native,
    token,
    nativePayments,
    tokenPayments,
    registrations: { native: nativeRegistrations, token: tokenRegistrations },
    renewals: { native: nativeRenewals, token: tokenRenewals },
  };
}

export interface MarketplaceSummary {
  readonly listings: number;
  readonly sales: number;
  readonly delistings: number;
  readonly pruned: number;
  /** Total sale volume in token base units. */
  readonly volume: bigint;
  /** Marketplace fees taken, in token base units. */
  readonly fees: bigint;
}

export function summarizeMarketplace(events: readonly MarketplaceEvent[]): MarketplaceSummary {
  let listings = 0;
  let sales = 0;
  let delistings = 0;
  let pruned = 0;
  let volume = 0n;
  let fees = 0n;

  for (const event of events) {
    if (event.kind === "listed") listings += 1;
    if (event.kind === "delisted") delistings += 1;
    if (event.kind === "pruned") pruned += 1;
    if (event.kind === "sold") {
      sales += 1;
      volume += event.price;
      fees += event.fee;
    }
  }

  return { listings, sales, delistings, pruned, volume, fees };
}

/** One name as the indexer-derived set believes it to be. */
export interface IndexedName {
  readonly tokenId: bigint;
  readonly label: string;
  readonly expiry: bigint;
}

/** The same name as a direct contract read reports it. */
export interface ConfirmedName {
  readonly tokenId: bigint;
  readonly label: string;
  readonly expiry: bigint;
  readonly exists: boolean;
}

export interface Reconciliation {
  readonly checked: number;
  readonly mismatches: readonly { readonly tokenId: bigint; readonly reason: string }[];
  readonly ok: boolean;
}

/**
 * Compare the indexed view with confirmed reads for the same names. This is the honesty check
 * the dashboard displays: counts come from logs, and the sample proves whether the logs still
 * describe the chain.
 */
export function reconcile(
  indexed: readonly IndexedName[],
  confirmed: readonly ConfirmedName[],
): Reconciliation {
  const byToken = new Map(confirmed.map((row) => [row.tokenId.toString(), row]));
  const mismatches: { tokenId: bigint; reason: string }[] = [];

  for (const row of indexed) {
    const actual = byToken.get(row.tokenId.toString());
    if (actual === undefined) continue;
    if (!actual.exists) {
      mismatches.push({ tokenId: row.tokenId, reason: "missing" });
      continue;
    }
    if (actual.label !== row.label) {
      mismatches.push({ tokenId: row.tokenId, reason: "label" });
      continue;
    }
    if (actual.expiry !== row.expiry) {
      mismatches.push({ tokenId: row.tokenId, reason: "expiry" });
    }
  }

  return { checked: indexed.length, mismatches, ok: mismatches.length === 0 };
}

/** Which administrative identity a wallet has, if any. */
export type AdminIdentity = "treasurer" | "governance" | "none";

export interface RoleAnswers {
  readonly treasurer: boolean;
  readonly multisigOwner: boolean;
}

export function classifyAdminIdentity(roles: RoleAnswers): AdminIdentity {
  if (roles.treasurer) return "treasurer";
  if (roles.multisigOwner) return "governance";
  return "none";
}

/** The panel is readable by anyone with an administrative identity, and by nobody else. */
export function canOpenPanel(identity: AdminIdentity): boolean {
  return identity !== "none";
}

/**
 * Whether an identity may see the protected diagnostics endpoint. The endpoint checks the same
 * rule on the server; this copy only decides what the UI offers to sign.
 */
export function canReadDiagnostics(identity: AdminIdentity): boolean {
  return identity !== "none";
}

export type OperationState = "pending" | "ready" | "executed" | "cancelled" | "expired";

export interface TimelockOperation {
  readonly id: string;
  readonly target: string;
  readonly data: string;
  readonly scheduledAt: bigint;
  /** Earliest moment the operation may execute, in chain time. */
  readonly readyAt: bigint;
}

/**
 * Where a scheduled governance operation stands at `now`. `readyAt` is the timelock's own
 * timestamp, so an operation can never look executable before the contract would allow it.
 */
export function classifyOperation(
  operation: TimelockOperation,
  now: bigint,
  executed: ReadonlySet<string>,
  cancelled: ReadonlySet<string>,
): OperationState {
  if (executed.has(operation.id)) return "executed";
  if (cancelled.has(operation.id)) return "cancelled";
  if (now > operation.readyAt + 14n * 86_400n) return "expired";
  return now >= operation.readyAt ? "ready" : "pending";
}

/**
 * Every administrative power in the protocol, with the authority that holds it and the bound the
 * contract enforces. This is the table the panel renders and the list docs/admin.md documents;
 * `test/admin.test.ts` checks it stays in step with the contracts' own gate names.
 */
export interface AdminPower {
  readonly contract: string;
  readonly fn: string;
  readonly holder: "owner" | "treasurer";
  readonly bound: string;
  readonly effect: string;
}

export const ADMIN_POWERS: readonly AdminPower[] = [
  {
    contract: "ArabixRegistry",
    fn: "setRegistrar",
    holder: "owner",
    bound: "عنوان فقط، ولا يمسّ أي اسم",
    effect: "من يستطيع إنشاء السجلات وتمديدها واستعادتها",
  },
  {
    contract: "ArabixRegistry",
    fn: "setResolverContract",
    holder: "owner",
    bound: "عنوان فقط",
    effect: "أي resolver تُمسح سجلاته عند استعادة اسم منتهٍ",
  },
  {
    contract: "ArabixRegistry",
    fn: "setGracePeriod",
    holder: "owner",
    bound: "٣٦٥ يومًا كحد أقصى، بعد مهلة الـ timelock",
    effect: "مدة بقاء الاسم المنتهي قابلًا للتجديد قبل استعادته",
  },
  {
    contract: "ArabixRegistry",
    fn: "setMinLabelLength",
    holder: "owner",
    bound: "من ٣ إلى ٦٣ حرفًا، ولا ينزل تحت حد التطبيع، بعد مهلة الـ timelock",
    effect: "أقصر اسم يُقبل في التسجيل الجديد",
  },
  {
    contract: "ArabixPriceOracle",
    fn: "setTierPrices / setLengthPrice",
    holder: "owner",
    bound: "أي مبلغ بالـ wei، لطول واحد أو للشرائح الثلاث، بعد مهلة الـ timelock",
    effect: "سعر السنة بالعملة الأصلية",
  },
  {
    contract: "ArabixUSDPriceOracle",
    fn: "setTierPrices / setLengthPrice",
    holder: "owner",
    bound: "أي مبلغ بوحدات الرمز الأساسية، بعد مهلة الـ timelock",
    effect: "سعر السنة بالـ USDC",
  },
  {
    contract: "ArabixMarketplace",
    fn: "setFeeBps",
    holder: "owner",
    bound: "١٠٠٠ نقطة أساس كحد أقصى، ولا ترفع عمولة عرض قائم، بعد مهلة الـ timelock",
    effect: "عمولة السوق على العروض الجديدة",
  },
  {
    contract: "ArabixTreasury",
    fn: "setRoles",
    holder: "owner",
    bound: "عنوان فقط، ولا يمسّ رصيدًا",
    effect: "هل تُعمل مجموعة الأدوار في هذه الخزنة أصلًا",
  },
  {
    contract: "ArabixTreasury",
    fn: "withdraw / withdrawAll",
    holder: "treasurer",
    bound: "بمقدار الرصيد المحتفظ به فقط",
    effect: "إخراج الرسوم المجمّعة بالعملة الأصلية",
  },
  {
    contract: "ArabixTokenTreasury",
    fn: "withdrawToken",
    holder: "treasurer",
    bound: "بمقدار الرصيد المسجَّل لكل رمز فقط",
    effect: "إخراج الرسوم المجمّعة بالرمز",
  },
  {
    contract: "ArabixTokenTreasury",
    fn: "sweep",
    holder: "treasurer",
    bound: "الفائض فوق المحاسبة فقط",
    effect: "استعادة تحويلات مباشرة لم تُقيَّد في الدفاتر",
  },
  {
    contract: "ArabixTokenTreasury",
    fn: "setRoles",
    holder: "owner",
    bound: "عنوان فقط، ولا يمسّ رصيدًا",
    effect: "هل تُعمل مجموعة الأدوار في خزنة الرموز أصلًا",
  },
  {
    contract: "ArabixTokenTreasury",
    fn: "setTokenAllowed / setCollector",
    holder: "owner",
    bound: "عنوان وراية فقط",
    effect: "أي الرموز تُقبل وأي العقود تودع",
  },
  {
    contract: "ArabixRegistrar",
    fn: "setTokenRail / setTreasury / setPriceOracle",
    holder: "owner",
    bound: "عناوين فقط",
    effect: "إلى أين تذهب الرسوم وأي عرّاف يسعّرها",
  },
  {
    contract: "ArabixNFT",
    fn: "setRegistry",
    holder: "owner",
    bound: "عنوان فقط",
    effect: "من يستطيع سك وتدمير رموز الأسماء",
  },
  {
    contract: "ArabixRoles",
    fn: "grantTreasurer / revokeTreasurer",
    holder: "owner",
    bound: "٣٢ حاملًا لكل دور كحد أقصى",
    effect: "من يستطيع سحب الرسوم من الخزنتين",
  },
] as const;

/**
 * What no administrative key can do. Kept next to the powers table because the absence of these
 * powers is the part a reviewer has to be able to check.
 */
export const ADMIN_LIMITS: readonly string[] = [
  "لا يوجد دور مفوَّض يغيّر سياسة البروتوكول: فترة السماح وطول الاسم والأسعار والعمولة كلها بيد المالك خلف مهلة الـ timelock، فلا تغيير سعري في معاملة واحدة.",
  "لا توجد دالة في أي عقد تنقل اسمًا خارج محفظة مالكه، ولا دالة تسمح لأي مسؤول باختيار مالك جديد.",
  "عقد الـ NFT يسك ويدمّر بأمر السجل فقط، والسجل لا يدمّر إلا عند إعادة تسجيل اسم تجاوز تاريخ انتهائه وفترة السماح.",
  "لا يستطيع أي دور تغيير من يسك، ولا إلى أين تذهب الرسوم، ولا أي رمز يُقبل؛ هذه تبقى بيد المالك خلف الـ timelock.",
  "لا يوجد إيقاف ولا وكيل ترقية ولا مدخل استرداد مخفي في أي عقد من عقود Arabix.",
  "لا يوجد إجراء إداري خارج السلسلة: اللوحة للقراءة فقط، والخادم لا يحتفظ بأي مفتاح.",
] as const;
