import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import Anthropic from '@anthropic-ai/sdk';
import {
  AiConversation,
  AiConversationSchema,
  Asset,
  AssetSchema,
  Item,
  ItemSchema,
  Ticket,
  TicketSchema,
  TicketComment,
  TicketCommentSchema,
  User,
  UserSchema,
} from 'src/schemas';
import { ANTHROPIC_CLIENT } from './ai.constants';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { ChatRateLimitGuard } from './chat-rate-limit.guard';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AiConversation.name, schema: AiConversationSchema },
      { name: Ticket.name, schema: TicketSchema },
      { name: TicketComment.name, schema: TicketCommentSchema },
      { name: User.name, schema: UserSchema },
      { name: Asset.name, schema: AssetSchema },
      { name: Item.name, schema: ItemSchema },
    ]),
  ],
  controllers: [AiController],
  providers: [
    AiService,
    ChatRateLimitGuard,
    {
      provide: ANTHROPIC_CLIENT,
      useFactory: (configService: ConfigService) => {
        const apiKey = configService.get<string>('ai.apiKey');
        if (!apiKey) return null;
        return new Anthropic({ apiKey });
      },
      inject: [ConfigService],
    },
  ],
  exports: [AiService],
})
export class AiModule {}
