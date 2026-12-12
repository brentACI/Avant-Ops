"use server";

import { refresh } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { getFiles, getShopify } from "@/lib/services";
import { MAX_FILE_BYTES, safeName, validPath } from "@/lib/files";
import { saveRecord } from "@/lib/records";
import { bills, licenseDeals, products, vendors } from "@/schema/db";
import { readBills } from "@/lib/bills";
import { cogsMap, dealSkus, fetchRoyaltyLines, newDealId, periodRange, readDeals, royaltyBill, royaltyReport } from "@/lib/licensing";
import { todayIso } from "@/lib/forms";

export interface LicResult {
  ok: boolean;
  message: string;
  at?: number;
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const pct = (v: FormDataEntryValue | null) => Number(String(v ?? "").replace("%", "").trim());

const DOC_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp|heic)|application\/(msword|vnd\.openxmlformats-officedocument\.[\w.]+)|text\/plain)$/;

/** Adds a deal: licensor (a vendor), SKU or family, % of net sales, optional dates. */
export async function addDealAction(_prev: LicResult | null, form: FormData): Promise<LicResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow Finance changes." };
  const licensor = String(form.get("licensor") ?? "").trim();
  const sku = String(form.get("sku") ?? "").trim().toUpperCase();
  const rate = pct(form.get("ratePct"));
  const startDate = String(form.get("startDate") ?? "").trim();
  const endDate = form.get("noEnd") ? "" : String(form.get("endDate") ?? "").trim();
  if (!licensor || !sku) return { ok: false, message: "Pick the licensor and the SKU or family." };
  if (!(rate > 0 && rate <= 100)) return { ok: false, message: "The royalty is a percentage between 0 and 100." };
  if (endDate && startDate && endDate < startDate) return { ok: false, message: "The end date is before the start date." };
  // The signed contract can come with the new deal (Brent, 2026-12-12: no upload when adding, on the phone).
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  const bad = files.find((f) => !DOC_TYPES.test(f.type) || f.size > MAX_FILE_BYTES);
  if (bad) return { ok: false, message: `${bad.name} isn't a PDF, image, Word or text file under 15 MB.` };
  const store = files.length ? getFiles() : null;
  if (files.length && !store) return { ok: false, message: "File storage isn't set up yet (SETUP §11). Add the deal without the file." };
  try {
    const db = getDb();
    await db.ensureTables([licenseDeals]);
    const vendorNames = (await db.readTable(vendors)).map((r) => String(r.values.name ?? "").trim());
    if (!vendorNames.includes(licensor)) return { ok: false, message: `${licensor} isn't in Vendors. Add them there first (Wise pays them from their vendor row).` };
    const now = new Date();
    const id = newDealId(now);
    await db.appendRows(licenseDeals, [
      { id, licensor, sku, ratePct: rate, startDate: startDate || null, endDate: endDate || null, note: String(form.get("note") ?? "").trim() || null, createdAt: now.toISOString(), createdBy: user.name ?? user.email },
    ]);
    let saved = 0;
    try {
      for (const f of files) {
        await store!.put(`licensing/${id}/${safeName(f.name)}`, Buffer.from(await f.arrayBuffer()), f.type);
        saved++;
      }
    } catch (e) {
      refresh();
      return { ok: false, message: `Deal added, but the file didn't save (${msg(e)}). Add it from the deal's page.`, at: Date.now() };
    }
    refresh();
    return { ok: true, message: `Deal added: ${licensor}, ${rate}% of net sales on ${sku}.${saved ? ` ${saved} file${saved === 1 ? "" : "s"} saved.` : ""}`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't add the deal: ${msg(e)}` };
  }
}

