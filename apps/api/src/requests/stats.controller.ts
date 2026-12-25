import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '../auth/access.js';
import { User } from '../auth/user.entity.js';
import type { UndeliveredByClinic } from './requests.dto.js';
import { RequestsService } from './requests.service.js';

@Controller('stats')
export class StatsController {
  constructor(private readonly requests: RequestsService) {}

  @Get('undelivered')
  undelivered(@CurrentUser() user: User): Promise<UndeliveredByClinic[]> {
    return this.requests.undelivered(user);
  }
}
