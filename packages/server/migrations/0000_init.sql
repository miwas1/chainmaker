CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`user_id` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`detail` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_log_org_created` ON `audit_log` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `corrections` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`run_id` text NOT NULL,
	`item_id` text NOT NULL,
	`path` text NOT NULL,
	`before` text,
	`after` text,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `corrections_org_run` ON `corrections` (`org_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`run_id` text,
	`input_kind` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`doc_type` text,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`page_count` integer,
	`r2_key` text NOT NULL,
	`prepared_key` text,
	`problems` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `documents_org_run` ON `documents` (`org_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `exports` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`run_id` text NOT NULL,
	`export_id` text NOT NULL,
	`format` text NOT NULL,
	`filename` text NOT NULL,
	`r2_key` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `exports_org_run` ON `exports` (`org_id`,`run_id`);--> statement-breakpoint
CREATE TABLE `extractions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`run_id` text NOT NULL,
	`document_id` text NOT NULL,
	`input_kind` text NOT NULL,
	`status` text NOT NULL,
	`raw_key` text,
	`verified_key` text,
	`flags` text,
	`stats` text,
	`model` text,
	`call_ids` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `extractions_org_run_doc` ON `extractions` (`org_id`,`run_id`,`document_id`);--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`run_id` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`position` integer NOT NULL,
	`data` text NOT NULL,
	`sources` text NOT NULL,
	`field_sources` text NOT NULL,
	`flags` text NOT NULL,
	`status` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `items_org_run_position` ON `items` (`org_id`,`run_id`,`position`);--> statement-breakpoint
CREATE TABLE `llm_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`run_id` text,
	`request_id` text NOT NULL,
	`step` text NOT NULL,
	`tier` text NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`transport` text NOT NULL,
	`input_tokens` integer NOT NULL,
	`output_tokens` integer NOT NULL,
	`cost_micro_usd` integer,
	`latency_ms` integer NOT NULL,
	`ok` integer NOT NULL,
	`error_kind` text,
	`gateway_log_id` text,
	`from_cache` integer NOT NULL,
	`started_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `llm_calls_org_started` ON `llm_calls` (`org_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `org_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`currency` text NOT NULL,
	`locale` text NOT NULL,
	`timezone` text NOT NULL,
	`date_order` text,
	`quotas` text,
	`gateway_log_payloads` integer DEFAULT false NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reference_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`set_id` text NOT NULL,
	`set_name` text NOT NULL,
	`row_number` integer NOT NULL,
	`key` text NOT NULL,
	`norm_key` text NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reference_rows_org_set_norm` ON `reference_rows` (`org_id`,`set_id`,`norm_key`);--> statement-breakpoint
CREATE TABLE `reference_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`set_name` text NOT NULL,
	`version` integer NOT NULL,
	`row_count` integer NOT NULL,
	`error_count` integer DEFAULT 0 NOT NULL,
	`filename` text NOT NULL,
	`source_key` text NOT NULL,
	`imported_by` text NOT NULL,
	`active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reference_sets_org_set_version` ON `reference_sets` (`org_id`,`set_name`,`version`);--> statement-breakpoint
CREATE INDEX `reference_sets_org_set_active` ON `reference_sets` (`org_id`,`set_name`,`active`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`status` text NOT NULL,
	`stage` text,
	`channel` text NOT NULL,
	`pack_version` text NOT NULL,
	`reference_versions` text NOT NULL,
	`summary` text,
	`run_flags` text,
	`failure_reason` text,
	`workflow_id` text,
	`attempts` integer DEFAULT 1 NOT NULL,
	`document_count` integer DEFAULT 0 NOT NULL,
	`page_count` integer DEFAULT 0 NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`ready_at` text,
	`first_opened_at` text,
	`approved_at` text,
	`approved_by` text,
	`exported_at` text,
	`review_seconds` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `runs_org_status_created` ON `runs` (`org_id`,`status`,`created_at`);