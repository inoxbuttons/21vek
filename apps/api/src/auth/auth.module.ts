import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Env } from '../config/env.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService, SESSION_SECONDS } from './auth.service.js';
import { User } from './user.entity.js';
import { Clinic } from '../clinics/clinic.entity.js';

export const LOGIN_ATTEMPTS_PER_MINUTE = 10;

/** Считаем попытки по логину: за nginx и Docker все клиенты приходят с одного адреса. */
function loginTracker(request: Record<string, unknown>): string {
  const login = (request.body as { login?: unknown } | undefined)?.login;
  return typeof login === 'string' ? login.trim().toLowerCase() : '';
}

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Clinic]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: { expiresIn: SESSION_SECONDS },
      }),
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ limit: LOGIN_ATTEMPTS_PER_MINUTE, ttl: 60_000 }],
      getTracker: loginTracker,
      errorMessage: 'Слишком много попыток входа, повторите через минуту',
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
})
export class AuthModule {}
