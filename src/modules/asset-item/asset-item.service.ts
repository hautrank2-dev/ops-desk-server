import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { from, map, of, switchMap, throwError } from 'rxjs';
import {
  AssetItemPopulationEnum,
  AssetItemQueryDto,
  AssetItemQueryPopulation,
} from './dto/asset-item-query.dto';
import { UpdateAssetItemDto } from './dto/update-asset-item.dto';
import { Item, ItemDocument } from 'src/schemas';
import { QueryPopulateModel } from 'src/types/query';

@Injectable()
export class AssetItemService {
  constructor(
    @InjectModel(Item.name)
    private readonly itemModel: Model<ItemDocument>,
  ) {}

  findAll(query: AssetItemQueryDto) {
    const {
      page,
      pageSize,
      populations = [],
      code,
      serialNumber,
      locationId,
      assetId,
      status,
    } = query;

    const filter: Record<string, any> = {};

    if (code) {
      filter.code = { $regex: code, $options: 'i' };
    }

    if (serialNumber) {
      filter.serialNumber = { $regex: serialNumber, $options: 'i' };
    }

    if (locationId) {
      filter.locationId = locationId;
    }

    if (assetId) {
      filter.assetId = new Types.ObjectId(assetId);
    }

    if (status) {
      filter.status = status;
    }

    const hasPagination =
      page !== undefined &&
      page !== null &&
      pageSize !== undefined &&
      pageSize !== null;

    const populates = this.buildPopulate(populations);

    if (!hasPagination) {
      let mongooseQuery = this.itemModel.find(filter).sort({ createdAt: -1 });

      for (const populate of populates) {
        mongooseQuery = mongooseQuery.populate(populate);
      }

      return from(mongooseQuery.lean().exec()).pipe(
        map(items => ({
          items,
          total: items.length,
        })),
      );
    }

    const pageNumber = Number(page) > 0 ? Number(page) : 1;
    const limitNumber = Number(pageSize) > 0 ? Number(pageSize) : 10;
    const skip = (pageNumber - 1) * limitNumber;

    let mongooseQuery = this.itemModel
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNumber);

    for (const populate of populates) {
      mongooseQuery = mongooseQuery.populate(populate);
    }

    return from(
      Promise.all([
        mongooseQuery.lean(),
        this.itemModel.countDocuments(filter),
      ]),
    ).pipe(
      map(([items, total]) => ({
        items,
        page: pageNumber,
        pageSize: limitNumber,
        total,
        totalPages: Math.ceil(total / limitNumber),
      })),
    );
  }

  findOne(id: string, query: AssetItemQueryPopulation) {
    const { populations } = query;
    return this.validateObjectId(id).pipe(
      switchMap(() => {
        let mongooseQuery = this.itemModel.findById(id);

        for (const populate of this.buildPopulate(populations)) {
          mongooseQuery = mongooseQuery.populate(populate);
        }

        return from(mongooseQuery.lean());
      }),
      switchMap(item => {
        if (!item) {
          return throwError(
            () => new NotFoundException('Asset item not found'),
          );
        }

        return of(item);
      }),
    );
  }

  findByIds(ids: string[], populations: AssetItemPopulationEnum[] = []) {
    const objectIds = ids
      .filter(id => Types.ObjectId.isValid(id))
      .map(id => new Types.ObjectId(id));

    let mongooseQuery = this.itemModel.find({ _id: { $in: objectIds } });

    for (const populate of this.buildPopulate(populations)) {
      mongooseQuery = mongooseQuery.populate(populate);
    }

    return from(mongooseQuery.lean().exec());
  }

  update(id: string, updateAssetItemDto: UpdateAssetItemDto) {
    return this.validateObjectId(id).pipe(
      switchMap(() =>
        from(
          this.itemModel
            .findByIdAndUpdate(
              id,
              {
                ...updateAssetItemDto,
                updatedAt: new Date(),
              },
              {
                new: true,
                runValidators: true,
              },
            )
            .lean(),
        ),
      ),
      switchMap(updated => {
        if (!updated) {
          return throwError(
            () => new NotFoundException('Asset item not found'),
          );
        }

        return of(updated);
      }),
    );
  }

  private validateObjectId(id: string) {
    if (!Types.ObjectId.isValid(id)) {
      return throwError(() => new BadRequestException('Invalid id'));
    }

    return of(true);
  }

  private buildPopulate(include: AssetItemPopulationEnum[] = []) {
    const includeSet = new Set(include);
    const populates: QueryPopulateModel[] = [];

    if (includeSet.has(AssetItemPopulationEnum.CreatedBy)) {
      populates.push({
        path: 'createdBy',
        select: '_id username email name role status',
      });
    }

    if (includeSet.has(AssetItemPopulationEnum.UpdatedBy)) {
      populates.push({
        path: 'updatedBy',
        select: '_id username email name role status',
      });
    }

    if (includeSet.has(AssetItemPopulationEnum.AssetId)) {
      populates.push({
        path: 'assetId',
        select: '_id code name type vendor model imageUrls active description',
      });
    }

    return populates;
  }
}
