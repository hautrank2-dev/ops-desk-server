import z from 'zod';
import { AiTool } from './types';
import { nullableEnum, nullableEnumArray, truncatedNote } from './shared';
import { Asset, AssetType, Item } from 'src/schemas';
import { QueryFilter, Types } from 'mongoose';
import { escapeRegex } from 'src/utils/query';

const MAX_ASSETS = 50;
// Item lists are long: cap both so the result fits a local model's context
const MAX_ASSETS_WITH_ITEMS = 5;
const MAX_ITEMS_PER_ASSET = 10;

const SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'code',
  'name',
  'type',
  'active',
] as const;

const input = z.object({
  code: z.string().nullable(),
  name: z.string().nullable(),
  type: z.array(z.enum(AssetType)).nullable(),
  vendor: z.string().nullable(),
  model: z.string().nullable(),
  active: z.boolean().nullable(),
  createdBy: z.string().nullable(),
  sortBy: z.enum(SORT_FIELDS).nullable(),
  order: z.enum(['asc', 'desc']).nullable(),
  itemCount: z.boolean().nullable(),
  includeItems: z.boolean().nullable(),
  limit: z.number().int().nullable(),
});

type AssetRow = Asset & {
  _id: Types.ObjectId;
  // Only present when `$lookup` ran
  items?: (Item & { _id: Types.ObjectId })[];
};

export const searchAssetsTool: AiTool<typeof input> = {
  input,
  definition: {
    name: 'search_assets',
    description:
      'Search assets (physical equipment: devices, appliances, furniture, IT, facility) with filters. Returns total and compact rows (id, code, name, type, vendor, model, active). An asset has many items (physical units): set itemCount to also get the number of items, or includeItems to also list them. Pass null for any filter you do not need. Defaults: active assets only, sortBy = createdAt, order = desc, limit = 20.',
    strict: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: Object.keys(input.shape),
      properties: {
        code: {
          type: ['string', 'null'],
          description: 'Partial match on code.',
        },
        name: {
          type: ['string', 'null'],
          description:
            'Partial match on name. Pass it as the user wrote it, do not translate.',
        },
        type: nullableEnumArray(
          Object.values(AssetType),
          'Asset categories. Set only when the user names a category. A generic word such as "equipment" or "thiết bị" is not a category: pass null.',
        ),
        vendor: {
          type: ['string', 'null'],
          description: 'Partial match on vendor.',
        },
        model: {
          type: ['string', 'null'],
          description: 'Partial match on model.',
        },
        active: {
          type: ['boolean', 'null'],
          description: 'Active status.',
        },
        createdBy: {
          type: ['string', 'null'],
          description: 'User id.',
        },
        sortBy: nullableEnum([...SORT_FIELDS]),
        order: nullableEnum(['asc', 'desc'], 'Sort order.'),
        itemCount: {
          type: ['boolean', 'null'],
          description:
            'If true, each asset also has itemCount: the number of its items.',
        },
        includeItems: {
          type: ['boolean', 'null'],
          description: `If true, each asset also has items (code, status, serialNumber, note) and itemCount. Returns at most ${MAX_ASSETS_WITH_ITEMS} assets and ${MAX_ITEMS_PER_ASSET} items per asset.`,
        },
        limit: {
          type: ['integer', 'null'],
          description: 'Max number of assets.',
        },
      },
    } as never,
  },
  run: async (args, { assetModel, itemModel }) => {
    const filter: QueryFilter<Asset> = { active: args.active ?? true };
    const contains = (value: string) => ({
      $regex: escapeRegex(value),
      $options: 'i',
    });

    if (args.code) filter.code = contains(args.code);
    if (args.name) filter.name = contains(args.name);
    if (args.vendor) filter.vendor = contains(args.vendor);
    if (args.model) filter.model = contains(args.model);
    if (args.type?.length) filter.type = { $in: args.type };
    if (args.createdBy) filter.createdBy = args.createdBy;

    const needItems = !!(args.itemCount || args.includeItems);
    const maxLimit = args.includeItems ? MAX_ASSETS_WITH_ITEMS : MAX_ASSETS;
    const limit = Math.max(1, Math.min(maxLimit, args.limit ?? 20));
    const sortBy = args.sortBy ?? 'createdAt';
    const direction = args.order === 'asc' ? 1 : -1;
    // aggregate() does not cast (createdBy string -> ObjectId), a query does
    const match = assetModel.find().cast(assetModel, filter);

    const [total, docs] = await Promise.all([
      assetModel.countDocuments(filter),
      assetModel.aggregate<AssetRow>([
        { $match: match },
        { $sort: { [sortBy]: direction, _id: 1 } },
        { $limit: limit },
        // Joined after $limit, so only the returned assets are looked up
        ...(needItems
          ? [
              {
                $lookup: {
                  from: itemModel.collection.name,
                  localField: '_id',
                  foreignField: 'assetId',
                  as: 'items',
                },
              },
            ]
          : []),
      ]),
    ]);

    return {
      total,
      returned: docs.length,
      ...truncatedNote(total, docs.length),
      assets: docs.map(({ items = [], ...asset }) => ({
        id: String(asset._id),
        code: asset.code,
        name: asset.name,
        type: asset.type,
        vendor: asset.vendor,
        model: asset.model,
        active: asset.active,
        ...(needItems ? { itemCount: items.length } : {}),
        ...(args.includeItems
          ? {
              items: items.slice(0, MAX_ITEMS_PER_ASSET).map(item => ({
                id: String(item._id),
                code: item.code,
                status: item.status,
                serialNumber: item.serialNumber,
                note: item.note,
              })),
            }
          : {}),
      })),
    };
  },
};
