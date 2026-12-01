import { initObservability, shutdownObservability } from "./observability.ts"
import input from "@inquirer/input"

async function main() {
  initObservability()
  // Use a try-catch block to allow clean shutdown of observaility
  try {
    const prompt = await input({ message: "You:"})
    console.log(`You said ${prompt}`)
  } finally {
    await shutdownObservability();
  }
}

await main();
