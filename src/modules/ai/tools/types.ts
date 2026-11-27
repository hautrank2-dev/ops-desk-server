import type Anthropic from '@anthropic-ai/sdk';
import type { Model } from 'mongoose';
import type { z } from 'zod';
import type { Asset, Item, Ticket, TicketComment, User } from 'src/schemas';

export interface AiToolDeps {
  ticketModel: Model<Ticket>;
  commentModel: Model<TicketComment>;
  userModel: Model<User>;
  assetModel: Model<Asset>;
  itemModel: Model<Item>;
  userId?: string;
}

// Mỗi tool = schema gửi cho Claude + zod validate input + handler (đa số chỉ đọc; assign_ticket là tool ghi).
// `card` = tool chỉ dùng để trả structured output cho client (không đọc DB).
export interface AiTool<S extends z.ZodType = z.ZodType> {
  definition: Anthropic.Tool;
  input: S;
  card?: string;
  // Tool vừa đọc/ghi DB vừa muốn client vẽ card từ KẾT QUẢ (vd. nút chọn user
  // khi assign_ticket trả "ambiguous"). Trả undefined = không có card.
  toCard?: (output: unknown) => { type: string; data: unknown } | undefined;
  run: (input: z.infer<S>, deps: AiToolDeps) => Promise<unknown>;
}
