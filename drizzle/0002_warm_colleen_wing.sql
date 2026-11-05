CREATE TABLE `ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`prompt_tokens` integer,
	`cache_hit_tokens` integer,
	`output_tokens` integer,
	`latency_ms` integer NOT NULL,
	`attempts` integer NOT NULL,
	`error` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`item_id` text,
	`payload` text NOT NULL,
	`source` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
