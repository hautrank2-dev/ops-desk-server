import { Controller, Get, Query } from '@nestjs/common';
import { TrafficEventQueryDto } from './dto/traffic-event-query.dto';
import { VmsService } from './vms.service';

@Controller('vms')
export class VmsController {
  constructor(private readonly vmsService: VmsService) {}

  @Get('events/traffic')
  findTrafficEvents(@Query() query: TrafficEventQueryDto) {
    return this.vmsService.findTrafficEvents(query);
  }
}
