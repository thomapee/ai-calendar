CREATE TABLE `blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`step_id` text,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`reviewed_at` text,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`step_id`) REFERENCES `steps`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `class_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`weekday` integer NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`location` text,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `class_skips` (
	`session_id` text NOT NULL,
	`date` text NOT NULL,
	PRIMARY KEY(`session_id`, `date`),
	FOREIGN KEY (`session_id`) REFERENCES `class_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `commitments` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`weekday` integer NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `courses` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`code` text,
	`color` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`course_id` text,
	`due` text,
	`notes` text,
	`estimate_minutes` integer,
	`status` text DEFAULT 'open' NOT NULL,
	`origin` text DEFAULT 'manual' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`semester_start` text,
	`semester_end` text,
	`study_windows` text DEFAULT '{"1":{"start":"08:00","end":"23:00"},"2":{"start":"08:00","end":"23:00"},"3":{"start":"08:00","end":"23:00"},"4":{"start":"08:00","end":"23:00"},"5":{"start":"08:00","end":"23:00"},"6":{"start":"08:00","end":"23:00"},"7":{"start":"08:00","end":"23:00"}}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `steps` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`title` text NOT NULL,
	`minutes` integer NOT NULL,
	`position` integer NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
