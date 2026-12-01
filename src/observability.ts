/** The most basic observability, but still with traces. It writes all the spans to
 * disk as .jsonl, which is which is a json array without needing the [] so you can
 * just append.
 *
 * If we can't observe software, it's vibez, not engineering. In production, we will
 * use Langfuse or something similar for easier visualization.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type {
  Message,
  MessageParam,
} from "@anthropic-ai/sdk/resources/messages";
import {
  type Attributes,
  type Span,
  SpanStatusCode,
  type Tracer,
  trace,
} from "@opentelemetry/api";
import { type ExportResult, ExportResultCode } from "@opentelemetry/core";
import { JsonTraceSerializer } from "@opentelemetry/otlp-transformer";
import { NodeSDK } from "@opentelemetry/sdk-node";
import {
  BatchSpanProcessor,
  type ReadableSpan,
  type SpanExporter,
} from "@opentelemetry/sdk-trace";

/** Where spans are written. Gitignored. Override with OTEL_TRACE_FILE. */
export const TRACE_FILE = process.env.OTEL_TRACE_FILE ?? ".traces/spans.jsonl";

const SERVICE_NAME = "agent-from-scratch";

/** Appends one OTLP/JSON ExportTraceServiceRequest per batch, one per line, so the
 * OpenTelemetry Collector's otlpjsonfile receiver can replay the file (see
 * docker-compose.yml). */
export class JsonlSpanExporter implements SpanExporter {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
  }

  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    try {
      const body = JsonTraceSerializer.serializeRequest(spans);
      if (body) appendFileSync(this.path, `${Buffer.from(body)}\n`);
      done({ code: ExportResultCode.SUCCESS });
    } catch (error) {
      done({ code: ExportResultCode.FAILED, error: error as Error });
    }
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

let sdk: NodeSDK | undefined;

/** Start tracing. Call once, as early as possible. Safe to call repeatedly. */
export function initObservability(path: string = TRACE_FILE): void {
  if (sdk) return;
  sdk = new NodeSDK({
    serviceName: SERVICE_NAME,
    spanProcessors: [
      new BatchSpanProcessor({ exporter: new JsonlSpanExporter(path) }),
    ],
  });
  sdk.start();

  // Flush buffered spans on exit (Ctrl+C included).
  function stop(): void {
    void shutdownObservability().finally(() => process.exit());
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

/** Flush and stop. */
export async function shutdownObservability(): Promise<void> {
  const current = sdk;
  sdk = undefined;
  await current?.shutdown();
}

export function getTracer(name: string = SERVICE_NAME): Tracer {
  return trace.getTracer(name);
}

/** Run `fn` inside an active span. Ends the span, and records the exception and
 * error status if `fn` throws. Span duration is the latency. If given,
 * `resultAttributes` maps the result to attributes set on the span. */
export function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T>,
  resultAttributes?: (result: T) => Attributes,
): Promise<T> {
  return getTracer().startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await fn(span);
      if (resultAttributes) span.setAttributes(resultAttributes(result));
      return result;
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });
}

/** Higher-order `withSpan`: wraps an async function so every call runs in its own
 * span. `input` maps the call's arguments to attributes set at span start;
 * `output` maps the result to attributes set on success. The function itself stays
 * free of tracing code. */
export function traced<A extends unknown[], T>(
  name: string,
  attrs: {
    input?: (...args: A) => Attributes;
    output?: (result: T) => Attributes;
  },
  fn: (...args: A) => Promise<T>,
): (...args: A) => Promise<T> {
  return (...args) =>
    withSpan(
      name,
      attrs.input?.(...args) ?? {},
      () => fn(...args),
      attrs.output,
    );
}

/** `withSpan` for an Anthropic messages call: records the request model,
 * max_tokens and messages, then the response content, the response model, stop_reason and token usage. */
export function withLlmSpan(
  request: { model: string; max_tokens: number; messages: MessageParam[] },
  fn: () => Promise<Message>,
): Promise<Message> {
  return withSpan(
    "llm.call",
    {
      "gen_ai.request.model": request.model,
      "gen_ai.request.max_tokens": request.max_tokens,
      // Langfuse shows these as the observation's Input and Output.
      "langfuse.observation.input": JSON.stringify(request.messages),
    },
    fn,
    (m) => ({
      "langfuse.observation.output": JSON.stringify(m.content),
      "gen_ai.response.model": m.model,
      "gen_ai.response.finish_reasons": [m.stop_reason ?? "unknown"],
      "gen_ai.usage.input_tokens": m.usage.input_tokens,
      "gen_ai.usage.output_tokens": m.usage.output_tokens,
    }),
  );
}
