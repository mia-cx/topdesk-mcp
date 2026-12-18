export function clientConfig(
  origin: string,
  token = "<token from your admin>",
) {
  return JSON.stringify(
    {
      mcpServers: {
        topdesk: {
          url: origin + "/mcp",
          headers: { "X-Topdesk-Connection-Token": token },
        },
      },
    },
    null,
    2,
  );
}
