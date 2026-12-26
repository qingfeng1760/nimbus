CREATE TABLE "email_change_requests" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"new_email" varchar(254) NOT NULL,
	"token_hash" char(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_change_requests_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "email_change_requests_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "rate_limit_hits" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(160) NOT NULL,
	"ts" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_change_requests" ADD CONSTRAINT "email_change_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_change_expiry_idx" ON "email_change_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "email_change_new_email_idx" ON "email_change_requests" USING btree ("new_email");--> statement-breakpoint
CREATE INDEX "rate_limit_hits_key_ts_idx" ON "rate_limit_hits" USING btree ("key","ts");--> statement-breakpoint
-- 加唯一约束前先合并历史重复：同名只保留最新一条待验证记录（更早的链接失效）。
DELETE FROM "pending_signups" a USING "pending_signups" b
	WHERE a."username_lower" = b."username_lower"
	AND (a."created_at" < b."created_at" OR (a."created_at" = b."created_at" AND a."id" < b."id"));--> statement-breakpoint
ALTER TABLE "pending_signups" ADD CONSTRAINT "pending_signups_username_lower_unique" UNIQUE("username_lower");