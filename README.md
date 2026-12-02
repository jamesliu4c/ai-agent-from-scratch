# AI Agent From Scratch in TypeScript

So what makes this from scratch? It means that we aren't going to simply use an AI
framework to create the agent.

So to begin with, what is an AI agent? One way to think about it is that "An LLM agent
runs tools in a loop to achieve a goal." https://x.com/jeremyphoward/status/1968771130304434502

We obviously aren't going to create an LLM from Scratch. That is a project for another
day, and anyway, nobody complains if you say you baked a cake from scratch and you didn't
grow your own wheat and mill it, and so on. We will take accept an LLM as given, the SDK
for the LLM as given, a modern programming language, modern tooling, and the observability
code, all as given.

## First step

Let's start with a simple hello world, incoprorating observability:

```TypeScript
import { initObservability, shutdownObservability } from "./observability.ts";

async function main() {
  initObservability();
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    console.log("Hello World!");
  } finally {
    await shutdownObservability();
  }
}

await main();
```

Then add the ability to get input from the user. For a nicer experience, we use the Inquierer
library, to ask for a prompt the user

```TypeScript
const prompt = await input({ message: "You:" });
console.log(`You said ${prompt}`);
```

Next we put the prompt into a loop, so we always keep asking the user something.

We also need to shut down gracefully when the user asks to stop by using ctrl-C,
otherwise, ctrl-C will print an ugly error message. So we catch the error. We don't
want to swallow other error messages, so we throw anything except the one we're expecting
right back.

```TypeScript
catch (error) {
  if (!(error instanceof ExitPromptError)) throw error;
  console.log("Bye")
}
```

## Incorporating the LLM

We will work on the node REPL to show how this all works line by line

```TypeScript
process.loadEnvFile(".env"); // This is a Node builtin
// Destructuring assignment, this is common in JS/TS
const { AnthropicBedrock } = await import("@anthropic-ai/bedrock-sdk");
const awsAccessKey = process.env.AWS_ACCESS_KEY_ID;
const awsSecretKey = process.env.AWS_SECRET_ACCESS_KEY;
// Object shorthand, it's like saying { awsAccessKey = awsAccessKey, ...}
const client = new AnthropicBedrock({ awsAccessKey, awsSecretKey });
const model = "global.anthropic.claude-sonnet-5-5";
const max_tokens = 4096; // Note, it uses a _ as if it's python
const system = "Be a clown, be funny";
const messages = [];
messages.push({ role: "user", content: "Hello" });
let request = { model, max_tokens, system, messages };
let res = {}
res = await client.messages.create(request);
```

Ok, let's put that into the code. First, put creating the LLM client into
a function, then call it. Then set up the constants that we want, and the
system prompt,

```TypeScript
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";

function createAnthropicClient() {
  const awsAccessKey = process.env.AWS_ACCESS_KEY_ID;
  const awsSecretKey = process.env.AWS_SECRET_ACCESS_KEY;
  return new AnthropicBedrock({ awsAccessKey, awsSecretKey });
}
const client = createAnthropicClient();

// It's good to have these be configrable by environment variable
const model = process.env.MODEL || "global.anthropic.claude-sonnet-5-5";
const max_tokens = process.env.MAX_TOKENS || 4096;
const system = "Be a clown, be funny";

// We're using let to make it clear that it will change
let messages = [];

async function llmCall(userRequest) {
  messages.push({ role: "user", content: userRequest });
  const request = { model, max_tokens, system, messages };
  const response = await client.messages.create(request);
  // Just keep the textual response, and smush everything else into ""
  const text = response.content
    .map((blob) => (blob.type === "text" ? blob.text : ""))
    .join("");
  messages.push({ role: "assistant", content: text });
  return text;
}
```

Then change the console log in the main while loop:

```TypeScript
console.log(await llmCall(prompt));
```

Ok, not a very helpful assistant, but a funny one. Next, let's work on some tools.

## tools

Ok, what exactly is a tool? It's a way for the agent to interact with the world, so it
might be some kind of internet usage such as a web or wikipedia search, or somme way for
the LLM to use a computer, whether it's an cloud VM or an isolated environment on your
own computer.

