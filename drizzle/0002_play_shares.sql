CREATE TABLE `shares` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`access` text NOT NULL,
	`play_id` text NOT NULL,
	`title` text NOT NULL,
	`play_json` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shares_by_hash` ON `shares` (`token_hash`);--> statement-breakpoint
CREATE INDEX `shares_by_workspace` ON `shares` (`workspace_id`,`created_at`);