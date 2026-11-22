import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
} from 'class-validator';
import { QueryCommon } from 'src/types/query';
import { ToStringArrayQuery } from 'src/utils/transform';

export enum TrafficEventPopulation {
  DETAIL = 'detail',
  CAMERA = 'camera',
  WATCHLIST = 'watchlist',
}

export class TrafficEventQueryDto extends QueryCommon {
  @ApiPropertyOptional({ enum: TrafficEventPopulation, isArray: true })
  @IsOptional()
  @ToStringArrayQuery()
  @IsArray()
  @IsEnum(TrafficEventPopulation, { each: true })
  declare populations?: TrafficEventPopulation[];

  @ApiPropertyOptional({ type: [String], example: ['license_plate'] })
  @IsOptional()
  @ToStringArrayQuery()
  @IsArray()
  @IsString({ each: true })
  serviceNames?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @ToStringArrayQuery()
  @IsArray()
  @IsString({ each: true })
  cameraIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  status?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  isWatchlist?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startTriggerAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endTriggerAt?: string;
}
