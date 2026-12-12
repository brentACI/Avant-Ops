/**
 * Database migrations, in order. Each runs once, in a transaction, and is recorded in
 * schema_migrations (see pg-mirror.ts). Never edit a migration that has shipped: add a new one.
 * A schema column added later needs an "alter table … add column if not exists …" migration;
 * tests/pg-schema.test.ts fails until it has one.
 */
export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: "0001_init",
    // Generated 2026-12-11 from DB_TABLES with createTableSql (src/lib/pg-schema.ts).
    sql: `
create table if not exists "users" (
  "_sheet_row" integer,
  "email" text,
  "name" text,
  "roles" text,
  "active" text,
  "added_by" text,
  "added_at" text,
  "title" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "users_identity" on "users" ("email");

create table if not exists "user_prefs" (
  "_sheet_row" integer,
  "email" text,
  "key" text,
  "value" text,
  "updated_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "user_prefs_identity" on "user_prefs" ("email", "key");

create table if not exists "role_access" (
  "_sheet_row" integer,
  "role" text,
  "area" text,
  "access" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "role_access_identity" on "role_access" ("role", "area");

create table if not exists "cs_tickets" (
  "_sheet_row" integer,
  "id" text,
  "status" text,
  "priority" text,
  "category" text,
  "customer_name" text,
  "customer_email" text,
  "order_name" text,
  "title" text,
  "thread_id" text,
  "received_at" text,
  "updated_at" text,
  "updated_by" text,
  "closed_at" text,
  "data" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "cs_tickets_identity" on "cs_tickets" ("id");

create table if not exists "products" (
  "_sheet_row" integer,
  "sku" text,
  "name" text,
  "status" text,
  "unit_barcode" text,
  "case_qty" double precision,
  "case_id_barcode" text,
  "primary_vendor" text,
  "subvendors" text,
  "lead_time_days" double precision,
  "unit_cost" double precision,
  "shipping_cost_estimate" double precision,
  "cogs" double precision,
  "vendor_cost_notes" text,
  "retail_price" double precision,
  "mold_fee" double precision,
  "country_of_origin" text,
  "hs_code" text,
  "customs_description" text,
  "weight_lbs" double precision,
  "height_in" double precision,
  "width_in" double precision,
  "length_in" double precision,
  "launch_group" text,
  "launch_checklist" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "products_identity" on "products" ("sku");

create table if not exists "vendors" (
  "_sheet_row" integer,
  "name" text,
  "capabilities" text,
  "contact_name" text,
  "email" text,
  "phone" text,
  "address_english" text,
  "address_chinese" text,
  "payment_terms" text,
  "notes" text,
  "website" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "vendors_identity" on "vendors" ("name");

create table if not exists "po_lines" (
  "_sheet_row" integer,
  "line_id" text,
  "po_number" text,
  "sku" text,
  "status" text,
  "vendor" text,
  "product_name" text,
  "unit_barcode" text,
  "case_qty" double precision,
  "case_id_barcode" text,
  "us_qty" double precision,
  "nl_qty" double precision,
  "office_qty" double precision,
  "unit_cost" double precision,
  "shipping_cost" double precision,
  "lead_time_days" double precision,
  "shipping_method" text,
  "date_created" date,
  "last_updated" date,
  "updated_by" text,
  "notes" text,
  "expected_override" date,
  "us_received" double precision,
  "nl_received" double precision,
  "office_received" double precision,
  "received_date" date,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "po_lines_identity" on "po_lines" ("line_id");

create table if not exists "inventory_inputs" (
  "_sheet_row" integer,
  "sku" text,
  "us_pre_books" double precision,
  "nl_pre_books" double precision,
  "order_multiple" double precision,
  "notes" text,
  "updated_at" date,
  "updated_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "inventory_inputs_identity" on "inventory_inputs" ("sku");

create table if not exists "shopify_inventory" (
  "_sheet_row" integer,
  "sku" text,
  "name" text,
  "status" text,
  "us_available" double precision,
  "nl_available" double precision,
  "us_sales90" double precision,
  "nl_sales90" double precision,
  "other_sales90" double precision,
  "updated_at" text,
  "synced_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "shopify_inventory_identity" on "shopify_inventory" ("sku");

create table if not exists "reports" (
  "_sheet_row" integer,
  "id" text,
  "kind" text,
  "period" text,
  "created_at" text,
  "emailed_to" text,
  "data" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "reports_identity" on "reports" ("id");

create table if not exists "notes" (
  "_sheet_row" integer,
  "id" text,
  "title" text,
  "category" text,
  "body" text,
  "updated_at" date,
  "updated_by" text,
  "assigned_role" text,
  "repeats" text,
  "archived_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "notes_identity" on "notes" ("id");

create table if not exists "product_issues" (
  "_sheet_row" integer,
  "id" text,
  "sku" text,
  "title" text,
  "priority" text,
  "status" text,
  "assigned_role" text,
  "details" text,
  "created_at" date,
  "created_by" text,
  "closed_at" date,
  "updated_at" date,
  "updated_by" text,
  "source" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "product_issues_identity" on "product_issues" ("id");

create table if not exists "issue_comments" (
  "_sheet_row" integer,
  "issue_id" text,
  "at" text,
  "by" text,
  "text" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "issue_comments_identity" on "issue_comments" ("issue_id", "at", "by");

create table if not exists "product_notes" (
  "_sheet_row" integer,
  "id" text,
  "family" text,
  "topic" text,
  "at" text,
  "by" text,
  "by_email" text,
  "text" text,
  "edited_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "product_notes_identity" on "product_notes" ("id");

create table if not exists "marketing_weekly" (
  "_sheet_row" integer,
  "week_start" text,
  "retail_sales" double precision,
  "retail_orders" double precision,
  "first_time_customers" double precision,
  "aov" double precision,
  "reels" double precision,
  "photos" double precision,
  "emails" double precision,
  "fb_reach" double precision,
  "ig_reach" double precision,
  "ad_spend" double precision,
  "roas" double precision,
  "md_cost" double precision,
  "hardware" double precision,
  "talent" double precision,
  "notes" text,
  "submitted_at" text,
  "submitted_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "marketing_weekly_identity" on "marketing_weekly" ("week_start");

create table if not exists "shops" (
  "_sheet_row" integer,
  "id" text,
  "name" text,
  "region" text,
  "destination" text,
  "focus" text,
  "tier" text,
  "status" text,
  "last_touch" date,
  "next_action" text,
  "follow_up" date,
  "sample_sent" date,
  "sample_order" text,
  "sample_order_id" text,
  "sample_status" text,
  "sample_delivered" date,
  "sample_tracking" text,
  "sample_draft_id" text,
  "buyer" text,
  "email" text,
  "billing_email" text,
  "phone" text,
  "website" text,
  "street" text,
  "city" text,
  "state" text,
  "postal_code" text,
  "country" text,
  "tax_notes" text,
  "notes" text,
  "shopify_customer_id" text,
  "total_orders" double precision,
  "total_spent" double precision,
  "shopify_checked_at" text,
  "updated_at" date,
  "updated_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "shops_identity" on "shops" ("id");

create table if not exists "feedback" (
  "_sheet_row" integer,
  "id" text,
  "at" text,
  "kind" text,
  "text" text,
  "page" text,
  "by" text,
  "by_email" text,
  "status" text,
  "note" text,
  "updated_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "feedback_identity" on "feedback" ("id");

create table if not exists "cogs_history" (
  "_sheet_row" integer,
  "timestamp" text,
  "sku" text,
  "product_name" text,
  "previous_cogs" double precision,
  "new_cogs" double precision,
  "notes" text,
  "changed_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "cogs_history_identity" on "cogs_history" ("timestamp", "sku");

create table if not exists "settings" (
  "_sheet_row" integer,
  "key" text,
  "value" text,
  "description" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "settings_identity" on "settings" ("key");

create table if not exists "change_log" (
  "_sheet_row" integer,
  "timestamp" text,
  "user" text,
  "table" text,
  "record_id" text,
  "field" text,
  "old_value" text,
  "new_value" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "change_log_identity" on "change_log" ("timestamp", "record_id", "field");

create table if not exists "job_runs" (
  "_sheet_row" integer,
  "started_at" text,
  "job" text,
  "trigger" text,
  "status" text,
  "seconds" double precision,
  "summary" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "job_runs_identity" on "job_runs" ("started_at", "job");
`,
  },
{
    id: "0002_text_dates",
    // Date columns become text: some hold full timestamps, and the copy must be lossless.
    sql: `
alter table "po_lines" alter column "date_created" type text using "date_created"::text;
alter table "po_lines" alter column "last_updated" type text using "last_updated"::text;
alter table "po_lines" alter column "expected_override" type text using "expected_override"::text;
alter table "po_lines" alter column "received_date" type text using "received_date"::text;
alter table "inventory_inputs" alter column "updated_at" type text using "updated_at"::text;
alter table "notes" alter column "updated_at" type text using "updated_at"::text;
alter table "product_issues" alter column "created_at" type text using "created_at"::text;
alter table "product_issues" alter column "closed_at" type text using "closed_at"::text;
alter table "product_issues" alter column "updated_at" type text using "updated_at"::text;
alter table "shops" alter column "last_touch" type text using "last_touch"::text;
alter table "shops" alter column "follow_up" type text using "follow_up"::text;
alter table "shops" alter column "sample_sent" type text using "sample_sent"::text;
alter table "shops" alter column "sample_delivered" type text using "sample_delivered"::text;
alter table "shops" alter column "updated_at" type text using "updated_at"::text;
`,
  },
  {
    id: "0003_feedback_files",
    sql: `alter table "feedback" add column if not exists "files" text;`,
  },
  {
    id: "0004_shiphero_po",
    sql: `alter table "po_lines" add column if not exists "shiphero_po" text;`,
  },
  {
    id: "0005_po_events",
    sql: `
create table if not exists "po_events" (
  "_sheet_row" integer,
  "id" text,
  "po_number" text,
  "step" text,
  "date" text,
  "amount" double precision,
  "currency" text,
  "fees" double precision,
  "tracking" text,
  "note" text,
  "by" text,
  "created_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "po_events_identity" on "po_events" ("id");
`,
  },
  {
    id: "0006_fulfillment_invoice_lines",
    sql: `
create table if not exists "fulfillment_invoice_lines" (
  "_sheet_row" integer,
  "id" text,
  "warehouse" text,
  "invoice_number" text,
  "invoice_date" text,
  "line_no" double precision,
  "description" text,
  "quantity" double precision,
  "unit_price" double precision,
  "amount" double precision,
  "currency" text,
  "category" text,
  "order_ref" text,
  "source" text,
  "gmail_id" text,
  "imported_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "fulfillment_invoice_lines_identity" on "fulfillment_invoice_lines" ("id");
`,
  },
  {
    id: "0007_monthly_reports",
    sql: `
create table if not exists "monthly_reports" (
  "_sheet_row" integer,
  "month" text,
  "status" text,
  "data" text,
  "takeaways" text,
  "built_at" text,
  "finalized_at" text,
  "finalized_by" text,
  "emailed_to" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "monthly_reports_identity" on "monthly_reports" ("month");
`,
  },
  {
    // Which tables live in the database (see src/lib/pg-routing.ts; also created on first read).
    id: "0008_db_routing",
    sql: `
create table if not exists "db_routing" (
  "key" text primary key,
  "value" text not null default '',
  "updated_at" timestamptz not null default now(),
  "updated_by" text
);
`,
  },
  {
    id: "0009_my_gmail",
    sql: `
create table if not exists "my_gmail" (
  "_sheet_row" integer,
  "thread_id" text,
  "status" text,
  "bucket" text,
  "from" text,
  "subject" text,
  "summary" text,
  "suggestion" text,
  "draft" text,
  "received_at" text,
  "last_message_id" text,
  "done_note" text,
  "updated_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "my_gmail_identity" on "my_gmail" ("thread_id");
`,
  },
  {
    id: "0010_my_gmail_remind",
    sql: `alter table "my_gmail" add column if not exists "remind_at" text;`,
  },
  {
    id: "0011_fulfillment_charges",
    sql: `
create table if not exists "fulfillment_charges" (
  "_sheet_row" integer,
  "id" text,
  "warehouse" text,
  "invoice_number" text,
  "charge_date" text,
  "category" text,
  "description" text,
  "order_ref" text,
  "country" text,
  "amount" double precision,
  "currency" text,
  "source_file" text,
  "gmail_id" text,
  "imported_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "fulfillment_charges_identity" on "fulfillment_charges" ("id");
`,
  },
  {
    id: "0012_po_freeze",
    sql: `
alter table "po_lines" add column if not exists "ordered_date" text;
alter table "po_lines" add column if not exists "expected_at_order" text;
alter table "po_lines" add column if not exists "lead_time_at_order" double precision;
alter table "po_lines" add column if not exists "unit_cost_at_order" double precision;
alter table "po_lines" add column if not exists "first_received_date" text;
`,
  },
  {
    id: "0013_target_launch",
    sql: `alter table "products" add column if not exists "target_launch" text;`,
  },
  {
    id: "0014_fix_on_next_po",
    sql: `update "product_issues" set "priority" = 'Fix on Next PO' where "priority" = 'Fix Soon';`,
  },
  {
    id: "0015_note_repeat_on",
    sql: `alter table "notes" add column if not exists "repeat_on" text;`,
  },
  {
    id: "0016_po_suggestions",
    sql: `
create table if not exists "po_suggestions" (
  "_sheet_row" integer,
  "id" text,
  "po_number" text,
  "step" text,
  "date" text,
  "amount" double precision,
  "currency" text,
  "tracking" text,
  "note" text,
  "vendor" text,
  "from" text,
  "subject" text,
  "thread_id" text,
  "message_id" text,
  "status" text,
  "created_at" text,
  "decided_by" text,
  "decided_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "po_suggestions_identity" on "po_suggestions" ("id");
`,
  },
  {
    id: "0017_bills",
    sql: `
alter table "vendors" add column if not exists "wise_recipient" text;
create table if not exists "bills" (
  "_sheet_row" integer,
  "id" text,
  "kind" text,
  "payee" text,
  "po_number" text,
  "invoice_number" text,
  "invoice_date" text,
  "due_date" text,
  "amount" double precision,
  "currency" text,
  "status" text,
  "wise_recipient" text,
  "wise_quote" text,
  "wise_transfer" text,
  "wise_status" text,
  "source_amount" double precision,
  "source_currency" text,
  "note" text,
  "source" text,
  "gmail_id" text,
  "created_at" text,
  "created_by" text,
  "drafted_at" text,
  "drafted_by" text,
  "paid_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "bills_identity" on "bills" ("id");
`,
  },
  {
    id: "0018_product_note_photos",
    sql: `
alter table "product_notes" add column if not exists "photos" text;
`,
  },
  {
    id: "0019_license_deals",
    sql: `
create table if not exists "license_deals" (
  "_sheet_row" integer,
  "id" text,
  "licensor" text,
  "sku" text,
  "rate_pct" double precision,
  "start_date" text,
  "end_date" text,
  "note" text,
  "created_at" text,
  "created_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "license_deals_identity" on "license_deals" ("id");
`,
  },
  {
    id: "0020_bill_statements",
    sql: `
alter table "bills" add column if not exists "detail" text;
alter table "bills" add column if not exists "notified_at" text;
`,
  },
  {
    id: "0021_launch_sales_window",
    sql: `
alter table "shopify_inventory" add column if not exists "sales_start" text;
alter table "shopify_inventory" add column if not exists "sales_days" double precision;
`,
  },
  {
    id: "0022_shipment_tracking",
    sql: `
create table if not exists "shipment_tracking" (
  "_sheet_row" integer,
  "number" text,
  "kind" text,
  "ref" text,
  "carrier" text,
  "carrier_code" double precision,
  "status" text,
  "sub_status" text,
  "last_event" text,
  "last_event_at" text,
  "last_location" text,
  "eta_from" text,
  "eta_to" text,
  "delivered_at" text,
  "events" text,
  "problem" text,
  "registered_at" text,
  "updated_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "shipment_tracking_identity" on "shipment_tracking" ("number");
`,
  },
  {
    id: "0023_marketing_content",
    // Content Cards, Content Comments, Shoots, Shoot Items, To-dos (Marketing content tools), from createTableSql.
    sql: `
create table if not exists "content_cards" (
  "_sheet_row" integer,
  "id" text,
  "title" text,
  "type" text,
  "stage" text,
  "theme" text,
  "details" text,
  "media_link" text,
  "post_date" text,
  "owner" text,
  "submitted_by" text,
  "submitted_at" text,
  "approved_by" text,
  "approved_at" text,
  "changes_by" text,
  "changes_note" text,
  "posted_at" text,
  "created_at" text,
  "created_by" text,
  "updated_at" text,
  "updated_by" text,
  "source" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "content_cards_identity" on "content_cards" ("id");

create table if not exists "content_comments" (
  "_sheet_row" integer,
  "card_id" text,
  "at" text,
  "by" text,
  "text" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "content_comments_identity" on "content_comments" ("card_id", "at", "by");

create table if not exists "shoots" (
  "_sheet_row" integer,
  "id" text,
  "name" text,
  "date" text,
  "location" text,
  "crew" text,
  "notes" text,
  "status" text,
  "created_at" text,
  "created_by" text,
  "updated_at" text,
  "updated_by" text,
  "source" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "shoots_identity" on "shoots" ("id");

create table if not exists "shoot_items" (
  "_sheet_row" integer,
  "id" text,
  "shoot_id" text,
  "list" text,
  "group" text,
  "text" text,
  "position" double precision,
  "done_at" text,
  "done_by" text,
  "card_id" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "shoot_items_identity" on "shoot_items" ("id");

create table if not exists "to_dos" (
  "_sheet_row" integer,
  "id" text,
  "text" text,
  "owner" text,
  "due" text,
  "repeats" text,
  "notes" text,
  "status" text,
  "done_at" text,
  "done_by" text,
  "source" text,
  "created_at" text,
  "created_by" text,
  "updated_at" text,
  "updated_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "to_dos_identity" on "to_dos" ("id");
`,
  },
  {
    id: "0024_qb_transactions",
    // Finance → Transactions: the QuickBooks categorizing queue and the history it learns from (createTableSql).
    sql: `
create table if not exists "qb_transactions" (
  "_sheet_row" integer,
  "id" text,
  "qb_type" text,
  "qb_id" text,
  "sync_token" text,
  "date" text,
  "bank_account" text,
  "payee" text,
  "text" text,
  "amount" double precision,
  "direction" text,
  "from_account" text,
  "suggested_account_id" text,
  "suggested_account" text,
  "confidence" text,
  "source" text,
  "reason" text,
  "status" text,
  "final_account_id" text,
  "final_account" text,
  "error" text,
  "created_at" text,
  "suggested_at" text,
  "decided_by" text,
  "decided_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "qb_transactions_identity" on "qb_transactions" ("id");

create table if not exists "qb_category_history" (
  "_sheet_row" integer,
  "id" text,
  "qb_type" text,
  "date" text,
  "bank_account" text,
  "payee" text,
  "text" text,
  "amount" double precision,
  "direction" text,
  "account_id" text,
  "account" text,
  "source" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "qb_category_history_identity" on "qb_category_history" ("id");
`,
  },
  {
    id: "0025_phone_devices",
    // iPhone app sign-ins and push addresses (roadmap 28), from createTableSql.
    sql: `
create table if not exists "phone_devices" (
  "_sheet_row" integer,
  "id" text,
  "email" text,
  "name" text,
  "model" text,
  "app_version" text,
  "push_token" text,
  "push_env" text,
  "created_at" text,
  "last_seen_at" text,
  "last_digest" text,
  "push_error" text,
  "signed_out_at" text,
  "signed_out_by" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "phone_devices_identity" on "phone_devices" ("id");
`,
  },
  {
    id: "0026_fulfillment_orders",
    // Daily snapshot of Shopify orders for Finance → Fulfillment costs.
    sql: `
create table if not exists "fulfillment_orders" (
  "_sheet_row" integer,
  "name" text,
  "created_at" text,
  "subtotal" double precision,
  "shipping" double precision,
  "duties" double precision,
  "country" text,
  "warehouse" text,
  "shipped" text,
  "synced_at" text,
  "_copied_at" timestamptz not null default now()
);
create index if not exists "fulfillment_orders_identity" on "fulfillment_orders" ("name");
`,
  },
];
