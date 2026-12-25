import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Почему заявку решает диспетчер. Пусто, если маршрут применён автоматически. */
export class HandoffReason1766707200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE app.triage_results ADD COLUMN handoff_reason text CHECK (handoff_reason IN
        ('auto_dispatch_disabled', 'clarification_limit', 'simulator', 'keyword_conflict', 'low_confidence'));
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE app.triage_results DROP COLUMN handoff_reason;');
  }
}
