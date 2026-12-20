import { formatKeWhatsApp } from './format-wa'
import type { TOOL_DEFINITIONS } from './tool-schemas'

const NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions'

export type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export function bersihkanJawaban(teks: string): string {
  const tanpaThink = teks.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().replace(/^["']+|["']+$/g, '')
  return formatKeWhatsApp(tanpaThink)
}

async function panggilSatuModel(params: {
  apiKey: string
  model: string
  messages: ChatMessage[]
  tools?: typeof TOOL_DEFINITIONS
  temperature: number
  maxTokens: number
  fetchFn: typeof fetch
}): Promise<{ content: string; tool_calls?: ToolCall[] }> {
  const body: Record<string, unknown> = {
    model: params.model,
    temperature: params.temperature,
    max_tokens: params.maxTokens,
    messages: params.messages,
  }
  if (params.tools && params.tools.length > 0) {
    body.tools = params.tools
    body.tool_choice = 'auto'
  }
  const res = await params.fetchFn(NIM_ENDPOINT, {
    method: 'POST',
    signal: AbortSignal.timeout(25_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${params.apiKey}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`NIM ${params.model} membalas HTTP ${res.status}: ${errText.slice(0, 150)}`)
  }
  const json = (await res.json()) as {
    choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]
  }
  const msg = json.choices?.[0]?.message
  if (!msg) throw new Error(`NIM ${params.model} mengembalikan respons kosong`)
  return { content: msg.content ?? '', tool_calls: msg.tool_calls }
}

export async function panggilNim(params: {
  apiKey: string
  model: string
  fallbackModel: string
  messages: ChatMessage[]
  tools?: typeof TOOL_DEFINITIONS
  temperature: number
  maxTokens: number
  fetchFn?: typeof fetch
}): Promise<{ content: string; tool_calls?: ToolCall[] }> {
  const fn = params.fetchFn ?? fetch
  const kandidat =
    params.fallbackModel && params.fallbackModel !== params.model
      ? [params.model, params.fallbackModel]
      : [params.model]

  let errorTerakhir: Error | null = null
  for (const model of kandidat) {
    try {
      return await panggilSatuModel({ ...params, model, fetchFn: fn })
    } catch (err) {
      errorTerakhir = err instanceof Error ? err : new Error(String(err))
      console.error(`[AI] Gagal dengan model ${model}:`, errorTerakhir.message)
    }
  }
  throw errorTerakhir ?? new Error('Semua model AI gagal dihubungi')
}
