# Agent API — gọi LLM self-hosted qua Ollama

Tài liệu này mô tả cách gọi API của **agent** (LLM chạy bằng [Ollama](https://ollama.com))
tại `http://localhost:11434`.

> Ollama chỉ có HTTP (không HTTPS) và **không có xác thực**. Chỉ gọi qua `localhost`
> hoặc mạng riêng (Tailscale). Không mở cổng này ra Internet.

## 1. Cấu hình

| Biến môi trường | Ý nghĩa | Ví dụ |
|---|---|---|
| `AGENT_URL` | Địa chỉ server Ollama | `http://localhost:11434` |
| `AGENT_MODEL` | Tên model dùng để chat | `qwen3:4b` |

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

Kiểm tra model trả lời được (giống `checkHealth` của module `agent`):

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
| `think` | `false` tắt chế độ suy nghĩ của Qwen3 (nhanh hơn, ít lỗi vòng lặp) |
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

Cách đơn giản nhất: SDK `openai` trỏ vào Ollama (cùng client chạy được với Groq, OpenRouter, vLLM).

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