You know the feeling you get when a corporate trainer tells you about a tool they will
be handing you, and you are expecting maybe an impact wrench and it's actually a worksheet
to fill out? You can actually think of an LLM agent tool more like a form to fill out. And
since it's just filling out a form with information, LLMs are very good at it.

We will be implementing two tools, a calculator, and a wikipedia search.

First, let's get familiar with [mathjs](https://mathjs.org/). It includes its own `evaluate` 
function, which has the advantage of some flexibility, without it giving the LLM full 
control over your computer.

```TypeScript
const { evaluate } = await import('mathjs')
evaluate(1 + 1)  // 2
evaluate('sin(pi / 2)')  // 1
evaluate('sin(90 degrees)')  // 1
evaluate('12.7 cm to inch')  // WUT?
String(evaluate('12.7 cm to inch'))  // 5 inch
```

Ok, so how do we make that into a tool for Claude?

You look at the [description](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools),

This looks ok. You need a name, a deccription, an input schema, and input examples. But wait,
what's this about [Json Schemas](https://json-schema.org/)?

Ok, after getting bitten by this, I am going to put it out there. JSON Schemas are for
computers to communicate about JSON shapes between languages. They are not for humans to
write, or worse, to read. Do not attempt to write JSON Schema by hand, and do not try to read
it without tooling.

```TypeScript
const z = await import("zod")

const mathjsInputSchema = z.object({ expression: z.string().min(1).describe("Math expression, e.g., `sqrt(3^2 + 4^2)`") })
const mathjsToolDef = {
  name: "mathjs",
  description: "A math engine allowing complex expressions including unit conversions",
  input_schema: z.toJSONSchema(mathjsInputSchema),
  input_examples: [
    {"expression": "1 + 1"},
    {"expression": "sqrt(3^2 + 4^2)"},
    {"expression": "5 inches to cm"},
    {"expression": "sin(45 deg)"},
    {"expression": "det([[1,2], [2,3]])"}
  ]
}

request.tools = [mathjsToolDef];  // Add a tool definition to the 
request.system = "You are a helpful assistant. Use the mathjs tool if there is math involved";

res = await client.messages.create(request);
// Save the response into the context so Claude will know what it said:
messages.push({role: "assistant", content:res.content})

// Then we can see what is in the 
res.filter(c => c.type === 'tool_use')
```

```TypeScript
const toolUseInvocations = res.content.filter(c => c.type === 'tool_use');
```

Tool use invocations:

```json
[
  {
    type: 'tool_use',
    id: 'toolu_bdrk_012rCL8EjCuC6fwnWZHvkGqQ',
    name: 'mathjs',
    input: { expression: '227.9 + 57.9' }
  }
]
```
So we can evaluate it, and send it back
```TypeScript
const { evaluate } = await import("mathjs")
evaluate('227.9 + 57.9')
```

Next, we construct what the API expects from the tool use invocation:

```Typescript
messages.push({
   role: "user",
   content: [
     {
       type: "tool_result",
       tool_use_id: toolUseInvocations[0].id,
       content: "285.8"
     }
   ]
});
// And send the whole thing to Claude
res = await client.messages.create(request);
```

## Putting it into the agent in code

Next, we add the tools to the code. First, we define the shape of a tool, and then
we add a function to create a new tool, then use the function to create the tool. If
this sounds complicated, it is for a single tool. But for multiple tools, the type
safety pays off, and you will see it in how frameworks create tools.

```TypeScript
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
```
Ok, so what's going on here? Let's pause for questions.

Next, we make the tool constructor, and build the mathJS tool.

```TypeScript
// Omit<> means, everything in Tool except jsonschema
function defineTool<S extends z.ZodType>(def: Omit<Tool<S>, "jsonSchema">): Tool<S> {
  return {
    ...def,
    jsonSchema: z.toJSONSchema(def.inputSchema)
  }
}

const mathJsTool = defineTool({
  name: "mathjs",
  description: "Use a ",
  // In reality, we would put all of our examples by copy-paste
  examples: [{ expression: "1 + 1"}],
  // Again, use the actual description
  inputSchema: z.object({ expression: z.string().min(1) }),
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
```
Recall that we have to shape the tool into what the Messages API expects. This is pretty
simple.

```TypeScript
const tools = toolRegistry.map(tool => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.jsonSchema,  // Note use of snake_case
  input_examples: tool.examples,
}))
```
