import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { TableResponse } from 'src/types/response';
import {
  TrafficEventPopulation,
  TrafficEventQueryDto,
} from './dto/traffic-event-query.dto';

const MAX_PAGE_SIZE = 200;
const SERVICE_CACHE_TTL_MS = 60_000;
const TRAFFIC_SERVICE_NAMES = [
  'license_plate',
  'vehicle_crossline',
  'wrong_way_detection',
  'wrong_lane_detection',
  'red_light_violation',
  'traffic_congestion_detection',
  'traffic_illegal_parking',
];

@Injectable()
export class VmsService implements OnModuleDestroy {
  private readonly pool: Pool;
  private serviceCache = { ids: new Map<string, string>(), expiresAt: 0 };

  constructor(configService: ConfigService) {
    this.pool = new Pool({
      connectionString: configService.get<string>('vms.databaseUrl'),
      max: 10,
    });
  }

  onModuleDestroy() {
    return this.pool.end();
  }

  async findTrafficEvents(
    query: TrafficEventQueryDto,
  ): Promise<TableResponse<Record<string, unknown>>> {
    const page = Math.max(query.page ?? 1, 1);
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), MAX_PAGE_SIZE);
    const populations = new Set(query.populations ?? []);
    const empty = { page, pageSize, total: 0, totalPage: 0, items: [] };

    const serviceIds = await this.resolveServiceIds(query.serviceNames);
    if (!serviceIds.length) return empty;

    // Cùng điều kiện với ivms: mặc định quét từ epoch đến hiện tại
    const params: unknown[] = [
      serviceIds,
      query.startTriggerAt ?? new Date(0).toISOString(),
      query.endTriggerAt ?? new Date().toISOString(),
    ];
    const clauses = [
      'e.service_id = ANY($1::uuid[])',
      'e.trigger_time >= $2',
      'e.trigger_time <= $3',
    ];
    if (query.cameraIds?.length) {
      params.push(query.cameraIds);
      clauses.push(`e.camera_id = ANY($${params.length}::varchar[])`);
    }
    if (query.status !== undefined) {
      params.push(query.status);
      clauses.push(`e.status = $${params.length}`);
    }
    if (query.isWatchlist !== undefined) {
      clauses.push(
        `et.watchlist_plate_id IS ${query.isWatchlist ? 'NOT ' : ''}NULL`,
      );
    }
    const from = `FROM event e
      INNER JOIN event_traffic et ON et.event_id = e.id
      WHERE ${clauses.join(' AND ')}`;

    // ivms chạy tuần tự count → page; ở đây chạy song song
    const [countResult, pageResult] = await Promise.all([
      this.pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total ${from}`,
        params,
      ),
      this.pool.query(
        `SELECT e.id, e.camera_id, e.trigger_time, e.thumb_path, e.recording_path,
                e.is_reviewed, e.status, e.data,
                et.watchlist_plate_id, et.predicted_license_number, et.vehicle_type,
                et.vehicle_thumb_path, et.license_plate_thumb_path, et.color,
                s.name AS service_name, s.level AS service_level
         ${from.replace('WHERE', 'INNER JOIN service s ON s.id = e.service_id WHERE')}
         ORDER BY e.trigger_time DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize],
      ),
    ]);
    const events = pageResult.rows;
    const total = countResult.rows[0].total;

    const [cameras, watchlists] = await Promise.all([
      populations.has(TrafficEventPopulation.CAMERA)
        ? this.findByIds(
            'camera',
            'camera_id',
            'varchar',
            events.map((event) => event.camera_id),
          )
        : new Map<string, unknown>(),
      populations.has(TrafficEventPopulation.WATCHLIST)
        ? this.findByIds(
            'watchlist_license_plate',
            'id',
            'uuid',
            events.map((event) => event.watchlist_plate_id),
          )
        : new Map<string, unknown>(),
    ]);

    const items = events.map((event) => ({
      id: event.id,
      event_type: event.service_name,
      level: event.service_level ?? 0,
      camera_id: event.camera_id,
      trigger_time: event.trigger_time,
      thumb_path: event.thumb_path,
      recording_path: event.recording_path,
      is_reviewed: event.is_reviewed,
      is_watchlist: event.watchlist_plate_id !== null,
      status: event.status,
      data: event.data ?? {},
      ...(populations.size > 0 && {
        detail: populations.has(TrafficEventPopulation.DETAIL)
          ? {
              watchlist_plate_id: event.watchlist_plate_id,
              predicted_license_number: event.predicted_license_number,
              vehicle_type: event.vehicle_type,
              vehicle_thumb_path: event.vehicle_thumb_path,
              license_plate_thumb_path: event.license_plate_thumb_path,
              color: event.color,
            }
          : null,
        camera: cameras.get(event.camera_id) ?? null,
        watchlist: watchlists.get(event.watchlist_plate_id) ?? null,
      }),
    }));

    return {
      page,
      pageSize,
      total,
      totalPage: Math.ceil(total / pageSize),
      items,
    };
  }

  private async resolveServiceIds(names?: string[]): Promise<string[]> {
    if (Date.now() >= this.serviceCache.expiresAt) {
      const { rows } = await this.pool.query<{ id: string; name: string }>(
        'SELECT id, name FROM service',
      );
      this.serviceCache = {
        ids: new Map(rows.map((row) => [row.name, row.id])),
        expiresAt: Date.now() + SERVICE_CACHE_TTL_MS,
      };
    }
    const wanted = names?.length
      ? names.filter((name) => TRAFFIC_SERVICE_NAMES.includes(name))
      : TRAFFIC_SERVICE_NAMES;
    return wanted.flatMap((name) => this.serviceCache.ids.get(name) ?? []);
  }

  private async findByIds(
    table: string,
    column: string,
    columnType: string,
    values: (string | null)[],
  ) {
    const ids = [...new Set(values.filter(Boolean))];
    if (!ids.length) return new Map<string, unknown>();
    const { rows } = await this.pool.query(
      `SELECT * FROM ${table} WHERE ${column} = ANY($1::${columnType}[])`,
      [ids],
    );
    return new Map<string, unknown>(rows.map((row) => [row[column], row]));
  }
}
