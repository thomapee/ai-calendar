CREATE TABLE `previews` (
	`id` text PRIMARY KEY NOT NULL,
	`summary` text NOT NULL,
	`changes` text NOT NULL,
	`base_revision` integer NOT NULL,
	`conflicts` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` text NOT NULL,
	`decided_at` text
);
