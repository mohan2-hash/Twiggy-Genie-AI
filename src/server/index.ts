import { env } from "../config/env";
import { createApp } from "./app";

const app = createApp();

app.listen(env.PORT, () => {
  console.log(`Twiggy Genie server running on http://localhost:${env.PORT}`);
  console.log(`Remote MCP endpoint: http://localhost:${env.PORT}/mcp`);
});
