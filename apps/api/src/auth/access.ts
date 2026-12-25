import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { Role, User } from './user.entity.js';

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';

export type AuthenticatedRequest = Request & { user: User };

/** Маршрут без входа. Всё остальное закрыто по умолчанию. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Кому доступен маршрут. Без декоратора: любому вошедшему. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
