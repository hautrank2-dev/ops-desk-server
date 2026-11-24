import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEnum,
  IsMongoId,
  IsOptional,
  IsString,
} from 'class-validator';
import { TicketPriority, TicketStatus, TicketType } from 'src/schemas';

export class CreateTicketDto {
  @ApiProperty({ example: 'Camera cổng A mất tín hiệu' })
  @IsString()
  title: string;

  @ApiPropertyOptional({
    example: 'Mất tín hiệu từ 09:15, nghi do đứt dây nguồn',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: TicketType })
  @IsEnum(TicketType)
  type: TicketType;

  @ApiProperty({
    type: [String],
    example: ['65f0c1b0c2a3d4e5f6789012'],
    description: 'Danh sách ID asset item',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsMongoId({ each: true })
  assetItems: string[];

  @ApiPropertyOptional({ enum: TicketPriority, default: TicketPriority.Medium })
  @IsOptional()
  @IsEnum(TicketPriority)
  priority?: TicketPriority;

  @ApiPropertyOptional({ enum: TicketStatus, default: TicketStatus.New })
  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @ApiPropertyOptional({ example: 'Adapter hỏng / mất nguồn' })
  @IsOptional()
  @IsString()
  cause?: string;

  @ApiPropertyOptional({ example: 'Đã liên hệ bảo vệ kiểm tra hiện trường' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ example: '65f0c1b0c2a3d4e5f6789012' })
  @IsOptional()
  @IsString()
  locationId?: string;

  @ApiPropertyOptional({ example: '65f0c1b0c2a3d4e5f6789012' })
  @IsOptional()
  @IsString()
  assigneeId?: string;

  @ApiPropertyOptional({ example: '65f0c1b0c2a3d4e5f6789012' })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional({
    example: '2026-02-10T10:00:00.000Z',
    description: 'ISO date string',
  })
  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @ApiPropertyOptional({
    example: '2026-02-12T10:00:00.000Z',
    description: 'ISO date string',
  })
  @IsOptional()
  @IsDateString()
  closedAt?: string;
}

export class CreateTicketFromDataDto extends CreateTicketDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description: 'Upload multiple images',
  })
  images: any[];
}

export class TicketImageFormDataDto {
  @ApiProperty({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description: 'Upload multiple images',
  })
  images: any[];
}
