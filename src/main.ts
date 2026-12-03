import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import { ExitPromptError } from "@inquirer/core";
import input from "@inquirer/input";
import { evaluate } from "mathjs";
import { z } from "zod";
import type * as core from "zod/v4/core";
import {
  initObservability,
  shutdownObservability,
  withLlmSpan,
} from "./observability.ts";

function createAnthropicClient() {
  const awsAccessKey = process.env.AWS_ACCESS_KEY_ID || '';
  const awsSecretKey = process.env.AWS_SECRET_ACCESS_KEY || '';
  return new AnthropicBedrock({ awsAccessKey, awsSecretKey });
}
const client = createAnthropicClient();

// It's good to have these be configrable by environment variable
const model = process.env.MODEL || "global.anthropic.claude-sonnet-5-5";
const max_tokens = Number.parseInt(process.env.MAX_TOKENS ?? "", 10) || 20000;
const max_wikipedia_chars = Number.parseInt(process.env.WIKIPEDIA_CHAR_LIMIT ?? "", 10) || 8000
const system = "You are a helpful assistant. When asked a factual question, use the wikipedia tools. When presented with a math question, use the mathJS tool. Compose tool uses to get result if required.";

/////////////////////////////////////////
//                                     //
// The Tools block                     //
//                                     //
/////////////////////////////////////////

/** What a tool returns: text for the tool_result, and whether it was an error. */
type ToolCallResult = { content: string; isError: boolean };

/**
 * A tool the model can call.
 *
 * `inputSchema` is a zod schema used both to validate model-provided input and
 * (later) to generate the JSON schema sent to the API. `execute` returns the
 * text sent back as the tool_result; throw to report an error to the model.
 *
 * @see https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/overview
 */
interface Tool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  inputSchema: S;
  examples: z.infer<S>[];
  jsonSchema: core.ZodStandardJSONSchemaPayload<S>;
  execute(input: z.infer<S>): Promise<ToolCallResult>;
}

function defineTool<S extends z.ZodType>(def: Omit<Tool<S>, "jsonSchema">): Tool<S> {
  return {
    ...def,
    jsonSchema: z.toJSONSchema(def.inputSchema)
  }
}

export const mathJsTool = defineTool({
  name: "mathjs",
  description: "A math engine allowing complex expressions including unit conversions",
  // In reality, we would put all of our examples by copy-paste
  examples: [
    {"expression": "1 + 1"},
    {"expression": "sqrt(3^2 + 4^2)"},
    {"expression": "5 inches to cm"},
    {"expression": "sin(45 deg)"},
    {"expression": "det([[1,2], [2,3]])"}
  ],
  // Again, use the actual description
  inputSchema: z.object({ expression: z.string().min(1).describe("Math expression, e.g., `sqrt(3^2 + 4^2)`") }),
  execute: async (input) => {
    try {
      const answer = String(evaluate(input.expression))
      return { content: answer, isError: false }
    }
    catch (e) {
      return { content: String(e), isError: true }
    }
  },
});

const wikipediaAPIPath = "https://en.wikipedia.org/w/api.php"
const wikipediaHeaders = { "User-Agent": "agent-from-scratch-demo" }

export const wikipediaSearchTool = defineTool({
  name: "wikipediaSearch",
  description: "Search wikipedia. It returns the top results (up to 10) with snippets for a search",
  inputSchema: z.object({
    searchTerm: z.string().min(1).describe("A concise search term"),
    limit: z.int().min(1).max(10).default(5).describe("How many search results")
  }),
  examples: [
    { searchTerm: "Boston marathon", limit: 5 },
    { searchTerm: "Tour de France avec Zwift", limit: 3 },
  ],
  execute: async(input) => {
    try {
      const url = new URL(wikipediaAPIPath)
      url.search = new URLSearchParams({
        action: "query",
        list: "search",
        srsearch: input.searchTerm,
        srlimit: String(input.limit),
        format: "json",
      }).toString()
      const res = await fetch(url, { headers: wikipediaHeaders });

      if (!res.ok) throw new Error(`Wikipedia API returned ${res.status}`)  // This gets us into the catch below
      const data = ((await res.json()) as any).query?.search ?? []

      // Clean up results to throw away cruft:
      // we only need the title, pageid, and the snippet without the html tags
      const cleanedResults = data.map((r: { title: string; pageid: number; snippet: string }) => ({
        title: r.title,
        pageid: r.pageid,
        snippet: r.snippet.replace(/<[^>]+>/g, "")
      }));
      if (cleanedResults.length === 0) {
        return { content: "No results. Try different search terms.", isError: false };
      }
      return { content: JSON.stringify(cleanedResults, null, 2), isError: false };
    } catch (e) {
      return { content: String(e), isError: true }
    }
  }
})

