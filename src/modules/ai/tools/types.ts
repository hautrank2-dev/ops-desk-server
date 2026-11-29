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
export interface AiTool<S extends z.ZodType = z.ZodType> {
  definition: Anthropic.Tool;
  input: S;
  // Tool muốn client vẽ card từ KẾT QUẢ (vd. bảng xếp hạng, nút chọn user khi
  // assign_ticket trả "ambiguous"). Trả undefined = không có card.
  toCard?: (output: unknown) => { type: string; data: unknown } | undefined;
  // Write tools only: one English sentence saying what `run` changed, so the
  // change can be recorded if the answer never completes. undefined = nothing.
  describeChange?: (output: unknown) => string | undefined;
  run: (input: z.infer<S>, deps: AiToolDeps) => Promise<unknown>;
}
