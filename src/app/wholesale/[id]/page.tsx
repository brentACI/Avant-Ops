import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { SHOP_EDITABLE_FIELDS, SHOP_STATUSES, shops } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { readSettings } from "@/lib/records";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { fmtMoney } from "@/lib/po";
import { addDays, followUpDays, isEuShop, isFollowUpDue, parseSampleKit, sampleAddress } from "@/lib/sales";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";
import { ExternalLink, webUrl } from "@/components/ExternalLink";
import { LogTouchForm, RefreshShopifyButton, SampleBoxForm } from "@/components/SalesForms";

export const metadata: Metadata = { title: "Shop" };

export default function ShopPage({ params }: PageProps<"/wholesale/[id]">) {
  return (
    <section>
      <p><Link href="/wholesale" className="back">← All shops</Link></p>
      <Suspense fallback={<p className="muted">Loading shop…</p>}>
        <Shop params={params} />
      </Suspense>
    </section>
  );
}

const CUSTOMER_URL = "https://admin.shopify.com/store/c75c99-4/customers/";

async function Shop({ params }: { params: PageProps<"/wholesale/[id]">["params"] }) {
  const user = await getCurrentUser("outreach.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const id = decodeURIComponent((await params).id);
  let rows, settings: Record<string, string>;
  try {
    const db = getDb();
    [rows, { values: settings }] = await Promise.all([db.readTableIfExists(shops), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const shop = rows.find((r) => r.values.id === id);
  if (!shop) return <p className="error">No shop with id {id}.</p>;
  const v = shop.values;
  await io(); // today's date
  const today = todayIso(reportTimeZone());
  const canEdit = user.can("outreach.edit");
  const { address, missing } = sampleAddress(v);
  const kit = parseSampleKit(settings["sales.sampleKit"] ?? "");
  const shipTo = address
    ? [address.company, `${address.firstName ?? ""} ${address.lastName ?? ""}`.trim(), address.address1, [address.city, address.provinceCode, address.zip].filter(Boolean).join(" "), address.countryCode].filter(Boolean).join(", ") + (isEuShop(v) ? " (ships from NL)" : "")
    : "";
  const customerId = String(v.shopifyCustomerId ?? "").split("/").pop();
  return (
    <>
      <div className="page-head">
        <h1>{String(v.name)}</h1>
        <span className={`pill shop-${String(v.status ?? "").toLowerCase().replace(/[^a-z]+/g, "-")}`}>{String(v.status ?? "")}</span>
        {webUrl(v.website) && <span className="head-link"><ExternalLink url={v.website} label="Website" /></span>}
      </div>
      <div className="sales-facts">
        <span><strong>{v.totalOrders ?? 0}</strong> orders</span>
        <span><strong>{fmtMoney(v.totalSpent ?? 0)}</strong> spent</span>
        <span>Last touch <strong>{String(v.lastTouch ?? "—")}</strong></span>
        <span className={isFollowUpDue(v, today) ? "overdue-link" : ""}>Follow up <strong>{String(v.followUp ?? "—")}</strong></span>
        <span>Sample <strong>{String(v.sampleSent ?? (v.sampleOrder ? "sent" : "not sent"))}</strong>{v.sampleOrder ? ` (${v.sampleOrder})` : ""}{v.sampleStatus ? `: ${v.sampleStatus}${v.sampleDelivered ? ` ${v.sampleDelivered}` : ""}` : ""}</span>
        {customerId && <a href={CUSTOMER_URL + customerId} target="_blank" rel="noreferrer">Shopify customer ↗</a>}
        {canEdit && <RefreshShopifyButton id={id} label="Update from Shopify" />}
      </div>
      {canEdit && (
        <div className="sales-actions">
          <LogTouchForm id={id} status={String(v.status ?? "Not Contacted")} statuses={SHOP_STATUSES} nextAction={String(v.nextAction ?? "")} defaultFollowUp={addDays(today, followUpDays(settings))} />
          <SampleBoxForm
            id={id}
            shopName={String(v.name)}
            kit={kit.items.map((i) => `${i.qty} × ${i.sku}`)}
            shipTo={shipTo}
            sentBefore={v.sampleOrder ? `${v.sampleOrder}${v.sampleSent ? `, ${v.sampleSent}` : ""}` : ""}
            pendingDraft={!!v.sampleDraftId}
            problem={[...(missing.length ? [`Add the shop's ${missing.join(", ")} below first.`] : []), ...kit.problems].join(" ")}
          />
        </div>
      )}
      <RecordForm mode="edit" table="shops" id={id} rowNumber={shop.rowNumber} values={v} fields={fieldDefs(shops, SHOP_EDITABLE_FIELDS)} readOnly={!canEdit} />
    </>
  );
}
