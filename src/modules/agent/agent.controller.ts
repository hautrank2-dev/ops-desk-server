import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AgentService } from './agent.service';
import { ValidTokenGuard } from 'src/guards/valid-token.guard';
import { AgentChatDto } from './dto/chat.dto';
import { Request, Response } from 'express';

@Controller('agent')
export class AgentController {
  constructor(private readonly agentService: AgentService) {}

  @Get('health')
  @UseGuards(ValidTokenGuard)
  checkHealth() {
    return this.agentService.checkHealth();
  }

  @Post('chat')
  @UseGuards(ValidTokenGuard)
  async chat(
    @Body() dto: AgentChatDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const userId = this.requireUserId(req);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    await this.agentService.streamChat(userId, dto, res);
  }

  private requireUserId(req: Request): string {
    if (!req.payload) {
      throw new ForbiddenException('Invalid Authorization');
    }
    return req.payload.userId;
  }
}
