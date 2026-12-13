/**
 * Error translation.
 *
 * Wallet and RPC failures arrive as deeply nested viem errors. The UI needs two things from
 * them: an Arabic sentence a person can act on, and the raw message for support. Nothing is
 * swallowed: the original text is always available in the details line.
 */

export interface DescribedError {
  readonly title: string;
  readonly detail: string;
  /** True when the user declined in the wallet, which is not a failure worth alarming about. */
  readonly rejected: boolean;
}

const CONTRACT_ERRORS: Readonly<Record<string, string>> = {
  NameUnavailable: "الاسم محجوز حاليًا ولم تنتهِ فترة السماح بعد.",
  NotRenewable: "لا يمكن تجديد هذا الاسم: إما أنه غير مسجل أو أن فترة السماح انتهت.",
  NotAuthorizedToRenew: "التجديد متاح للمالك أو للوكيل المعتمد على الـ NFT فقط.",
  NotAuthorized: "هذا الحساب غير مصرّح له بتعديل هذا الاسم الآن.",
  NameExpired: "انتهى التسجيل وتجاوز فترة السماح، فلا يمكن التجديد. سجّل الاسم من جديد.",
  LabelTooShort: "طول الاسم أقصر من الحد الأدنى الذي يفرضه العقد.",
  NonCanonicalLabel: "الاسم غير مطابق للصيغة القياسية التي يقبلها العقد.",
  InvalidTerm: "مدة التسجيل يجب أن تكون بين سنة و10 سنوات.",
  Underpaid: "قيمة الدفع أقل من سعر التسجيل المطلوب.",
  InvalidLabelLength: "طول الاسم خارج النطاق المسموح (3 إلى 63 حرفًا).",
  InvalidLabelCharacter: "الاسم يحتوي على حرف غير مسموح. المسموح: a-z و0-9 والشرطة داخل الاسم.",
  HyphenAtEdge: "لا يمكن أن يبدأ الاسم أو ينتهي بشرطة.",
  EmptyLabel: "اكتب اسمًا أولًا.",
  TooManyRecords: "وصل الاسم للحد الأقصى من سجلات النص والـ metadata (32 سجلًا).",
  NotRegistry: "هذه العملية متاحة لعقد التسجيل فقط.",
  NotRegistrar: "هذه العملية متاحة لعقد التسجيل فقط.",
  ZeroAddress: "العنوان صفر غير مقبول.",
  RefundFailed: "تعذّر رد المبلغ الزائد إلى المحفظة، فتم إلغاء العملية بالكامل.",
  InsufficientBalance: "رصيد الخزنة لا يكفي لهذا السحب.",
  ZeroAmount: "المبلغ يجب أن يكون أكبر من صفر.",
  TransferFailed: "فشل تحويل القيمة.",
  ERC721NonexistentToken: "لا يوجد NFT بهذا المعرّف: الاسم غير مسجل.",
  ERC721InsufficientApproval: "المحفظة غير مصرّح لها بهذا الـ NFT.",
  ERC721IncorrectOwner: "المالك الحالي للاسم ليس هذه المحفظة.",
  ERC721InvalidReceiver: "العنوان المستلم لا يستطيع استقبال NFT.",
  OwnableUnauthorizedAccount: "هذه العملية للمالك فقط.",
};

function findContractError(message: string): string | null {
  for (const [name, text] of Object.entries(CONTRACT_ERRORS)) {
    if (message.includes(name)) return text;
  }
  return null;
}

function readMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) {
    const short = (error as { shortMessage?: string }).shortMessage;
    return typeof short === "string" && short.length > 0 ? `${short} — ${error.message}` : error.message;
  }
  return String(error);
}

/** Arabic title plus the original message, so a failure is never a dead end. */
export function describeError(error: unknown): DescribedError {
  const message = readMessage(error);
  const lower = message.toLowerCase();

  const rejected =
    lower.includes("user rejected") ||
    lower.includes("user denied") ||
    lower.includes("rejected the request") ||
    (error as { code?: number } | null)?.code === 4001;

  if (rejected) {
    return { title: "أُلغي الطلب من المحفظة", detail: message, rejected: true };
  }

  const contractError = findContractError(message);
  if (contractError !== null) {
    return { title: contractError, detail: message, rejected: false };
  }

  if (lower.includes("insufficient funds")) {
    return {
      title: "الرصيد لا يكفي لدفع السعر والغاز",
      detail: message,
      rejected: false,
    };
  }

  if (lower.includes("chain mismatch") || lower.includes("does not match the target chain")) {
    return {
      title: "المحفظة على شبكة مختلفة",
      detail: message,
      rejected: false,
    };
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("timeout") ||
    lower.includes("network") ||
    lower.includes("http request failed")
  ) {
    return {
      title: "تعذّر الوصول إلى شبكة RPC",
      detail: message,
      rejected: false,
    };
  }

  return { title: "فشلت العملية", detail: message, rejected: false };
}
