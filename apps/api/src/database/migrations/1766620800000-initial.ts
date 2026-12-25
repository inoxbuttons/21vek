import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Схему `app` создаёт docker/postgres/init.sh: роль `app` владеет только ею. */
export class Initial1766620800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE app.clinics (
        id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        code text NOT NULL UNIQUE,
        name text NOT NULL
      );

      CREATE TABLE app.users (
        id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        login         text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        role          text NOT NULL CHECK (role IN ('clinic_admin', 'dispatcher')),
        clinic_id     int REFERENCES app.clinics,
        -- Администратор без клиники или диспетчер с клиникой сломали бы проверку доступа.
        CONSTRAINT users_clinic_matches_role CHECK ((role = 'clinic_admin') = (clinic_id IS NOT NULL))
      );

      CREATE TABLE app.requests (
        id         uuid PRIMARY KEY DEFAULT uuidv7(),
        number     int GENERATED ALWAYS AS IDENTITY UNIQUE,
        event_id   text NOT NULL,
        clinic_id  int NOT NULL REFERENCES app.clinics,
        created_by int NOT NULL REFERENCES app.users,
        text       text NOT NULL,
        status     text NOT NULL DEFAULT 'registered'
                   CHECK (status IN ('registered', 'awaiting_decision', 'needs_clarification', 'confirmed')),
        route      text CHECK (route IN ('it', 'facilities', 'clarification')),
        decided_by text CHECK (decided_by IN ('auto', 'dispatcher')),
        reply_text text,
        revision   int NOT NULL DEFAULT 1 CHECK (revision > 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        -- Главная защита от второй заявки по тому же событию.
        CONSTRAINT requests_clinic_event_unique UNIQUE (clinic_id, event_id),
        CONSTRAINT requests_route_has_author CHECK ((route IS NULL) = (decided_by IS NULL)),
        CONSTRAINT requests_confirmed_has_service
          CHECK (status <> 'confirmed' OR (route IS NOT NULL AND route <> 'clarification'))
      );

      CREATE TABLE app.clarifications (
        request_id  uuid NOT NULL REFERENCES app.requests,
        revision    int NOT NULL,
        question    text NOT NULL,
        answer      text,
        answered_by int REFERENCES app.users,
        answered_at timestamptz,
        PRIMARY KEY (request_id, revision),
        CONSTRAINT clarifications_answer_complete
          CHECK (num_nulls(answer, answered_by, answered_at) IN (0, 3))
      );

      CREATE TABLE app.triage_results (
        request_id      uuid NOT NULL REFERENCES app.requests,
        revision        int NOT NULL,
        route           text NOT NULL CHECK (route IN ('it', 'facilities', 'clarification')),
        confidence      double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
        score           double precision NOT NULL CHECK (score BETWEEN 0 AND 1),
        reply_draft     text NOT NULL,
        reason          text NOT NULL,
        source          text NOT NULL CHECK (source IN ('ollama', 'simulator')),
        model           text NOT NULL,
        fallback_reason text,
        duration_ms     int NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (request_id, revision)
      );

      CREATE TABLE app.outbox (
        id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        request_id      uuid NOT NULL REFERENCES app.requests,
        kind            text NOT NULL CHECK (kind IN ('triage', 'deliver', 'reroute')),
        revision        int NOT NULL,
        payload         jsonb NOT NULL DEFAULT '{}',
        status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
        attempts        int NOT NULL DEFAULT 0,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        lease_until     timestamptz,
        lease_token     uuid,
        last_error      text,
        created_at      timestamptz NOT NULL DEFAULT now(),
        done_at         timestamptz,
        CONSTRAINT outbox_job_unique UNIQUE (request_id, kind, revision)
      );
      -- Доставка у заявки одна при любой revision: вторая задача в очереди невозможна.
      CREATE UNIQUE INDEX outbox_single_delivery ON app.outbox (request_id) WHERE kind = 'deliver';
      CREATE INDEX outbox_pending ON app.outbox (next_attempt_at) WHERE status = 'pending';

      CREATE TABLE app.delivery_attempts (
        outbox_id   bigint NOT NULL REFERENCES app.outbox,
        attempt     int NOT NULL,
        started_at  timestamptz NOT NULL,
        duration_ms int NOT NULL,
        http_status int,
        error       text,
        PRIMARY KEY (outbox_id, attempt)
      );

      CREATE TABLE app.audit_log (
        id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        request_id uuid NOT NULL REFERENCES app.requests,
        actor_id   int REFERENCES app.users,
        action     text NOT NULL,
        details    jsonb NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX audit_log_request ON app.audit_log (request_id, id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE app.audit_log, app.delivery_attempts, app.outbox, app.triage_results,
                 app.clarifications, app.requests, app.users, app.clinics;
    `);
  }
}
