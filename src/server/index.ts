import { createApp } from "./app";

const app = createApp();
const port = Number(process.env.PORT) || 10000;

app.listen(port, "0.0.0.0", () => {
  console.log(`Server listening on port ${port}`);
  console.log(`Remote MCP endpoint: http://0.0.0.0:${port}/mcp`);
});
