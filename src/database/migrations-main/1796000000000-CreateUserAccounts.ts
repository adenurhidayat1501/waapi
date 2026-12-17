import { MigrationInterface, QueryRunner } from 'typeorm';
import { ensurePostgresUuidGenerator } from '../pgcrypto-search-path';
import { dropIndexIfExists, dropTableIfExists } from '../pg-schema-ddl';

/**
 * Creates `user_accounts` and `platform_settings` on the main connection, and adds `ownerUserId`
 * to `api_keys` so every user account owns an isolated API key strictly scoped to that user's
 * WhatsApp sessions.
 */
export class CreateUserAccounts1796000000000 implements MigrationInterface {
  name = 'CreateUserAccounts1796000000000';

  private async hasColumn(queryRunner: QueryRunner, table: string, column: string): Promise<boolean> {
    if ((queryRunner.dataSource ?? queryRunner.connection).options.type === 'postgres') {
      const rows = (await queryRunner.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = '${table}' AND column_name = '${column}'`,
      )) as unknown[];
      return rows.length > 0;
    }
    const rows = (await queryRunner.query(`PRAGMA table_info("${table}")`)) as Array<{ name: string }>;
    return rows.some(r => r.name === column);
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPostgres = (queryRunner.dataSource ?? queryRunner.connection).options.type === 'postgres';

    if (isPostgres) {
      await ensurePostgresUuidGenerator(queryRunner);
      await queryRunner.query(
        `CREATE TABLE IF NOT EXISTS "user_accounts" (` +
          `"id" varchar PRIMARY KEY NOT NULL DEFAULT gen_random_uuid()::varchar, ` +
          `"username" varchar(64) NOT NULL, ` +
          `"displayName" varchar(100) NOT NULL, ` +
          `"passwordHash" varchar(255) NOT NULL, ` +
          `"isSuperAdmin" boolean NOT NULL DEFAULT false, ` +
          `"isActive" boolean NOT NULL DEFAULT true, ` +
          `"maxSessions" integer NOT NULL DEFAULT 3, ` +
          `"primaryApiKeyId" varchar(36), ` +
          `"encryptedApiKey" text, ` +
          `"ownedSessions" text, ` +
          `"createdAt" timestamp NOT NULL DEFAULT now(), ` +
          `"updatedAt" timestamp NOT NULL DEFAULT now()` +
          `)`,
      );
      await queryRunner.query(
        `CREATE TABLE IF NOT EXISTS "platform_settings" (` +
          `"key" varchar(64) PRIMARY KEY NOT NULL, ` +
          `"valueJson" text NOT NULL, ` +
          `"updatedAt" timestamp NOT NULL DEFAULT now()` +
          `)`,
      );
    } else {
      await queryRunner.query(
        `CREATE TABLE IF NOT EXISTS "user_accounts" (` +
          `"id" varchar PRIMARY KEY NOT NULL, ` +
          `"username" varchar(64) NOT NULL, ` +
          `"displayName" varchar(100) NOT NULL, ` +
          `"passwordHash" varchar(255) NOT NULL, ` +
          `"isSuperAdmin" boolean NOT NULL DEFAULT (0), ` +
          `"isActive" boolean NOT NULL DEFAULT (1), ` +
          `"maxSessions" integer NOT NULL DEFAULT (3), ` +
          `"primaryApiKeyId" varchar(36), ` +
          `"encryptedApiKey" text, ` +
          `"ownedSessions" text, ` +
          `"createdAt" datetime NOT NULL DEFAULT (datetime('now')), ` +
          `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
          `)`,
      );
      await queryRunner.query(
        `CREATE TABLE IF NOT EXISTS "platform_settings" (` +
          `"key" varchar(64) PRIMARY KEY NOT NULL, ` +
          `"valueJson" text NOT NULL, ` +
          `"updatedAt" datetime NOT NULL DEFAULT (datetime('now'))` +
          `)`,
      );
    }

    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_user_accounts_username" ON "user_accounts" ("username")`,
    );

    if (!(await this.hasColumn(queryRunner, 'api_keys', 'ownerUserId'))) {
      await queryRunner.query(`ALTER TABLE "api_keys" ADD COLUMN "ownerUserId" varchar(36) NULL`);
    }
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_api_keys_ownerUserId" ON "api_keys" ("ownerUserId")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await dropIndexIfExists(queryRunner, 'IDX_api_keys_ownerUserId');
    if (await this.hasColumn(queryRunner, 'api_keys', 'ownerUserId')) {
      await queryRunner.query(`ALTER TABLE "api_keys" DROP COLUMN "ownerUserId"`);
    }
    await dropIndexIfExists(queryRunner, 'UQ_user_accounts_username');
    await dropTableIfExists(queryRunner, 'platform_settings');
    await dropTableIfExists(queryRunner, 'user_accounts');
  }
}
