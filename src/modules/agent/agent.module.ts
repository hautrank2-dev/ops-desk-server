import { Module } from '@nestjs/common';
import { AgentService } from './agent.service';
import { AgentController } from './agent.controller';
import { HttpClientModule } from '@nestjs/http-client';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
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

@Module({
  imports: [
    HttpClientModule.registerAsync({
      name: 'agent',
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        baseUrl: config.getOrThrow<string>('agent.url'),
        timeout: 10_000,
      }),
    }),

    MongooseModule.forFeature([
      { name: AiConversation.name, schema: AiConversationSchema },
      { name: Ticket.name, schema: TicketSchema },
      { name: TicketComment.name, schema: TicketCommentSchema },
      { name: User.name, schema: UserSchema },
      { name: Asset.name, schema: AssetSchema },
      { name: Item.name, schema: ItemSchema },
    ]),
  ],
  controllers: [AgentController],
  providers: [AgentService],
})
export class AgentModule {}
