CREATE TABLE `intake_addresses` (
	`org_id` text PRIMARY KEY NOT NULL,
	`local_part` text NOT NULL,
	`allowlist` text NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `intake_addresses_local_part_unique` ON `intake_addresses` (`local_part`);--> statement-breakpoint
ALTER TABLE `runs` ADD `intake` text;