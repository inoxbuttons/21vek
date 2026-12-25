import { Body, Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Roles } from '../auth/access.js';
import { User } from '../auth/user.entity.js';
import {
  createRequestSchema,
  listRequestsSchema,
  type CreateRequest,
  type ListRequests,
  type ReceivedEvent,
  type RequestPage,
  type RequestView,
} from './requests.dto.js';
import { RequestsService } from './requests.service.js';

@Controller('requests')
export class RequestsController {
  constructor(private readonly requests: RequestsService) {}

  @Post()
  @Roles('clinic_admin')
  async create(
    @CurrentUser() user: User,
    @Body({ schema: createRequestSchema }) body: CreateRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReceivedEvent> {
    const received = await this.requests.receive(user, body);
    response.status(received.route === 'already_accepted' ? 200 : 201);
    return received;
  }

  @Get()
  list(
    @CurrentUser() user: User,
    @Query({ schema: listRequestsSchema }) query: ListRequests,
  ): Promise<RequestPage> {
    return this.requests.list(user, query);
  }

  @Get(':id')
  get(
    @CurrentUser() user: User,
    @Param('id', { schema: z.uuid() }) id: string,
  ): Promise<RequestView> {
    return this.requests.get(user, id);
  }
}
