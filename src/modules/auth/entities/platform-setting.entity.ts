import { Entity, Column, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('platform_settings')
export class PlatformSetting {
  @PrimaryColumn({ type: 'varchar', length: 64 })
  key!: string;

  @Column({ type: 'text' })
  valueJson!: string;

  @UpdateDateColumn()
  updatedAt!: Date;
}
