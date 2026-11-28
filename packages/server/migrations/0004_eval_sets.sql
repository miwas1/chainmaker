CREATE TABLE `eval_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`set_id` text NOT NULL,
	`name` text NOT NULL,
	`files` text NOT NULL,
	`expected` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `eval_cases_org_set` ON `eval_cases` (`org_id`,`set_id`);--> statement-breakpoint
CREATE TABLE `eval_results` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`set_id` text NOT NULL,
	`status` text NOT NULL,
	`mode` text NOT NULL,
	`case_count` integer NOT NULL,
	`passed` integer,
	`totals` text,
	`report_key` text,
	`error` text,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	`finished_at` text
);
--> statement-breakpoint
CREATE INDEX `eval_results_org_set` ON `eval_results` (`org_id`,`set_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `eval_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `eval_sets_org` ON `eval_sets` (`org_id`,`created_at`);