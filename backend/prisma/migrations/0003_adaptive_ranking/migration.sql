-- P2.1 — Adaptive Task Ranking: check-ins, execution attempts, weights,
-- snapshots and idempotent feedback.
-- CreateEnum
CREATE TYPE "focus_level" AS ENUM ('SCATTERED', 'OK', 'DEEP');

-- CreateEnum
CREATE TYPE "execution_event_kind" AS ENUM ('STARTED', 'PAUSED', 'ABANDONED', 'COMPLETED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "feedback_action" AS ENUM ('ACCEPT', 'REJECT', 'PICK_OTHER', 'SNOOZE');

-- CreateEnum
CREATE TYPE "feedback_reason" AS ENUM ('MISFIT', 'NO_TIME', 'LOW_ENERGY', 'BLOCKED', 'PRIORITY_CHANGED', 'CONSCIOUS_CHOICE');

-- AlterEnum

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "importance" "priority_level";

-- CreateTable
CREATE TABLE "daily_checkins" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "local_date" DATE NOT NULL,
    "energy" "energy_level",
    "focus" "focus_level",
    "minutes_available" INTEGER,
    "skipped" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_checkins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_execution_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "task_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "execution_event_kind" NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "minutes" INTEGER,
    "note" VARCHAR(300),

    CONSTRAINT "task_execution_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ranking_weights" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "version" INTEGER NOT NULL,
    "weights" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ranking_weights_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ranking_snapshots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "weights_version" INTEGER NOT NULL,
    "engine_version" VARCHAR(20) NOT NULL DEFAULT 'p2.1.0',
    "context" JSONB NOT NULL,
    "items" JSONB NOT NULL,

    CONSTRAINT "ranking_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ranking_feedback" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "snapshot_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "action" "feedback_action" NOT NULL,
    "reason" "feedback_reason",
    "picked_task_id" UUID,
    "idempotency_key" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ranking_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_checkins_user_date" ON "daily_checkins"("user_id", "local_date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "uk_checkin_user_date" ON "daily_checkins"("user_id", "local_date");

-- CreateIndex
CREATE INDEX "idx_exec_events_task" ON "task_execution_events"("task_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "idx_exec_events_user" ON "task_execution_events"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ranking_weights_version_key" ON "ranking_weights"("version");

-- CreateIndex
CREATE INDEX "idx_ranking_weights_active" ON "ranking_weights"("is_active");

-- CreateIndex
CREATE INDEX "idx_snapshots_user_time" ON "ranking_snapshots"("user_id", "computed_at" DESC);

-- CreateIndex
CREATE INDEX "idx_feedback_user_time" ON "ranking_feedback"("user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_feedback_snapshot" ON "ranking_feedback"("snapshot_id");

-- CreateIndex
CREATE UNIQUE INDEX "uk_feedback_idempotency" ON "ranking_feedback"("user_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "daily_checkins" ADD CONSTRAINT "daily_checkins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "task_execution_events" ADD CONSTRAINT "task_execution_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "task_execution_events" ADD CONSTRAINT "task_execution_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ranking_snapshots" ADD CONSTRAINT "ranking_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ranking_feedback" ADD CONSTRAINT "ranking_feedback_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Exactly one weights version may be active at a time. Prisma cannot express a
-- partial unique index, so it is added by hand.
CREATE UNIQUE INDEX uk_ranking_weights_single_active
  ON "ranking_weights" ("is_active") WHERE "is_active";

-- Weights v1 (product default, approved in P2.1). Every snapshot records the
-- version it used, so results stay reproducible after the weights change.
INSERT INTO "ranking_weights" ("version", "weights", "is_active")
VALUES (1, '{"p":0.25,"d":0.20,"i":0.15,"e":0.15,"h":0.10,"c":0.15}'::jsonb, true)
ON CONFLICT ("version") DO NOTHING;
