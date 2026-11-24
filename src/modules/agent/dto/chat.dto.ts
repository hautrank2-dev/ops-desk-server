import { Type } from 'class-transformer';
import {
  IsMongoId,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class AgentChatContextDto {
  @IsOptional()
  @IsString()
  route?: string;

  @IsOptional()
  @IsMongoId()
  ticketId?: string;
}

export class AgentChatDto {
  @IsOptional()
  @IsMongoId()
  conversationId?: string;

  @IsString()
  @IsNotEmpty()
  message: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AgentChatContextDto)
  context?: AgentChatContextDto;
}
