CREATE TABLE `calendar_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`kind` text NOT NULL,
	`role` text NOT NULL,
	`url` text,
	`last_refreshed` text,
	`last_error` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `imported_events` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`event_key` text NOT NULL,
	`title` text NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`all_day` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `calendar_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `imported_events_source_id_event_key_unique` ON `imported_events` (`source_id`,`event_key`);--> statement-breakpoint
ALTER TABLE `items` ADD `source_id` text REFERENCES calendar_sources(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `items` ADD `event_key` text;--> statement-breakpoint
ALTER TABLE `items` ADD `edited_fields` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `items` ADD `source_removed` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `items_source_id_event_key_unique` ON `items` (`source_id`,`event_key`);