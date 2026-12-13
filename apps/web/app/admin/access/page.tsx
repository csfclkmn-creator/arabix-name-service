"use client";

import { AdminGate, AddressList, GovernanceFooter, IdentityChip, OperationRow, Provenance } from "../../../components/admin";
import { Alert, Badge, Empty, PageHeader, SkeletonRows, Stat } from "../../../components/ui";
import { useWallet } from "../../../components/wallet";
import { ADMIN_LIMITS, ADMIN_POWERS } from "../../../lib/admin";
import { adminDeployment } from "../../../lib/admin-config";
import { useAdminIdentity, useGovernance } from "../../../lib/admin-hooks";
import { formatDateTime } from "../../../lib/format";

const HOLDER_LABELS = { owner: "المالك (timelock)", operator: "دور المشغّل", treasurer: "دور أمين الخزنة" } as const;

export default function AdminAccessPage() {
  const { address } = useWallet();
  const identity = useAdminIdentity(address);
  const governance = useGovernance();

  const data = governance.data;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <PageHeader
        eyebrow="الإدارة"
        title="الأدوار والحوكمة"
        description="من يملك كل صلاحية، وما الذي تقيّده، وكيف يُنفَّذ التغيير الحسّاس. كل هذا مقروء من السلسلة: سجل الأدوار، والـ timelock، والـ multisig الذي يقترح عليه."
        actions={identity.identity === "none" ? undefined : <IdentityChip identity={identity.identity} />}
      />

      <AdminGate>
        {governance.isPending ? (
          <div className="card">
            <SkeletonRows rows={5} />
          </div>
        ) : governance.isError || data === undefined ? (
          <Alert tone="danger" title="تعذّرت قراءة حالة الحوكمة">
            <span className="mono">
              {governance.error instanceof Error ? governance.error.message : "قراءة غير متاحة"}
            </span>
          </Alert>
        ) : (
          <>
            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>الأدوار</h2>
                <Provenance source="chain" block={data.blockNumber} />
              </div>
              <div className="grid-3">
                <div className="card stack" style={{ gap: 8 }}>
                  <strong>تغييرات السياسة</strong>
                  <p className="small" style={{ margin: 0 }}>
                    لا يوجد دور مفوَّض يغيّر فترة السماح أو طول الاسم أو الأسعار أو عمولة السوق. هذه كلها
                    بيد المالك، أي الـ timelock، فلا تنفَّذ إلا بعد جدولة ومهلة.
                  </p>
                  <span className="tiny muted">القرار لمصلحة الشفافية: تغيير سعري لا يحدث في معاملة واحدة.</span>
                </div>
                <div className="card stack" style={{ gap: 8 }}>
                  <strong>أمناء الخزنة</strong>
                  <AddressList addresses={data.treasurers} empty="لا أحد يحمل هذا الدور" />
                  <p className="tiny muted" style={{ margin: 0 }}>
                    يسحبون الرسوم المتراكمة فقط، بمقدار ما تحتفظ به الخزنة، ولا يغيّرون أي إعداد.
                  </p>
                </div>
                <div className="card stack" style={{ gap: 8 }}>
                  <strong>مالك سجل الأدوار</strong>
                  <AddressList addresses={data.roleOwner === null ? [] : [data.roleOwner]} empty="—" />
                  <p className="tiny muted" style={{ margin: 0 }}>
                    في الإعداد الإنتاجي هذا هو الـ timelock نفسه: لا يستطيع أحد منح نفسه دورًا بلا مهلة
                    معلنة.
                  </p>
                </div>
              </div>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>الـ timelock والـ multisig</h2>
                <Provenance source="chain" block={data.blockNumber} />
              </div>
              <div className="grid-3">
                <div className="card card-tight">
                  <Stat
                    label="مهلة الـ timelock"
                    value={`${(Number(data.minDelay) / 3600).toFixed(1)} ساعة`}
                    hint={data.minDelay === 0n ? "بلا مهلة — إعداد غير إنتاجي" : "كل تغيير حسّاس ينتظرها"}
                  />
                </div>
                <div className="card card-tight">
                  <Stat
                    label="عتبة الـ multisig"
                    value={data.multisigThreshold === null ? "—" : `${data.multisigThreshold} من ${data.multisigOwners.length}`}
                    hint={data.multisig === null ? "لا multisig مُهيّأ" : "التوقيعات المطلوبة للاقتراح"}
                  />
                </div>
                <div className="card card-tight">
                  <Stat label="عمليات مجدولة" value={data.operations.length.toString()} hint="من سجلات الـ timelock" />
                </div>
              </div>
              {data.multisig === null ? null : (
                <div className="card stack" style={{ gap: 8 }}>
                  <strong>موقّعو الـ multisig</strong>
                  <AddressList addresses={data.multisigOwners} empty="تعذّرت قراءة القائمة" />
                </div>
              )}
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <div className="between">
                <h2 style={{ fontSize: "1.1rem", margin: 0 }}>سجل عمليات الـ timelock</h2>
                <Provenance source="indexed" block={data.blockNumber} note="CallScheduled / CallExecuted / Cancelled" />
              </div>
              <div className="card" style={{ padding: 0, overflow: "hidden" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>المعرّف</th>
                      <th>العقد الهدف</th>
                      <th>الحالة</th>
                      <th>وقت التنفيذ</th>
                      <th>بالنسبة لوقت السلسلة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.operations.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="small muted">
                          لم تُجدول أي عملية بعد.
                        </td>
                      </tr>
                    ) : (
                      data.operations.map((operation) => (
                        <OperationRow
                          key={operation.id}
                          id={operation.id}
                          state={operation.state}
                          readyAt={operation.readyAt}
                          now={data.now}
                          target={operation.target}
                        />
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="tiny muted">
                وقت السلسلة الآن: {formatDateTime(data.now)}. العملية تظهر هنا فور جدولتها، قبل أن تصبح قابلة
                للتنفيذ، وهذا هو معنى الشفافية: أي تغيير حسّاس مرئي قبل وقوعه.
              </p>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <h2 style={{ fontSize: "1.1rem", margin: 0 }}>جدول الصلاحيات</h2>
              <div className="card" style={{ padding: 0, overflow: "hidden" }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>العقد</th>
                      <th>الدالة</th>
                      <th>من يملكها</th>
                      <th>الحدّ المفروض في العقد</th>
                      <th>ما تغيّره</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ADMIN_POWERS.map((power) => (
                      <tr key={`${power.contract}.${power.fn}`}>
                        <td className="mono tiny" dir="ltr">
                          {power.contract}
                        </td>
                        <td className="mono tiny" dir="ltr">
                          {power.fn}
                        </td>
                        <td>
                          <Badge tone={power.holder === "owner" ? "info" : "neutral"}>{HOLDER_LABELS[power.holder]}</Badge>
                        </td>
                        <td className="small">{power.bound}</td>
                        <td className="small muted">{power.effect}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <h2 style={{ fontSize: "1.1rem", margin: 0 }}>ما لا تستطيع أي صلاحية فعله</h2>
              <div className="card">
                <ul className="stack" style={{ gap: 8, margin: 0, paddingInlineStart: 18 }}>
                  {ADMIN_LIMITS.map((limit) => (
                    <li key={limit} className="small">
                      {limit}
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            <section className="stack" style={{ gap: 10 }}>
              <h2 style={{ fontSize: "1.1rem", margin: 0 }}>سجل التدقيق</h2>
              <div className="card stack" style={{ gap: 8 }}>
                <p className="small" style={{ margin: 0 }}>
                  كل صلاحية في هذه الصفحة تُنفَّذ بمعاملة على السلسلة، ولكل منها حدث: تغيير الأدوار، تغيير
                  الإعدادات، جدولة عملية وتنفيذها في الـ timelock، وحركات الخزنة. هذا هو سجل التدقيق الكامل
                  المتاح، وهو مبني على السلسلة ويمكن لأي طرف إعادة قراءته.
                </p>
                <p className="small muted" style={{ margin: 0 }}>
                  لا يوجد سجل تدقيق لما لا يحدث: هذه اللوحة لا تنفّذ أي إجراء إداري من الخادم، ولا تحتفظ
                  بمفاتيح، فليس هناك فعل خارج السلسلة يمكن تسجيله أو ادّعاء وجوده.
                </p>
              </div>
            </section>

            {adminDeployment === null ? (
              <Empty title="لا عناوين إدارة">لم تُضبط عناوين سجل الأدوار والـ timelock.</Empty>
            ) : null}
            <GovernanceFooter />
          </>
        )}
      </AdminGate>
    </div>
  );
}
