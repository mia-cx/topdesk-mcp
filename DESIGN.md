# TOPdesk MCP design

The landing page reads like a service routing diagram: the client enters on the left, passes through TOPdesk MCP, and branches to tickets, reports and assets. The SVG draws that path once and stays static with reduced motion. The tool selector pairs each real MCP tool with an example; the connection section ends with the exact JSON operators paste into their client.

Warm paper and ink make the setup instructions feel like a field guide. Green identifies actions and the active route, while the dark diagram stays a separate technical surface in both system color modes. Georgia differentiates editorial headings from the system UI font; monospace marks tool names, code and configuration. Role tokens live in `src/app.css`. The same borders, buttons, inputs and type carry into the dashboard without the landing page illustration.

At narrow widths, each two-column section stacks in reading order. The dashboard is addressable with ordinary links and forms: organisations, one organisation’s environments and members, add or edit an environment, delete confirmations, and one-time configuration. Secret values are never shown again. Both pages use the same copyable config component.
