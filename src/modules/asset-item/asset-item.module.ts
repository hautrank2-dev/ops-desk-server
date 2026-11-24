import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AssetItemService } from './asset-item.service';
import { AssetItemController } from './asset-item.controller';
import {
  Item,
  ItemSchema,
  Asset,
  AssetSchema,
  Location,
  LocationSchema,
  User,
  UserSchema,
} from 'src/schemas';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Item.name, schema: ItemSchema },
      { name: Asset.name, schema: AssetSchema },
      { name: Location.name, schema: LocationSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [AssetItemController],
  providers: [AssetItemService],
  exports: [AssetItemService],
})
export class AssetItemModule {}
