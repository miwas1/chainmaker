CREATE TABLE `checkouts` (
	`reference` text PRIMARY KEY NOT NULL,
	`product` text NOT NULL,
	`org_id` text NOT NULL,
	`plan_key` text,
	`one_off_key` text,
	`currency` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`provider` text NOT NULL,
	`env` text NOT NULL,
	`provider_ref` text,
	`customer_ref` text,
	`subscription_ref` text,
	`customer_email` text NOT NULL,
	`return_url` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `checkouts_customer` ON `checkouts` (`provider`,`customer_ref`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`type` text NOT NULL,
	`product` text,
	`org_id` text,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`next_attempt_at` text,
	`payload` text,
	`created_at` text NOT NULL,
	`delivered_at` text
);
--> statement-breakpoint
CREATE INDEX `events_status_next` ON `events` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE TABLE `provider_plans` (
	`env` text NOT NULL,
	`product` text NOT NULL,
	`plan_key` text NOT NULL,
	`currency` text NOT NULL,
	`provider` text NOT NULL,
	`provider_plan_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_plans_key` ON `provider_plans` (`env`,`product`,`plan_key`,`currency`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`provider` text NOT NULL,
	`subscription_ref` text NOT NULL,
	`customer_ref` text,
	`product` text NOT NULL,
	`org_id` text NOT NULL,
	`plan_key` text NOT NULL,
	`status` text NOT NULL,
	`period_end` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_provider_ref` ON `subscriptions` (`provider`,`subscription_ref`);--> statement-breakpoint
CREATE INDEX `subscriptions_product_org` ON `subscriptions` (`product`,`org_id`);