import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

const WINDOW_MS = 60 * 60 * 1000;

// Mỗi câu hỏi gọi Claude API (tốn tiền) nên giới hạn số câu mỗi user trong
// 1 giờ trượt. Bộ đếm nằm trong RAM: reset khi restart, và mỗi instance đếm
// riêng nếu chạy nhiều instance. Đặt sau ValidTokenGuard.
@Injectable()
export class ChatRateLimitGuard implements CanActivate {
  // userId -> thời điểm các request được nhận trong giờ vừa qua
  private readonly requests = new Map<string, number[]>();

  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const userId = request.payload?.userId;
    if (!userId) return false;

    const limit = this.configService.getOrThrow<number>('ai.chatLimitPerHour');
    const now = Date.now();
    const recent = (this.requests.get(userId) ?? []).filter(
      time => now - time < WINDOW_MS,
    );

    if (recent.length >= limit) {
      const minutes = Math.ceil((recent[0] + WINDOW_MS - now) / 60_000);
      // Phải là object: HttpExceptionFilter spread response vào body.
      throw new HttpException(
        {
          error: 'Too Many Requests',
          message: `AI chat limit reached (${limit} per hour). Try again in ${minutes} min.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    this.requests.set(userId, [...recent, now]);
    return true;
  }
}
