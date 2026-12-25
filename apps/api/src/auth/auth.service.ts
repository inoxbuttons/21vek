import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { hash, verify } from '@node-rs/argon2';
import { Repository } from 'typeorm';
import { User } from './user.entity.js';

export const SESSION_COOKIE = 'session';
export const SESSION_SECONDS = 8 * 60 * 60;

@Injectable()
export class AuthService {
  /** Проверяется вместо хеша неизвестного логина: время ответа не выдаёт, есть ли такой логин. */
  private readonly unknownUserHash = hash('unknown-user');

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly jwt: JwtService,
  ) {}

  async login(login: string, password: string): Promise<{ user: User; token: string }> {
    const user = await this.users.findOne({
      where: { login },
      relations: { clinic: true },
      select: { id: true, login: true, role: true, passwordHash: true, clinic: true },
    });
    const matches = await verify(user?.passwordHash ?? (await this.unknownUserHash), password);
    if (!user || !matches) throw new UnauthorizedException('Неверный логин или пароль');
    return { user, token: await this.jwt.signAsync({ sub: String(user.id) }) };
  }

  /** В токене только id. Роль и клиника каждый раз читаются из БД, поэтому их смена действует сразу. */
  async findByToken(token: unknown): Promise<User | null> {
    if (typeof token !== 'string') return null;
    let id: number;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(token);
      id = Number(payload.sub);
    } catch {
      return null;
    }
    return this.users.findOne({ where: { id }, relations: { clinic: true } });
  }
}
