# Design canvas

Design canvases are documents stored with the DAK environment for a project. They are available to every DAK user; there is no separate plan or unlock step.

## Open a design

In a thread, add a right-panel surface and choose **Design**, then pick a design from the current project. If the project has none yet, ask the agent to create one. Agents can do this through the `dak_canvas_*` tools, starting with `dak_canvas_guide`. Asking an agent to “design” or “mock up” a website, landing page, app screen, or poster uses the Design canvas, not an inline HTML preview. Inline HTML pages are for charts, tables, and diagrams that illustrate a reply.

A design opened beside a thread is linked to that conversation. The agent sees which page is open, and words like “this” or “it” refer to the layer you have selected on the canvas.

## Edit

The editor keeps pages on the left, frames on the canvas, and layers and properties on the right. Changes are saved to the environment as you make them; every frame edit produces a new revision, so earlier revisions can be restored.

You can import images, install fonts, leave comments, set export options, and ask the agent to inspect or change specific layers by ID. When an agent asks for a screenshot, a connected editor supplies the current render.

## Work with an agent

Ask for changes in ordinary chat. The agent reads the design before editing and posts a short plan before its first write. It should make one visual group of edits at a time so your selections and comments survive later edits. If the design is still named “Untitled”, ask the agent to give it a real title.

While the agent is working in the design's chat, an **Add context for the agent** field appears over the canvas, so you can steer it without leaving the canvas, even when the chat is out of view. Press `Enter` to send. The agent keeps its current turn: your message joins it when the agent can take it live and otherwise waits right behind it. Pressing `.` hides the field with the rest of the canvas UI.

### Watch the agent work

An agent at work appears on the canvas as a live pointer, like a collaborator you are watching. It glides to the layer it reads, writes, edits or deletes, rests there with a small label (“Agent · Editing”), and taps with a ripple when it changes something. When its turn is over it fades away. Each agent working on the page gets its own pointer, number and colour.

The pointer follows what the agent does, so it moves a moment after each change and not while the agent is thinking. Switching to another page clears it, and `.` hides it with the rest of the canvas UI. To turn it off, clear **Show agent cursors** in the zoom menu; the choice is remembered. With reduced motion on, the pointer jumps from layer to layer without gliding or rippling.
