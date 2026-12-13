"use client";

import Link from "next/link";
import { useState } from "react";

import { formatDate, formatRelative, shortAddress, shortTokenId } from "../lib/format";
import { isConfigured } from "../lib/config";
import { useNameStatus, usePrice, useWiring, type ParsedInput } from "../lib/hooks";
import { STATE_LABELS, STATE_TONES, graceEndsAt, isRegistrable, isRenewable } from "../lib/state";
import { Price } from "./price";
import { Alert, Badge, SkeletonRows, Stat } from "./ui";

const NAME_ERRORS: Readonly<Record<string, string>> = {
  EMPTY_NAME: "اكتب اسمًا أولًا.",
  INVALID_CHARACTER: "الاسم يحتوي على حرف غير مسموح. المسموح: a-z و0-9 والشرطة داخل الاسم فقط.",
  NAME_TOO_SHORT: "الاسم قصير جدًا: الحد الأدنى 3 أحرف.",
  NAME_TOO_LONG: "الاسم طويل جدًا: الحد الأقصى 63 حرفًا.",
  HYPHEN_AT_EDGE: "لا يمكن أن يبدأ الاسم أو ينتهي بشرطة.",
  WRONG_NAMESPACE: "الامتداد يجب أن يكون .arabix، بدون نطاقات فرعية.",
  INVALID_NAME: "الاسم غير صالح: لا ندعم النطاقات الفرعية ولا الأسماء غير اللاتينية في هذا الإصدار.",
};

export function nameErrorText(input: ParsedInput): string | null {
  if (input.error === null) return null;
  return input.code === null ? input.error : (NAME_ERRORS[input.code] ?? input.error);
}

const TERMS = [1, 2, 3, 5, 10] as const;

/**
 * The availability answer for one name: state, price, expiry and the actions that are legal in
 * that state. Every value is read from the contracts; the component only decides what to show.
 */
