"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { NameLookup } from "../../components/name-card";
import { SearchForm } from "../../components/search-form";
import { Alert, PageHeader, SkeletonRows } from "../../components/ui";
import { isConfigured } from "../../lib/config";
import { parseInput } from "../../lib/hooks";

function SearchView() {
  const params = useSearchParams();
  const query = params.get("name") ?? "";
  const input = parseInput(query);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="بحث"
        title="ابحث عن اسم .arabix"
        description="الاسم يُوحّد ويُتحقق منه محليًا بنفس قواعد العقد، ثم تُقرأ حالته من السجل مباشرة."
      />

      <div className="card">
        <SearchForm initial={query} autoFocus={query.length === 0} />
      </div>

      {!isConfigured ? (
        <Alert tone="warning" title="لا توجد عقود في هذا البناء">
          القراءات تحتاج عنوان السجل وعنوان المسجّل في متغيرات البيئة. بدونها لا يمكن الحكم على توفّر أي اسم.
        </Alert>
      ) : null}

      {query.length === 0 ? (
        <div className="card card-flat">
          <p className="muted small">
            جرّب <span className="mono">doctor.arabix</span> أو <span className="mono">shop.arabix</span>. الأسماء
            المسموحة: a-z و0-9 والشرطة الداخلية، من 3 إلى 63 حرفًا.
          </p>
        </div>
      ) : (
        <NameLookup input={input} />
      )}
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="card">
          <SkeletonRows rows={4} />
        </div>
      }
    >
      <SearchView />
    </Suspense>
  );
}
