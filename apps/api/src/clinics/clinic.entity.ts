import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('clinics')
export class Clinic {
  @PrimaryGeneratedColumn('identity')
  id!: number;

  @Column('text')
  code!: string;

  @Column('text')
  name!: string;
}