export function NameLookup({ input, compact = false }: { input: ParsedInput; compact?: boolean }) {
  const wiringQuery = useWiring();
  const wiring = wiringQuery.wiring;
  const [years, setYears] = useState<number>(1);

  const status = useNameStatus(input, wiring?.nft ?? null);
  const label = input.parsed?.label ?? null;
  const price = usePrice(label, years);

  const error = nameErrorText(input);

  if (error !== null) {
    return <Alert tone="danger" title="اسم غير صالح">{error}</Alert>;
  }

  if (input.parsed === null) return null;

  if (!isConfigured || (wiring === null && !wiringQuery.isPending)) {
    return (
      <Alert tone="warning" title="لا توجد عقود موصولة">
        هذا البناء لا يحتوي على عناوين عقود، فلا يمكن قراءة توفّر الاسم. اضبط{" "}
        <span className="mono">NEXT_PUBLIC_REGISTRY_ADDRESS</span> و
        <span className="mono">NEXT_PUBLIC_REGISTRAR_ADDRESS</span>.
      </Alert>
    );
  }

  if (status.isPending) {
    return (
      <div className="card stack">
        <SkeletonRows rows={4} />
      </div>
    );
  }

  if (status.isError) {
    return (
      <Alert tone="danger" title="تعذّرت قراءة حالة الاسم من الشبكة">
        <span className="mono">{status.error instanceof Error ? status.error.message : String(status.error)}</span>
      </Alert>
    );
  }

  const data = status.data?.status;
  if (data === undefined) return null;

  const state = data.state;
  const registrable = isRegistrable(state);
  const renewable = isRenewable(state);

  return (
    <div className="card stack" style={{ gap: 18 }}>
      <div className="between">
        <div className="stack" style={{ gap: 6 }}>
          <h2 className="domain-name" style={{ fontSize: "1.5rem" }}>
            {data.parsed.name}
          </h2>
          <span className="tiny muted row" style={{ gap: 6 }}>
            <span>tokenId</span>
            <span className="mono" dir="ltr">
              {shortTokenId(data.parsed.tokenId)}
            </span>
            <span>·</span>
            <span>labelhash</span>
            <span className="mono" dir="ltr">
              {data.parsed.labelhash.slice(0, 12)}…
            </span>
          </span>
        </div>
        <Badge tone={STATE_TONES[state]}>{STATE_LABELS[state]}</Badge>
      </div>

      <div className="grid-2" style={{ gap: 16 }}>
        <Stat
          label="السعر"
          value={price.data === undefined ? "—" : <Price wei={price.data} suffix={`${years} سنة`} />}
          hint="من registrar.priceOf"
        />
        <Stat
          label={state === "unregistered" ? "تاريخ الانتهاء" : "ينتهي في"}
          value={data.exists ? formatDate(data.expiry) : "—"}
          hint={data.exists ? formatRelative(Number(data.expiry - data.now)) : "لم يُسجّل بعد"}
        />
        <Stat
          label="المالك"
          value={data.owner === null ? "—" : <span className="mono">{shortAddress(data.owner)}</span>}
          hint={data.exists ? "من NFT.ownerOf" : undefined}
        />
        <Stat
          label="الـ resolver"
          value={data.resolver === null ? "غير مضبوط" : <span className="mono">{shortAddress(data.resolver)}</span>}
          hint={data.resolver === null ? "لا سجلات قابلة للقراءة" : "من record.resolver"}
        />
      </div>

      {state === "grace" ? (
        <Alert tone="warning" title="فترة السماح">
          انتهى التسجيل، والاسم ما زال محجوزًا حتى {formatDate(graceEndsAt(data.expiry, data.gracePeriod))}. التجديد
          متاح للمالك أو وكيله فقط، والـ resolver لا يقدّم أي سجلات في هذه الفترة.
        </Alert>
      ) : null}

      {state === "reclaimable" ? (
        <Alert tone="warning" title="الاسم متاح من جديد">
          انتهت فترة السماح. التسجيل الجديد يحرق الـ NFT القديم ويمسح سجلات الـ resolver، فلا يرث المالك الجديد أي
          عنوان أو تفويض من المالك السابق.
        </Alert>
      ) : null}

      {state === "active" ? (
        <Alert tone="success" title="الاسم نشط">
          الـ resolver يقرأ ويكتب لهذا الاسم حتى {formatDate(data.expiry)}. بعد هذا الوقت يتوقف القارئ فورًا حتى لو
          بقيت السجلات في التخزين.
        </Alert>
      ) : null}

      {compact ? null : (
        <div className="row" style={{ gap: 10 }}>
          {registrable ? (
            <>
              <label className="field" style={{ flex: "0 0 auto" }}>
                <span className="field-label">المدة</span>
                <select
                  className="select"
                  value={years}
                  onChange={(event) => setYears(Number(event.target.value))}
                >
                  {TERMS.map((term) => (
                    <option key={term} value={term}>
                      {term} سنة
                    </option>
                  ))}
                </select>
              </label>
              <Link
                className="btn btn-primary"
                href={`/register?name=${encodeURIComponent(data.parsed.name)}&years=${years}`}
              >
                سجّل الآن
              </Link>
            </>
          ) : null}
          {renewable ? (
            <Link className="btn" href={`/domain/renew?name=${encodeURIComponent(data.parsed.name)}`}>
              تجديد
            </Link>
          ) : null}
          {data.exists ? (
            <Link className="btn btn-ghost" href={`/domain?name=${encodeURIComponent(data.parsed.name)}`}>
              تفاصيل الاسم
            </Link>
          ) : null}
          {data.exists && data.active ? (
            <Link className="btn btn-ghost" href={`/domain/resolver?name=${encodeURIComponent(data.parsed.name)}`}>
              إعدادات السجلات
            </Link>
          ) : null}
        </div>
      )}
    </div>
  );
}
