import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Asset,
  AssetSchema,
  Item,
  ItemSchema,
  Location,
  LocationSchema,
  Ticket,
  TicketSchema,
  User,
  UserSchema,
} from 'src/schemas';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Asset.name, schema: AssetSchema },
      { name: Item.name, schema: ItemSchema },
      { name: Ticket.name, schema: TicketSchema },
      { name: Location.name, schema: LocationSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
