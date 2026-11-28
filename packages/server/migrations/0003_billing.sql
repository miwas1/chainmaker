CREATE TABLE `billing_events` (
	`id` text NOT NULL,
	`org_id` text NOT NULL,
	`type` text NOT NULL,
	`applied_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_events_org_id` ON `billing_events` (`org_id`,`id`);--> statement-breakpoint
CREATE TABLE `org_plan` (
	`org_id` text PRIMARY KEY NOT NULL,
	`plan_key` text,
	`status` text NOT NULL,
	`limits` text NOT NULL,
	`source` text NOT NULL,
	`provider` text,
	`subscription_ref` text,
	`currency` text,
	`period_end` text,
	`trial_ends_at` text,
	`grace_ends_at` text,
	`cancel_at_period_end` integer DEFAULT false NOT NULL,
	`read_only_reason` text,
	`note` text,
	`notices_sent` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider` text NOT NULL,
	`reference` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`paid_at` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_org_ref_kind` ON `payments` (`org_id`,`reference`,`kind`,`status`);--> statement-breakpoint
CREATE INDEX `payments_org_paid` ON `payments` (`org_id`,`paid_at`);