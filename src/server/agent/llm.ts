// Llamada de bajo nivel a OpenRouter (chat completions con tools). Corre en el
// worker (tsx), así que no importa `server-only`; lee la clave del entorno
// directamente. La clave y el modelo se pasan por parámetro o desde process.env.
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

export type ToolSpec = {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema
};

// Mensaje en formato wire de OpenAI/OpenRouter.
export type WireMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
};

export type ToolCall = { id: string; name: string; arguments: string };

export type ChatCompletionResult = {
  text: string;
  toolCalls: ToolCall[];
  promptTokens: number;
  completionTokens: number;
};

export async function chatCompletion(input: {
  model: string;
  messages: WireMessage[];
  tools?: ToolSpec[];
  maxTokens?: number;
}): Promise<{ ok: true; result: ChatCompletionResult } | { ok: false; error: string }> {
  const key = (process.env.OPENROUTER_API_KEY ?? "").trim();
  if (!key) {
    return { ok: false, error: "Sin OPENROUTER_API_KEY. Configúrala en Ajustes → IA o en .env." };
  }
  try {
    const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: input.model,
        messages: input.messages,
        ...(input.tools?.length
          ? {
              tools: input.tools.map((t) => ({
                type: "function",
                function: { name: t.name, description: t.description, parameters: t.parameters },
              })),
            }
          : {}),
        max_tokens: input.maxTokens ?? 1000,
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, error: `OpenRouter ${res.status}: ${detail.slice(0, 300)}` };
    }
    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
      }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const msg = json.choices?.[0]?.message;
    const toolCalls = (msg?.tool_calls ?? [])
      .filter((tc) => tc?.id)
      .map((tc) => ({
        id: tc.id!,
        name: tc.function?.name ?? "",
        arguments: tc.function?.arguments ?? "{}",
      }));
    return {
      ok: true,
      result: {
        text: msg?.content ?? "",
        toolCalls,
        promptTokens: json.usage?.prompt_tokens ?? 0,
        completionTokens: json.usage?.completion_tokens ?? 0,
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Fallo de red" };
  }
}