/** Changes a deal's rate, dates or note. */
export async function editDealAction(_prev: LicResult | null, form: FormData): Promise<LicResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow Finance changes." };
  const id = String(form.get("id") ?? "");
  const rate = pct(form.get("ratePct"));
  if (!(rate > 0 && rate <= 100)) return { ok: false, message: "The royalty is a percentage between 0 and 100." };
  try {
    const db = getDb();
    const deal = (await readDeals(db)).find((d) => d.id === id);
    if (!deal?.record) return { ok: false, message: "That deal isn't there any more." };
    await saveRecord(db, user.email, licenseDeals, deal.record, {
      ratePct: rate,
      startDate: String(form.get("startDate") ?? "").trim() || null,
      endDate: form.get("noEnd") ? null : String(form.get("endDate") ?? "").trim() || null,
      note: String(form.get("note") ?? "").trim() || null,
    });
    refresh();
    return { ok: true, message: "Deal saved.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't save: ${msg(e)}` };
  }
}

/** Puts the period's royalty for a deal into Invoices to pay, where it becomes a Wise draft like any bill. */
export async function royaltyBillAction(_prev: LicResult | null, form: FormData): Promise<LicResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow Finance changes." };
  const id = String(form.get("id") ?? "");
  const period = periodRange(String(form.get("period") ?? ""), todayIso());
  if (period.to >= todayIso()) return { ok: false, message: `${period.label} isn't over yet. Add the bill once it ends.` };
  try {
    const db = getDb();
    const [deals, prods, vendorRows, existing] = await Promise.all([readDeals(db), db.readTableIfExists(products), db.readTable(vendors), readBills(db).catch(() => [])]);
    const deal = deals.find((d) => d.id === id);
    if (!deal) return { ok: false, message: "That deal isn't there any more." };
    if (existing.some((b) => b.id === `ROY-${deal.id}-${period.key}`)) return { ok: false, message: `The ${period.label} royalty for ${deal.licensor} is already in Invoices to pay.` };
    const skus = dealSkus(deal, prods.map((p) => String(p.values.sku ?? "")));
    const lines = await fetchRoyaltyLines(getShopify(), period.from, period.to, skus);
    const [r] = royaltyReport([deal], lines, cogsMap(prods.map((p) => p.values)));
    if (!(r.royalty > 0)) return { ok: false, message: `No royalty owed for ${period.label} (net sales $${r.net.toFixed(2)}).` };
    const recipient = String(vendorRows.find((v) => String(v.values.name ?? "").trim() === deal.licensor)?.values.wiseRecipient ?? "");
    await db.ensureTables([bills]);
    await db.appendRows(bills, [royaltyBill(r, period, recipient, user.name ?? user.email)]);
    refresh();
    return { ok: true, message: `$${r.royalty.toFixed(2)} royalty for ${period.label} added to Invoices to pay.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't add the bill: ${msg(e)}` };
  }
}


/** Attaches the signed contract or other papers to a deal (file storage, licensing/<deal>/). */
export async function uploadDealFilesAction(_prev: LicResult | null, form: FormData): Promise<LicResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow Finance changes." };
  const id = String(form.get("id") ?? "");
  if (!/^[\w-]+$/.test(id)) return { ok: false, message: "Which deal?" };
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return { ok: false, message: "Pick a file first." };
  const bad = files.find((f) => !DOC_TYPES.test(f.type) || f.size > MAX_FILE_BYTES);
  if (bad) return { ok: false, message: `${bad.name} isn't a PDF, image, Word or text file under 15 MB.` };
  const store = getFiles();
  if (!store) return { ok: false, message: "File storage isn't set up yet (SETUP §11)." };
  try {
    for (const f of files) await store.put(`licensing/${id}/${safeName(f.name)}`, Buffer.from(await f.arrayBuffer()), f.type);
    refresh();
    return { ok: true, message: `Saved ${files.length} file${files.length === 1 ? "" : "s"}.`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't save: ${msg(e)}` };
  }
}

/** Removes one file from a deal (after a confirm on the page). */
export async function removeDealFileAction(_prev: LicResult | null, form: FormData): Promise<LicResult> {
  const user = await getCurrentUser("finance.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow Finance changes." };
  const path = String(form.get("path") ?? "");
  if (!path.startsWith("licensing/") || !validPath(path)) return { ok: false, message: "Unknown file." };
  const store = getFiles();
  if (!store) return { ok: false, message: "File storage isn't set up yet." };
  try {
    await store.remove(path);
    refresh();
    return { ok: true, message: "Removed.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't remove: ${msg(e)}` };
  }
}
