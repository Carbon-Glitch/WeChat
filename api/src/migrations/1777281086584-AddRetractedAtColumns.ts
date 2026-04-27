import { MigrationInterface, QueryRunner } from "typeorm";

export class AddRetractedAtColumns1777281086584 implements MigrationInterface {
    name = 'AddRetractedAtColumns1777281086584';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "messages" ADD COLUMN "retractedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "group_messages" ADD COLUMN "retractedAt" datetime`);
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // SQLite down skipped for non-breaking additions
    }
}