export const wikipediaArticleTool = defineTool({
  name: "wikipediaArticle",
  description: "Given a pageid, retrieve the article",
  inputSchema: z.object({ pageid: z.string().describe("The article ID to fetch from Wikipedia") }),
  examples: [
    { pageid: "182265" }
  ],
  execute: async(input) => {
    try {
      const url = new URL(wikipediaAPIPath)
      url.search = new URLSearchParams({
        action: "query",
        prop: "extracts",
        explaintext: "1",
        pageids: input.pageid,
        format: "json",
      }).toString()
      const res = await fetch(url, { headers: wikipediaHeaders });

      if (!res.ok) throw new Error(`Wikipedia API returned ${res.status}`);  // This gets us into the catch below
      const page = ((await res.json()) as any).query?.pages?.[input.pageid];

      if (!page || "missing" in page) {
        return { content: `No article with pageid ${input.pageid}. Try searching again.`, isError: true };
      }

      const text = page.extract.length > max_wikipedia_chars
        ? page.extract.slice(0, max_wikipedia_chars) + "\n\n [truncated]"
        : page.extract;

      return { content: `# ${page.title}\n\n${text}`, isError: false };
    } catch (e) {
      return { content: String(e), isError: true };
    }
  }
})

export const toolRegistry = [mathJsTool, wikipediaSearchTool, wikipediaArticleTool]

/**
 * This turns tools as we define them into the format the API expects them, and send them with the LLM Call below
 */
const tools = toolRegistry.map(tool => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.jsonSchema,  // Note use of snake_case
  input_examples: tool.examples,
}))


const messages: any = [];

/////////////////////////////////////////
//                                     //
// The Main Agent Loop                 //
//                                     //
/////////////////////////////////////////

export async function agentLoop(userRequest, maxSteps = 10) {
  messages.push({ role: "user", content: userRequest });
  for (let i = 0; i < maxSteps; i += 1){
    const request = { model, max_tokens, system, tools, messages };
    const response = await withLlmSpan(request, () =>
      client.messages.create(request),
    );
    messages.push({role: "assistant", content: response.content})
    if (response.stop_reason !== "tool_use") {
      // Only keep text responses, grab the text portion, if multiple, put on multiple lines
      return response.content.filter(r => r.type === "text").map(r => r.text).join("\n\n")
    }
    const toolUses = response.content.filter(c => c.type==="tool_use")

    const toolUseResults = await Promise.all(
      toolUses.map(async (use) => {
        const tool = toolRegistry.find(t => t.name === use.name)
        if (!tool) return { type: "tool_result", tool_use_id: use.id,  content: "Tool not found", is_error: true }
        const parsed = tool.inputSchema.safeParse(use.input)
        if (!parsed.data) return { type: "tool_result", tool_use_id: use.id,  content: "Tool call would not parse", is_error: true }
        const result = await tool.execute(parsed.data)

        return {
          type: "tool_result",
          tool_use_id: use.id,
          content: result.content,
          is_error: result.isError
        }
      })
    )
    messages.push({role: "user", content: toolUseResults})
  }
}

async function main() {
  initObservability();
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    while (true) {
      const prompt = await input({ message: "You:" });
      console.log(await agentLoop(prompt));
    }
  } catch (error) {
    if (!(error instanceof ExitPromptError)) throw error;
    console.log("Bye");
  } finally {
    await shutdownObservability();
  }
}

if (import.meta.main) await main();
