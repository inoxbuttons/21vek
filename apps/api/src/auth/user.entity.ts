import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Clinic } from '../clinics/clinic.entity.js';

export type Role = 'clinic_admin' | 'dispatcher';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('identity')
  id!: number;

  @Column('text')
  login!: string;

  /** Не выбирается по умолчанию, чтобы хеш не попал в ответ или лог случайно. */
  @Column('text', { name: 'password_hash', select: false })
  passwordHash!: string;

  @Column('text')
  role!: Role;

  /** Пусто только у диспетчера, это держит CHECK в БД. */
  @ManyToOne(() => Clinic, { nullable: true })
  @JoinColumn({ name: 'clinic_id' })
  clinic!: Clinic | null;
}
