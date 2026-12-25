import { Body, Controller, Get, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Roles } from '../auth/access.js';
import { User } from '../auth/user.entity.js';
import {
  clarificationSchema,
  createRequestSchema,
  decisionSchema,
  listRequestsSchema,
  rerouteSchema,
  type ClarificationRequest,
  type CreateRequest,
  type DecisionRequest,
  type ListRequests,
  type ReceivedEvent,
  type RequestPage,
  type RequestCard,
  type RerouteRequest,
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
  ): Promise<RequestCard> {
    return this.requests.get(user, id);
  }

  @Post(':id/decision')
  @Roles('dispatcher')
  @HttpCode(200)
  decide(
    @CurrentUser() user: User,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: decisionSchema }) body: DecisionRequest,
  ): Promise<RequestCard> {
    return this.requests.decide(user, id, body);
  }

  @Post(':id/clarification')
  @Roles('clinic_admin')
  @HttpCode(200)
  answer(
    @CurrentUser() user: User,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: clarificationSchema }) body: ClarificationRequest,
  ): Promise<RequestCard> {
    return this.requests.answer(user, id, body);
  }

  @Post(':id/reroute')
  @Roles('dispatcher')
  @HttpCode(200)
  reroute(
    @CurrentUser() user: User,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: rerouteSchema }) body: RerouteRequest,
  ): Promise<RequestCard> {
    return this.requests.reroute(user, id, body);
  }

  @Post(':id/delivery/retry')
  @Roles('dispatcher')
  @HttpCode(200)
  retryDelivery(
    @CurrentUser() user: User,
    @Param('id', { schema: z.uuid() }) id: string,
  ): Promise<RequestCard> {
    return this.requests.retryDelivery(user, id);
  }
}
