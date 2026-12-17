import { Entity, Column, PrimaryGeneratedColumn, CreateDateColumn, UpdateDateColumn, Index } from 'typeorm';

@Entity('user_accounts')
export class UserAccount {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index('UQ_user_accounts_username', { unique: true })
  @Column({ type: 'varchar', length: 64 })
  username!: string;

  @Column({ type: 'varchar', length: 100 })
  displayName!: string;

  @Column({ type: 'varchar', length: 255 })
  passwordHash!: string;

  @Column({ type: 'boolean', default: false })
  isSuperAdmin!: boolean;

  @Column({ type: 'boolean', default: true })
  isActive!: boolean;

  /** Maximum WhatsApp sessions this user can own (0 = unlimited). */
  @Column({ type: 'int', default: 3 })
  maxSessions!: number;

  /** Primary personal API key row ID in `api_keys`. */
  @Column({ type: 'varchar', length: 36, nullable: true })
  primaryApiKeyId!: string | null;

  /** AES-256-GCM encrypted plaintext of the user's personal API key so they can view/copy it. */
  @Column({ type: 'text', nullable: true })
  encryptedApiKey!: string | null;

  /** Owned WhatsApp session UUIDs strictly isolated to this account. */
  @Column({ type: 'simple-array', nullable: true })
  ownedSessions!: string[] | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
