# Agent API — gọi LLM self-hosted qua Ollama

Tài liệu này mô tả cách gọi API của **agent** (LLM chạy bằng [Ollama](https://ollama.com))
tại `http://localhost:11434`.

> Ollama chỉ có HTTP (không HTTPS) và **không có xác thực**. Chỉ gọi qua `localhost`
> hoặc mạng riêng (Tailscale). Không mở cổng này ra Internet.

Mục 1–10 nói về API của Ollama. Cách module `agent` của OpsDesk dùng nó: mục 11–13.

## 1. Cấu hình

| Biến môi trường | Ý nghĩa | Ví dụ |
|---|---|---|
| `AGENT_URL` | Địa chỉ server Ollama | `http://localhost:11434` |
| `AGENT_MODEL` | Tên model dùng để chat | `qwen3:4b` |
| `AGENT_NUM_CTX` | Context của model (token), mặc định `16384`; càng lớn càng tốn VRAM | `16384` |

- Cùng máy: `http://localhost:11434`.
- Máy khác trong Tailscale: `http://<IP-Tailscale>:11434` (lấy IP bằng `tailscale ip -4`).
  Ollama phải lắng nghe ngoài localhost (đặt `OLLAMA_HOST=0.0.0.0:11434` rồi khởi động lại)
  và firewall chỉ nên cho dải `100.64.0.0/10`.

Cổng 11434 là **một server dùng chung cho mọi model**. Model được chọn theo từng yêu cầu
qua trường `"model"` trong body. Model tự nạp vào VRAM ở lần gọi đầu (chậm hơn vài giây)
và tự gỡ sau khoảng 5 phút không dùng.

## 2. Các endpoint chính

| Method | Endpoint | Dùng để |
|---|---|---|
| GET | `/` | Health check đơn giản (trả `Ollama is running`) |
| GET | `/api/version` | Phiên bản Ollama |
| GET | `/api/tags` | Danh sách model đã pull |
| GET | `/api/ps` | Model đang nằm trong VRAM |
| POST | `/api/chat` | Chat (API riêng của Ollama) |
| POST | `/api/generate` | Sinh văn bản một lượt (không có lịch sử hội thoại) |
| POST | `/api/embed` | Tạo embedding |
| POST | `/v1/chat/completions` | Chat theo chuẩn **OpenAI** (khuyên dùng trong code) |
| POST | `/v1/embeddings` | Embedding theo chuẩn OpenAI |

## 3. Health check

```bash
curl -s -m 5 http://localhost:11434/
```

Trả `Ollama is running` là server sống. Server sống chưa chắc model dùng được, kiểm tra thêm:

```bash
curl -s http://localhost:11434/api/tags   # model đã pull
curl -s http://localhost:11434/api/ps     # model đang nạp (rỗng = đang rảnh, không phải lỗi)
```

Kiểm tra model trả lời được (module `agent` chỉ kiểm tra `/api/tags`, xem mục 11):

```bash
curl -s http://localhost:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"qwen3:4b","max_tokens":16,"messages":[{"role":"user","content":"Reply with just: OK"}]}'
```

## 4. Chat — chuẩn OpenAI (`/v1/chat/completions`)

Request:

```json
{
  "model": "qwen3:4b",
  "messages": [
    { "role": "system", "content": "Bạn là trợ lý của OpsDesk." },
    { "role": "user", "content": "Xin chào" }
  ],
  "temperature": 0.2,
  "stream": false
}
```

Response (rút gọn):

```json
{
  "choices": [
    { "message": { "role": "assistant", "content": "Xin chào! ..." }, "finish_reason": "stop" }
  ],
  "usage": { "prompt_tokens": 12, "completion_tokens": 30, "total_tokens": 42 }
}
```

Câu trả lời nằm ở `choices[0].message.content`.

### Streaming

Đặt `"stream": true`. Server trả về SSE, mỗi dòng `data: {...}` chứa
`choices[0].delta.content`, kết thúc bằng `data: [DONE]`.

## 5. Chat — API riêng của Ollama (`/api/chat`)

```json
{
  "model": "qwen3:4b",
  "messages": [{ "role": "user", "content": "Xin chào" }],
  "stream": false,
  "think": false,
  "keep_alive": "10m",
  "options": { "temperature": 0.2, "num_ctx": 8192 }
}
```

Câu trả lời nằm ở `message.content`. Mặc định `/api/chat` **stream** (trả nhiều dòng JSON),
nhớ đặt `"stream": false` nếu muốn nhận một cục.

Các tham số hay dùng:

| Tham số | Ý nghĩa |
|---|---|
| `think` | `true` trả phần suy nghĩ riêng ở `message.thinking`. Module `agent` luôn gửi `true` vì với `false`, `qwen3` để lộ phần suy nghĩ vào `content` |
| `keep_alive` | Giữ model trong VRAM bao lâu (`"10m"`, `"1h"`, `-1` = mãi mãi) |
| `options.temperature` | Thấp (0–0.3) cho tool calling để tham số ổn định |
| `options.num_ctx` | Độ dài context. Mặc định thấp, nên tăng (ví dụ 8192) khi có tool schema và dữ liệu DB |

## 6. Tool calling

Khai báo `tools` theo chuẩn OpenAI:

```json
{
  "model": "qwen3:4b",
  "messages": [{ "role": "user", "content": "Cho tôi xem ticket TCK-123" }],
  "tools": [
    {
      "type": "function",
      "function": {
        "name": "get_ticket",
        "description": "Lấy thông tin một ticket theo mã",
        "parameters": {
          "type": "object",
          "properties": { "code": { "type": "string", "description": "Mã ticket" } },
          "required": ["code"]
        }
      }
    }
  ]
}
```

Nếu model quyết định gọi tool, response có `choices[0].message.tool_calls`
(tên tool và `arguments` dạng JSON). Server chạy tool rồi gửi kết quả lại:

```json
{ "role": "tool", "tool_call_id": "<id từ tool_calls>", "content": "{\"code\":\"TCK-123\",\"status\":\"Open\"}" }
```

Lặp cho đến khi `finish_reason` là `stop`. Giới hạn số vòng lặp (ví dụ tối đa 4) để tránh treo.

Lưu ý với model nhỏ:
- Giữ ít tool, mô tả ngắn, dùng `enum` thay vì chuỗi tự do.
- Luôn kiểm tra `arguments` bằng zod trước khi chạy.
- Tool ghi dữ liệu (sửa/xoá) cần bước xác nhận của người dùng trên UI.
- Chỉ dùng model có tag `tools` trên [ollama.com/library](https://ollama.com/library).

## 7. Embedding

```bash
curl -s http://localhost:11434/api/embed \
  -H "Content-Type: application/json" \
  -d '{"model":"nomic-embed-text","input":["máy in không in được","printer lỗi"]}'
```

Kết quả: `embeddings` là mảng vector, mỗi phần tử ứng với một chuỗi trong `input`.
`nomic-embed-text` là model embedding, **không dùng để chat**.

## 8. Gọi từ NestJS

Module `agent` dùng `@nestjs/http-client` gọi `/api/chat` (mục 11). Ngoài ra, cách đơn giản nhất: SDK `openai` trỏ vào Ollama (cùng client chạy được với Groq, OpenRouter, vLLM).

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: `${process.env.AGENT_URL}/v1`,
  apiKey: 'ollama', // Ollama không kiểm tra, SDK yêu cầu có giá trị
});

const res = await client.chat.completions.create({
  model: process.env.AGENT_MODEL!,
  messages: [{ role: 'user', content: 'Xin chào' }],
});
console.log(res.choices[0].message.content);
```

Health check chỉ cần `fetch` có sẵn của Node 18+ (không cần axios):

```ts
const res = await fetch(`${process.env.AGENT_URL}/api/tags`, {
  signal: AbortSignal.timeout(5000),
});
const ok = res.ok;
```

## 9. Gọi bằng PowerShell

Dấu `\"` trong `curl.exe` dễ bị PowerShell làm hỏng, dùng `Invoke-RestMethod`:

```powershell
(Invoke-RestMethod http://localhost:11434/v1/chat/completions -Method Post `
  -ContentType "application/json" `
  -Body (@{ model = "qwen3:4b"; messages = @(@{ role = "user"; content = "Xin chao" }) } | ConvertTo-Json -Depth 5)
).choices[0].message.content
```

## 10. Lỗi thường gặp

| Hiện tượng | Nguyên nhân thường gặp |
|---|---|
| Không kết nối được (`ECONNREFUSED`) | Ollama chưa chạy, sai cổng, hoặc đang chỉ lắng nghe `127.0.0.1` |
| Máy khác không gọi được | `OLLAMA_HOST` chưa mở ra ngoài, hoặc firewall chặn cổng 11434 |
| `model "..." not found` | Chưa pull model: `ollama pull <tên-model>` |
| Lần gọi đầu rất chậm | Model đang nạp vào VRAM, bình thường |
| Chậm bất thường | Đang chạy bằng CPU. Kiểm tra `ollama ps`, cột `PROCESSOR` phải là `100% GPU` |
| Model không gọi tool | Model không hỗ trợ tool, hoặc quá nhỏ. Thử model lớn hơn (`qwen3:8b`, `qwen3:14b`) |
| Trả lời bị cắt hoặc quên ngữ cảnh | `num_ctx` quá thấp, tăng lên |

## 11. Module `agent` trong OpsDesk

Code ở `src/modules/agent`. Chat widget của client gọi module này.

### Endpoint

| Method | Endpoint | Xác thực | Trả về |
|---|---|---|---|
| GET | `/api/agent/health` | `Authorization: Bearer <token>` | `{ model, reachable, installed, ok, available, error? }` |
| POST | `/api/agent/chat` | `Authorization: Bearer <token>` | SSE |

Body của `/api/agent/chat`:

```json
{
  "message": "UPS-APC-1500 có bao nhiêu cái?",
  "conversationId": "<tuỳ chọn, để hỏi tiếp>",
  "context": { "route": "/tickets", "ticketId": "<tuỳ chọn>" }
}
```

### SSE event

| Event | Data | Khi nào |
|---|---|---|
| `meta` | `{ conversationId }` | Đã có hội thoại |
| `thinking` | `{ text }` | Model đang suy nghĩ (client chỉ hiện "Thinking…" vì nội dung quá dài) |
| `text` | `{ text }` | Từng đoạn câu trả lời |
| `tool` | `{ id, name, status }` | `status`: `running`, `done`, `error` |
| `card` | `{ type, data }` | Tool cần UI vẽ card (ranking, chọn user) |
| `done` | `{ usage: { input_tokens, output_tokens } }` | Kết thúc |
| `error` | `{ message }` | Lỗi |

### Luồng xử lý

1. `checkModel`: Ollama còn sống và model đã pull (`GET /api/tags`).
2. Tạo mới hoặc đọc hội thoại, ghép system prompt, lịch sử và câu hỏi.
3. Gọi `/api/chat` (stream), chuyển `thinking` và `text` về client.
4. Nếu model trả `tool_calls`: kiểm tra tham số bằng zod, chạy tool, gửi kết quả lại bằng
   message `{ "role": "tool", "tool_name": "...", "content": "..." }`, quay lại bước 3.
5. Không còn `tool_calls` thì lưu câu hỏi và câu trả lời. Đọc lại qua `/api/ai/conversations`.
   Hội thoại được tạo trước khi gọi model (client cần id ngay); nếu câu đầu lỗi thì nó
   rỗng và không hiện trong danh sách.

### Lịch sử

Chỉ lưu câu hỏi, câu trả lời cuối và card. Khi gửi lại cho model, mỗi card được dựng
lại thành một lần gọi tool kèm kết quả (`history.ts`), để model hiểu các câu như
"gán cái đầu tiên". Kết quả của các tool không có card thì không được giữ.

Nếu lỗi, timeout hoặc client ngắt giữa chừng mà đã có text, card hoặc thay đổi dữ liệu,
lượt đó vẫn được lưu. Tool ghi khai báo `describeChange` để câu trả lời ghi rõ những gì
đã đổi. Text của vòng đang stream dở thì không được lưu.

### Context

Ollama cắt prompt quá dài mà không báo lỗi, nên server tự cắt trước mỗi vòng
(`context-budget.ts`). Ngân sách cho prompt = `AGENT_NUM_CTX` trừ phần chừa cho câu trả
lời (`NUM_PREDICT`, tối đa 1/4 context). Thứ tự cắt:

1. Bỏ nguyên các lượt lịch sử cũ nhất.
2. Nếu câu hỏi hiện tại vẫn quá dài: bỏ `thinking` cũ, rồi cắt kết quả tool từ cũ nhất.
   Lượt ngay trước được giữ lại nếu nó không quá 1/3 chỗ trống.

Số token chỉ là ước lượng (3 ký tự một token). Server ghi cảnh báo khi số token thật
(`prompt_eval_count`) vượt ngân sách.

Khác với `/v1/chat/completions` ở mục 6: `arguments` của `/api/chat` là object (không phải
chuỗi JSON) và kết quả tool dùng `tool_name`, không dùng `tool_call_id`.

Model local hay bỏ qua tham số không dùng, nên trước khi validate server điền `null`
cho mọi key còn thiếu.

### Giới hạn

Hằng số ở đầu `agent.service.ts`:

| Hằng số | Giá trị | Ý nghĩa |
|---|---|---|
| `MAX_TOOL_ROUNDS` | 8 | Số vòng gọi tool; vòng cuối không gửi tool |
| `MAX_HISTORY_MESSAGES` | 20 | Số message cũ gửi kèm |
| `NUM_PREDICT` | 4096 | Token output tối đa, tính cả phần suy nghĩ |
| `HEADERS_TIMEOUT_MS` | 90 000 | Chờ Ollama phản hồi (gồm thời gian nạp model) |
| `TOTAL_TIMEOUT_MS` | 180 000 | Tổng thời gian cho một câu hỏi |

## 12. Tool

Tool nằm ở `src/modules/ai/tools`, dùng chung cho `agent` (Ollama) và `ai` (Claude).

| Tool | Loại | Việc làm |
|---|---|---|
| `search_tickets` | đọc | Tìm ticket theo bộ lọc |
| `get_ticket` | đọc | Chi tiết một ticket; chỉ kèm các comment mới nhất (≤ 40, tổng ≤ 8000 ký tự) |
| `get_ticket_stats` | đọc | Đếm ticket theo nhóm |
| `search_users` | đọc | Tìm user |
| `search_assets` | đọc | Tìm asset, kèm item nếu cần |
| `present_ranking` | UI | Hiện card xếp hạng; mã, tiêu đề, priority, status lấy từ DB, ticket không tồn tại bị bỏ |
| `assign_ticket` | **ghi** | Gán người xử lý ticket |

### `search_assets`

| Tham số | Kiểu | Ý nghĩa |
|---|---|---|
| `code`, `name`, `vendor`, `model` | string | Tìm một phần, không phân biệt hoa thường |
| `type` | mảng `AssetType` | `Device`, `Appliance`, `Furniture`, `IT`, `Facility` |
| `active` | boolean | Mặc định `true` |
| `createdBy` | string | User id |
| `sortBy` | enum | `createdAt` (mặc định), `updatedAt`, `code`, `name`, `type`, `active` |
| `order` | `asc` / `desc` | Mặc định `desc` |
| `itemCount` | boolean | Thêm `itemCount` cho mỗi asset |
| `includeItems` | boolean | Thêm danh sách `items` và `itemCount` |
| `limit` | số nguyên | Mặc định 20, tối đa 50; có `includeItems` thì tối đa 5 |

Mọi tham số nhận `null` nếu không dùng. Mỗi asset trả tối đa 10 item (`itemCount` vẫn là
tổng số).

Kết quả:

```jsonc
{
  "total": 1,     // số asset khớp bộ lọc
  "returned": 1,  // số asset trong lần trả này
  // "note": chỉ có khi returned < total, nhắc model đếm theo total
  // (search_tickets cũng vậy)
  "assets": [
    {
      "id": "...", "code": "UPS-APC-1500", "name": "...", "type": "...",
      "vendor": "...", "model": "...", "active": true,
      "itemCount": 4,  // khi có itemCount hoặc includeItems
      "items": [       // khi có includeItems
        { "id": "...", "code": "...", "status": "...", "serialNumber": "...", "note": "..." }
      ]
    }
  ]
}
```

`aggregate()` không tự ép kiểu như `find()` (ví dụ chuỗi `createdBy` thành ObjectId), nên
filter được ép bằng `assetModel.find().cast()` trước khi đưa vào `$match`. `$lookup` đặt sau
`$limit` để chỉ join các asset được trả về.

## 13. Thêm một tool mới

1. Tạo `src/modules/ai/tools/<ten>.tool.ts`, export một `AiTool`.
2. `input` (zod): tham số không bắt buộc dùng `.nullable()`.
3. `definition`: `strict: true`, mọi key đều nằm trong `required`, enum nullable dùng
   `nullableEnum` / `nullableEnumArray`. Mô tả nói rõ **khi nào không** đặt tham số.
4. `run`: giới hạn `limit`, chỉ trả field cần thiết, trả cả `total` nếu là tìm kiếm. Tool
   ghi thì khai báo thêm `describeChange`.
5. Đăng ký vào `AI_TOOLS` trong `tools/index.ts`.
6. Cần model Mongoose mới: thêm vào `AiToolDeps` (`types.ts`), `toolDeps` của **cả hai**
   service và `MongooseModule.forFeature` của **cả hai** module.
7. Cập nhật **cả hai** system prompt: `agent/prompts/system.ts` và `ai/prompts/system.ts`.
8. Client: thêm nhãn vào `TOOL_LABELS` trong `src/components/ai/chat-widget/index.tsx`.
9. Cập nhật `docs/ai-architecture.html` và bảng ở mục 12.

Với model nhỏ, kiểm tra bằng câu hỏi thật: nó chọn đúng tool chưa, có tự thêm bộ lọc không,
con số trong câu trả lời có khớp kết quả tool không.
