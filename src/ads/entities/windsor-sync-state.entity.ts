import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity('windsor_sync_state')
export class WindsorSyncState {
  @PrimaryColumn()
  id: number;

  @Column({ type: 'bigint', default: 0 })
  issued: string;

  @Column({ type: 'bigint', default: 0 })
  applied: string;

  @Column({ type: 'timestamptz', nullable: true })
  lastSyncedAt: Date | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  coverage: string | null;
}
