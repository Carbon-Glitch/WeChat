import { MigrationInterface, QueryRunner } from "typeorm";

export class InitMigrationSystem1777279175994 implements MigrationInterface {
    name = 'InitMigrationSystem1777279175994';

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Add soft-delete columns to core content tables
        await queryRunner.query(`ALTER TABLE "messages" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "conversations" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "feed_posts" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "feed_comments" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "moment_posts" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "moment_comments" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "moment_likes" ADD COLUMN "deletedAt" datetime`);
        await queryRunner.query(`ALTER TABLE "group_messages" ADD COLUMN "deletedAt" datetime`);
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // SQLite (versions < 3.35.0) does not support DROP COLUMN directly.
        // Full down would require table recreation; skipped as these are non-breaking additions.
    }
}
