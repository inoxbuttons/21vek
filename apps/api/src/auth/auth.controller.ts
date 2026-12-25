import { Body, Controller, Get, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { CookieOptions, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public } from './access.js';
import { AuthService, SESSION_COOKIE, SESSION_SECONDS } from './auth.service.js';
import { User } from './user.entity.js';

const loginSchema = z.object({
  login: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});

// Без Secure: стенд работает по http на localhost. За HTTPS флаг обязателен.
const cookieOptions: CookieOptions = { httpOnly: true, sameSite: 'strict', path: '/api' };

function toProfile({ id, login, role, clinic }: User) {
  return { id, login, role, clinic: clinic && { code: clinic.code, name: clinic.name } };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Public()
  @UseGuards(ThrottlerGuard)
  @HttpCode(200)
  async login(
    @Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { user, token } = await this.auth.login(body.login, body.password);
    response.cookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });
    return toProfile(user);
  }

  @Post('logout')
  @Public()
  @HttpCode(204)
  logout(@Res({ passthrough: true }) response: Response) {
    response.clearCookie(SESSION_COOKIE, cookieOptions);
  }

  @Get('me')
  me(@CurrentUser() user: User) {
    return toProfile(user);
  }
}
